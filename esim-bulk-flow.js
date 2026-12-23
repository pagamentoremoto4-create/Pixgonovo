'use strict';
const crypto=require('crypto');
const {safeQty:validQuantity}=require('./esim-bulk');
const safeQty=n=>validQuantity(n,Number.MAX_SAFE_INTEGER);
const money=n=>Number(n).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
function createEsimBulkFlow(d){const locks=new Set();let ticking=false;
 async function offerPrice(customer,id,qty=1,token){
  const regular=await d.price(customer,id);
  return d.storefront?d.storefront().quote(customer,'esim_'+id,token,regular,Number(qty)):regular;
 }
 async function show(jid,text,buttons,messageId){return d.show(jid,text,buttons,messageId);}
 async function begin(jid,customer,plan,ddd='',withBanner=false,quantity=null,name=''){
  const fresh=await d.get('SELECT * FROM esim_planos WHERE id=? AND ativo=1',[plan.id]);if(!fresh)throw Error('Plano indisponível.');
  return select(jid,customer,{plano:fresh,ddd:String(ddd||''),quantidade:1,esim38Key:'bulk38:'+crypto.randomUUID()},quantity===null?'back':String(quantity),undefined,withBanner,name);
 }
 async function select(jid,c,s,action,messageId,withBanner=false,name=''){
  const p=await d.get('SELECT * FROM esim_planos WHERE id=? AND ativo=1',[s.plano.id]);
  const stock=p?Number(await d.available(p,s.ddd)):0;
  const manual=!!p && !stock && await d.manual(p,s.ddd);
  // Manual checkout is capped by the existing non-stock validation in esim-bulk.
  const max=manual?100:stock;
  const tg=jid.startsWith('tg:');
  if(tg&&s.etapa==='esim38_custom')messageId=messageId||s.quantityMessageId;
  if(!safeQty(max)){
   await d.save(jid,{etapa:'esim38_empty'});
   return show(jid,'Sem estoque disponível para este plano e DDD.'+(tg?'':'\n0️⃣ Voltar'),[[['Voltar','menu_esim']]],messageId);
  }
  const banner=withBanner && stock>0 ? {plan:p,options:[{qtd:stock}]} : null;
  if(!tg){
   const state={...s,manual,plano:p,etapa:'esim38_quantity'};
   if(s.etapa==='esim38_confirm')state.esim38Key='bulk38:'+crypto.randomUUID();
   if(action==='custom'){
    await d.save(jid,{...state,etapa:'esim38_custom'});
    return show(jid,'📦 Digite a quantidade desejada (1 a '+max+').\n0️⃣ Voltar',[]);
   }
   if(/^\d+$/.test(action)&&safeQty(action)&&Number(action)<=max)
    return confirm(jid,c,state,Number(action),undefined,name);
   const warning=action==='back'?'':action==='invalid'?'Escolha 1, 2, 3, 4 ou 0.\n\n':'Quantidade indisponível. Estoque: '+max+'.\n\n';
   await d.save(jid,state);
   const price=banner?'💰 Unidade: '+money(await offerPrice(c.id,p.id))+'\n':'';
   return d.show(jid,warning+`📱 ${p.nome_plano}\n📍 DDD: ${s.ddd||'Aleatório'}\n${price}\nQuantos eSIMs deseja comprar?\n\n1️⃣ 1 unidade\n2️⃣ 2 unidades\n3️⃣ 3 unidades\n4️⃣ Outra quantidade\n0️⃣ Voltar`,[],messageId,banner);
  }
  let q=Number(s.quantidade)||1, note='';
  if(action==='custom'||s.etapa==='esim38_custom'&&action!=='back'){
   if(action==='custom'||!/^\d+$/.test(action)||!safeQty(action)||Number(action)>max){
    await d.save(jid,{...s,etapa:'esim38_custom',...(tg?{quantityMessageId:messageId}:{})});
    return show(jid,'Digite uma quantidade inteira de 1 a '+max+'.'+(tg?'':'\n0️⃣ Voltar'),[[['Voltar','esim38_qty_back']]],messageId);
   }
   q=Number(action);
  }else if(action==='plus')q++;
  else if(action==='minus')q--;
  else if(action!=='back'&&action!=='ok')note='Escolha uma opção abaixo.\n';
  if(q>max||q<1){
   note=tg?(q<1?'Mínimo de 1 unidade.\n':'Limite disponível: '+max+'.\n'):'Quantidade ajustada ao limite disponível.\n';
   q=Math.max(1,Math.min(max,q));
  }
  const unit=Number(await offerPrice(c.id,p.id,q)), total=Math.round(unit*100)*q/100;
  const state={...s,manual,etapa:'esim38_quantity',plano:{...p,preco_revenda:unit},quantidade:q,totalPedido:total};
  delete state.quantityMessageId;
  if(s.etapa==='esim38_confirm')state.esim38Key='bulk38:'+crypto.randomUUID();
  if(action==='ok'&&!note&&s.totalPedido===total)return confirm(jid,c,state,q,messageId);
  await d.save(jid,state);
  if(tg){
   const title='📱 '+p.nome_plano+' · DDD '+(s.ddd||'Aleatório');
   const details=manual?'Entrega em até '+p.manual_minutes+' min · '+money(unit)+' por unidade':max+(max===1?' disponível':' disponíveis')+' · '+money(unit)+' por unidade';
   const text=title+'\n'+details+'\n\nTotal: '+money(total)+(note?'\n'+note.trim():'');
   return d.show(jid,text,[
    [['−','esim38_qty_minus'],[q+(q===1?' unidade':' unidades'),'esim38_qty_current'],['+','esim38_qty_plus']],
    [['Outra quantidade','esim38_qty_custom','primary']],
    [['Confirmar · '+money(total),'esim38_qty_ok','success']],
    [['← Voltar','esim_return32_'+p.id,'danger']]
   ],messageId,banner);
  }

 }
 async function confirm(jid,customer,s,quantity,messageId,name=''){if(!safeQty(quantity))throw Error('Informe uma quantidade inteira positiva.');const p=await d.get('SELECT * FROM esim_planos WHERE id=? AND ativo=1',[s.plano?.id]);if(!p)throw Error('Plano indisponível.');const unit=await offerPrice(customer.id,p.id,quantity,s.esim38Key),total=Math.round(Number(unit)*100)*Number(quantity)/100;
  const available=await d.available(p,s.ddd);if(available<quantity && !(s.manual && await d.manual(p,s.ddd)))return select(jid,customer,s,'back',messageId);
  const rev=await d.get('SELECT * FROM revendas WHERE id=?',[customer.id]),postpaid=await d.postpaid(rev),saldo=Number(rev.saldo||0),can=postpaid||saldo>=total;
  const state={...s,...(jid.startsWith('wa:')?{waPaymentMode:postpaid?'postpaid':can?'wallet':'pix'}:{}),etapa:'esim38_confirm',plano:{...p,preco_revenda:Number(unit)},quantidade:Number(quantity),totalPedido:total};await d.save(jid,state);
  const debt=jid.startsWith('wa:')?Math.max(0,-saldo):0;
  return show(jid,`${name?name+", confira seu pedido 👇\n\n":""}🛒 CONFIRMAR COMPRA\n\n📱 ${p.nome_plano}\n📍 DDD: ${s.ddd||'Aleatório'}\n📦 Quantidade: ${quantity}\n💰 Unidade: ${money(unit)}\n💵 Total: ${money(total)}${debt?'\n📌 Débito anterior: '+money(debt)+'\n💵 Total com Pix: '+money(total+debt):''}${jid.startsWith('tg:')?'':`\n\n${can?'1️⃣ '+(postpaid?'Confirmar pós-pago':'Pagar com saldo')+'\n2️⃣ Pagar com Pix':'1️⃣ Pagar com Pix'}\n${can?'3️⃣':'2️⃣'} 🔄 Alterar quantidade\n0️⃣ Voltar`}`,[...(can?[[[postpaid?'Confirmar pós-pago':'Pagar com saldo','esim38_pay_wallet']]]:[]),[['Pagar com Pix','esim38_pay_pix']],[['Alterar quantidade','esim38_qty_back']],[['Voltar','esim38_qty_back']]],messageId);
 }
 const args=(s,c,jid)=>({stockOnly:!s.manual,key:s.esim38Key,customerId:c.id,jid,planId:s.plano?.id,ddd:s.ddd||'',quantity:s.quantidade,total:s.totalPedido});
 async function preparePix(jid,s,c){if(!s.bulk38)return;const h=await d.bulk.reserve(args(s,c,jid));if(h.payment_id)throw Error('Este pedido já possui um Pix. Confira o pagamento anterior antes de gerar outro.');}
 async function pay(jid,c,s,kind){if(locks.has(jid))return;locks.add(jid);try{
  if(s.etapa!=='esim38_confirm')throw Error('Escolha novamente a quantidade.');
  if(await d.available(s.plano,s.ddd)<s.quantidade && !(s.manual && await d.manual(s.plano,s.ddd)))return select(jid,c,s,'back');
  const price=Math.round(Number(await offerPrice(c.id,s.plano.id,s.quantidade))*100),old=Math.round(s.plano.preco_revenda*100);if(price!==old){await confirm(jid,c,{...s,esim38Key:'bulk38:'+crypto.randomUUID()},s.quantidade);return;}
  if(d.storefront){
   const locked=await d.storefront().claim(s.esim38Key,c.id,'esim_'+s.plano.id,await d.price(c.id,s.plano.id),Number(s.quantidade));
   if(Math.round(locked*100)!==old)return confirm(jid,c,{...s,esim38Key:'bulk38:'+crypto.randomUUID()},s.quantidade);
  }
  if(kind==='pix'){return d.pix(jid,{...s,bulk38:true,tipo_pix:'SERVICO',tipo_compra:'ESIM',valor_pix:s.totalPedido,saldo_usado:0},c);}
  await d.bulk.reserve(args(s,c,jid));const result=await deliverCheckout(c.id,jid,{...s,bulk38:true},null);if(result===false)throw Error('Entrega em acompanhamento. Confira Meus eSIMs antes de comprar novamente.');return result;
 }finally{locks.delete(jid);}}
 async function sendUnit(u){
  const receipt=await d.get('SELECT state FROM esim_delivery_receipts WHERE order_id=?',[u.unit_order_id]);
  if(receipt?.state==='sent'){await d.run("UPDATE esim38_units SET state='sent',error=NULL WHERE order_id=?",[u.unit_order_id]);await d.run("UPDATE pedidos SET status='FINALIZADO',finalizado_em=COALESCE(finalizado_em,CURRENT_TIMESTAMP) WHERE id=? AND status='PENDENTE'",[u.unit_order_id]);return true;}
  if(u.unit_state!=='ready'||u.status==='CANCELADO')return false;
  // Keep ready units in the durable queue until transport is connected.
  if(d.online && !await d.online(u.revenda_jid))return false;
  const claim=await d.run("UPDATE esim38_units SET state='sending' WHERE order_id=? AND state='ready'",[u.unit_order_id]);if(!claim.changes)return false;
  let ok=false;try{const item=await d.get('SELECT * FROM esim_estoque WHERE id=? AND pedido_id=?',[u.stock_id,u.unit_order_id]);if(!item)throw Error('Unidade vinculada indisponível.');
   ok=await d.deliver(u.revenda_jid,item,{...u,id:u.unit_order_id,bulk_parent:u.first_order_id,bulk_index:u.unit_index,bulk_quantity:u.quantity},'✅ SEU eSIM ESTÁ PRONTO!');
   if(ok){await d.run("UPDATE pedidos SET status='FINALIZADO',finalizado_em=CURRENT_TIMESTAMP,atualizado_em=CURRENT_TIMESTAMP WHERE id=? AND status='PENDENTE'",[u.unit_order_id]);await d.run("UPDATE esim_manual_fulfillment SET state='sent',delivered_at=CURRENT_TIMESTAMP WHERE order_id=?",[u.unit_order_id]);await d.delivered?.(u,item);}
  }catch(e){await d.alert(`⚠️ eSIM #${u.unit_order_id}: envio pendente. Confira e reenvie a mesma unidade no atendimento.`);}
  await d.run('UPDATE esim38_units SET state=?,error=?,updated_at=CURRENT_TIMESTAMP WHERE order_id=?',[ok?'sent':'uncertain',ok?null:'Envio não confirmado; conferir antes de reenviar.',u.unit_order_id]);return ok;
 }
 async function afterMenu(jid,h,units){
  const sent=units.filter(u=>u.status!=='CANCELADO'&&(u.unit_state==='sent'||u.status==='FINALIZADO')).length,canceled=units.filter(u=>u.status==='CANCELADO').length;
  await d.save(jid,{etapa:'esim38_after_delivery',checkout_key:h.checkout_key,first_order_id:h.first_order_id});
  if(jid.startsWith('tg:'))return show(jid,`📦 Pedido #${h.first_order_id}\n✅ Entregues: ${sent} de ${h.quantity} eSIMs${canceled?'\n❌ Cancelados: '+canceled:''}`,[[['Ajuda ou troca',`esim38_bundle_${h.first_order_id}`]],[['Meus eSIMs','esim_after_list_0']],[['Comprar outro eSIM','menu_esim']],[['Menu principal','menu_voltar']]]);
  return show(jid,`📦 PEDIDO #${h.first_order_id}\n\n✅ Entregues: ${sent} de ${h.quantity} eSIMs${canceled?'\n❌ Cancelados: '+canceled:''}\n\n1️⃣ Solicitar ajuda ou troca\n2️⃣ Meus eSIMs\n3️⃣ Comprar outro eSIM\n0️⃣ Menu principal`);
 }
 async function flushAfterMenus(){
  const rows=await d.all("SELECT h.* FROM esim43_delivery_menus m JOIN esim38_checkouts h ON h.checkout_key=m.checkout_key WHERE m.state='pending' AND NOT EXISTS(SELECT 1 FROM esim38_units u JOIN pedidos p ON p.id=u.order_id WHERE u.checkout_key=h.checkout_key AND p.status!='CANCELADO' AND u.state!='sent' AND p.status!='FINALIZADO') ORDER BY h.first_order_id LIMIT 20");
  for(const h of rows){const units=await d.bulk.units(h.checkout_key);if(!units.length||units.some(u=>u.status!=='CANCELADO'&&u.unit_state!=='sent'&&u.status!=='FINALIZADO'))continue;
   if(!units.some(u=>u.status!=='CANCELADO')){await d.run("UPDATE esim43_delivery_menus SET state='skipped' WHERE checkout_key=? AND state='pending'",[h.checkout_key]);continue;}
   const claim=await d.run("UPDATE esim43_delivery_menus SET state='sending',updated_at=CURRENT_TIMESTAMP WHERE checkout_key=? AND state='pending'",[h.checkout_key]);if(!claim.changes)continue;
   try{if(await afterMenu(h.jid,h,units)===false)throw Error('MENU_UNCONFIRMED');await d.run("UPDATE esim43_delivery_menus SET state='sent',updated_at=CURRENT_TIMESTAMP WHERE checkout_key=?",[h.checkout_key]);}
   catch(_){await d.run("UPDATE esim43_delivery_menus SET state='uncertain',updated_at=CURRENT_TIMESTAMP WHERE checkout_key=?",[h.checkout_key]);await d.alert('⚠️ Menu do lote #'+h.first_order_id+' com envio não confirmado. Os QR Codes e pagamentos não foram alterados.').catch(()=>{});}
  }
 }
 async function helpBundle(jid,c,key){const h=await d.get('SELECT * FROM esim38_checkouts WHERE checkout_key=? AND customer_id=? AND jid=?',[key,c.id,jid]);if(!h)throw Error('Pedido não encontrado.');const units=(await d.bulk.units(key)).filter(u=>u.status!=='CANCELADO');
  await d.save(jid,{etapa:'esim38_help_unit',checkout_key:key,orders:units.map(u=>u.unit_order_id)});
  return show(jid,`🔄 QUAL eSIM PRECISA DE ATENDIMENTO?\n📦 Pedido #${h.first_order_id}\n\n`+units.map((u,i)=>`${i+1}️⃣ eSIM ${u.unit_index} de ${h.quantity}`).join('\n')+'\n\n0️⃣ Voltar');
 }
 async function deliverCheckout(customerId,jid,s,pix){await d.bulk.init();await d.prepare();const c=await d.get('SELECT * FROM revendas WHERE id=?',[customerId]);if(!c)throw Error('Cliente não encontrado.');
  if(pix)await d.settle({...pix,customerId,jid,total:s.totalPedido});
  const result=await d.bulk.allocate({...args(s,c,jid),paymentId:pix?.paymentId,gateway:pix?.gateway,postpaid:!pix&&await d.postpaid(c)}),units=await d.bulk.units(s.esim38Key);
  for(const u of units)await sendUnit(u);
  const current=await d.bulk.units(s.esim38Key),waiting=current.filter(u=>u.unit_state==='waiting').length,sent=current.filter(u=>u.unit_state==='sent'||u.status==='FINALIZADO').length;
  if(!result.reused&&sent<current.length)await show(jid,`📦 Pedido #${result.firstOrderId}\n📱 ${s.plano.nome_plano}\n✅ Enviados: ${sent} de ${current.length}${waiting?'\n⏳ Aguardando entrega: '+waiting:'\n⏳ Há envios em acompanhamento pelo suporte.'}\nNão pague novamente.\nDigite Meus eSIMs para acompanhar ou solicitar ajuda.`,[[['📦 Meus eSIMs','esim_after_list_0']]]);
  await flushAfterMenus();
  return sent===current.length?true:'manual_pending';
 }
 async function bundle(jid,c,id){await d.bulk.init();const h=await d.get('SELECT * FROM esim38_checkouts WHERE first_order_id=? AND customer_id=?',[Number(id),c.id]);if(!h)throw Error('Pedido não encontrado.');const units=await d.bulk.units(h.checkout_key);await d.save(jid,{etapa:'esim38_bundle',orders:units.map(x=>x.unit_order_id)});if(jid.startsWith('tg:')){
   const status=u=>u.status==='CANCELADO'?'Cancelado':u.unit_state==='sent'||u.status==='FINALIZADO'?'QR disponível':u.unit_state==='waiting'?'Aguardando entrega':'Envio em acompanhamento';
   return show(jid,`📦 Pedido #${id}\n📱 ${units[0]?.servico_nome||'eSIM'}`,[...units.map((u,i)=>[[`eSIM ${i+1} de ${units.length} • ${status(u)}`,`esim_after_order_${u.unit_order_id}`]]),[['Meus eSIMs','esim_after_list_0']]]);
  }
  return show(jid,`📦 PEDIDO #${id}\n📱 ${units[0]?.servico_nome||'eSIM'}\n\n`+units.map((u,i)=>`${i+1}️⃣ eSIM ${i+1} de ${units.length} • ${u.status==='CANCELADO'?'Cancelado':u.unit_state==='sent'||u.status==='FINALIZADO'?'QR disponível':u.unit_state==='waiting'?'Aguardando entrega':'Envio em acompanhamento'}`).join('\n')+'\n\n0️⃣ Voltar', [...units.map((u,i)=>[[`eSIM ${i+1} de ${units.length}`,`esim_after_order_${u.unit_order_id}`]]),[['Meus eSIMs','esim_after_list_0']]]);}
 async function message(jid,c,text){const s=await d.load(jid);let value=String(text||'').trim().toLowerCase();if(!s?.etapa?.startsWith('esim38_')||['menu','/menu','sair'].includes(value))return false;try{
  if(jid.startsWith('wa:')&&['esim38_confirm','esim38_custom','esim38_quantity'].includes(s.etapa)){
   if(value==='cancelar'&&d.cancel){await d.cancel(jid);await show(jid,'Seleção cancelada. Digite menu para continuar.');return true;}
   const change=value.match(/^quero (?:só )?(um|uma|dois|duas|[1-9]\d{0,2})(?: unidades?)?$/);
   if(change){await select(jid,c,s,({um:'1',uma:'1',dois:'2',duas:'2'})[change[1]]||change[1]);return true;}
   if(s.etapa==='esim38_confirm'&&value==='trocar quantidade')value='alterar quantidade';
  }

  if(s.etapa==='esim38_after_delivery'){
   if(value==='0')await d.main(jid,c);else if(value==='1')await helpBundle(jid,c,s.checkout_key);else if(value==='2')await d.history(jid,c);else if(value==='3')await d.catalog(jid,c);else await show(jid,'Escolha 1, 2, 3 ou 0 para voltar.');return true;
  }
  if(s.etapa==='esim38_help_unit'){
   const h=await d.get('SELECT * FROM esim38_checkouts WHERE checkout_key=? AND customer_id=? AND jid=?',[s.checkout_key,c.id,jid]);if(!h)throw Error('Pedido não encontrado.');
   const units=await d.bulk.units(s.checkout_key);if(value==='0')await afterMenu(jid,h,units);else{const selected=/^[1-9]\d*$/.test(value)?s.orders?.[Number(value)-1]:null;if(!selected||!units.some(u=>u.unit_order_id===selected&&u.status!=='CANCELADO'))await show(jid,'Escolha uma unidade da lista ou 0 para voltar.');else await d.help(jid,c,selected);}return true;
  }
  if(s.etapa==='esim38_bundle'){if(value==='0')await d.history(jid,c);else if(/^\d+$/.test(value)&&s.orders[Number(value)-1])await d.order(jid,c,s.orders[Number(value)-1]);else await show(jid,'Escolha uma unidade da lista.');return true;}
  if(s.etapa==='esim38_custom'&&value==='0'){await select(jid,c,s,'back');return true;}
  if(value==='0'&&s.etapa==='esim38_confirm'){await select(jid,c,s,'back');return true;}
  if(value==='0'&&s.etapa==='esim38_quantity'&&d.offers){await d.offers(jid,s.plano);return true;}
  if(value==='0'||s.etapa==='esim38_empty'){await d.catalog(jid,c);return true;}
  if(s.etapa==='esim38_quantity'&&!jid.startsWith('tg:'))await select(jid,c,s,value==='4'?'custom':/^[123]$/.test(value)?value:'invalid');
  else if(s.etapa==='esim38_quantity')await select(jid,c,s,new Map([['+','plus'],['-','minus'],['−','minus'],['outra quantidade','custom'],['outra','custom'],['confirmar','ok']]).get(value)||'invalid');
  else if(s.etapa==='esim38_confirm'&&value==='alterar quantidade')await select(jid,c,s,'back');
  else if(s.etapa==='esim38_custom')await select(jid,c,s,/^\d+$/.test(value)?value:'invalid');
  else if(s.etapa==='esim38_confirm' && jid.startsWith('wa:')){
   // Use the options actually shown, even if the balance changed in the meantime.
   const mode=s.waPaymentMode;
   if(!mode){await confirm(jid,c,s,s.quantidade);return true;}
   if(value===(mode==='pix'?'2':'3'))await select(jid,c,s,'back');
   else if(value===(mode==='pix'?'1':'2'))await pay(jid,c,s,'pix');
   else if(value==='1'){
    const rev=await d.get('SELECT * FROM revendas WHERE id=?',[c.id]);
    const postpaid=await d.postpaid(rev);
    if(postpaid!==(mode==='postpaid') || (!postpaid && !(Number(rev.saldo)>=s.totalPedido)))
     await confirm(jid,c,s,s.quantidade);
    else await pay(jid,c,s,'wallet');
   }else await show(jid,'Escolha uma opção de pagamento, altere a quantidade ou digite 0 para voltar.');
  }
  else if(s.etapa==='esim38_confirm'){const rev=await d.get('SELECT * FROM revendas WHERE id=?',[c.id]),can=await d.postpaid(rev)||Number(rev.saldo)>=s.totalPedido;if(value==='1')await pay(jid,c,s,can?'wallet':'pix');else if(value==='2'&&can)await pay(jid,c,s,'pix');else await show(jid,'Escolha uma opção de pagamento ou 0 para voltar.');}
 }catch(e){await show(jid,'⚠️ '+e.message);}return true;}
 // Serialize taps so a slow edit cannot overwrite a later quantity.
 const taps=new Map();
 async function callback(jid,c,data,messageId){
  if(!data.startsWith('esim38_qty_'))return handleCallback(jid,c,data);
  const previous=taps.get(jid)||Promise.resolve();
  const task=previous.catch(()=>{}).then(()=>handleCallback(jid,c,data,messageId));
  taps.set(jid,task);
  try{return await task;}finally{if(taps.get(jid)===task)taps.delete(jid);}
 }
 async function handleCallback(jid,c,data,messageId){if(!data.startsWith('esim38_'))return false;try{let m;if((m=data.match(/^esim38_bundle_(\d+)$/)))await bundle(jid,c,Number(m[1]));else {const s=await d.load(jid);if(!s?.etapa?.startsWith('esim38_'))throw Error('Abra o plano novamente.');if((m=data.match(/^esim38_qty_(plus|minus|custom|ok|back|current)$/))){
   if(s.etapa!=='esim38_quantity'&&!(m[1]==='back'&&['esim38_custom','esim38_confirm'].includes(s.etapa)))throw Error('Use o menu mais recente.');
   await select(jid,c,s,m[1]==='current'?'back':m[1],messageId);
  }else if((m=data.match(/^esim38_pay_(wallet|pix)$/)))await pay(jid,c,s,m[1]);}}
 catch(e){await show(jid,'⚠️ '+e.message);}return true;}
 async function tick(){if(ticking)return;ticking=true;try{await d.bulk.init();await d.bulk.expire();await d.bulk.assignWaiting();
 await d.run("UPDATE esim38_units SET state='sent',error=NULL WHERE order_id IN (SELECT order_id FROM esim_delivery_receipts WHERE state='sent') AND state!='sent'");
 await d.run("UPDATE esim38_units SET state='canceled' WHERE order_id IN (SELECT id FROM pedidos WHERE status='CANCELADO') AND state!='canceled'");
 for(const old of await d.all("SELECT order_id FROM esim38_legacy_ready WHERE state='ready' LIMIT 10")){const claim=await d.run("UPDATE esim38_legacy_ready SET state='sending' WHERE order_id=? AND state='ready'",[old.order_id]);if(!claim.changes)continue;try{const ok=await d.deliverManual(old.order_id);await d.run('UPDATE esim38_legacy_ready SET state=? WHERE order_id=?',[ok?'sent':'uncertain',old.order_id]);}catch(e){await d.run("UPDATE esim38_legacy_ready SET state='uncertain' WHERE order_id=?",[old.order_id]);await d.alert('⚠️ Entrega pendente do mesmo QR: pedido #'+old.order_id);}}
 const ready=await d.all("SELECT DISTINCT checkout_key FROM esim38_units WHERE state='ready' ORDER BY updated_at LIMIT 20");for(const r of ready)for(const u of await d.bulk.units(r.checkout_key))await sendUnit(u);await d.run("UPDATE pix_pedidos SET status='delivered' WHERE status IN ('completed','manual_pending','delivery_pending') AND EXISTS(SELECT 1 FROM esim38_checkouts h WHERE h.payment_id=pix_pedidos.payment_id AND h.gateway=pix_pedidos.gateway AND h.state='allocated' AND EXISTS(SELECT 1 FROM esim38_units u JOIN pedidos p ON p.id=u.order_id WHERE u.checkout_key=h.checkout_key AND p.status='FINALIZADO') AND NOT EXISTS(SELECT 1 FROM esim38_units u JOIN pedidos p ON p.id=u.order_id WHERE u.checkout_key=h.checkout_key AND p.status NOT IN ('FINALIZADO','CANCELADO')))");
 await flushAfterMenus();
 await d.restock.materialize();await d.restock.flush();}finally{ticking=false;}}
 async function stock(key,planId,count){await d.bulk.assignWaiting();await d.restock.record(key,planId,count);await tick();}
 return {begin,confirm,message,callback,preparePix,deliverCheckout,bundle,tick,stock};
}
module.exports={createEsimBulkFlow};
