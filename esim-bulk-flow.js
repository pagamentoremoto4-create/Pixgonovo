'use strict';
const crypto=require('crypto');
const {safeQty}=require('./esim-bulk');
const money=n=>Number(n).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
function createEsimBulkFlow(d){const locks=new Set();let ticking=false;
 async function show(jid,text,buttons){return d.show(jid,text,buttons);}
 async function begin(jid,customer,plan,ddd=''){
  const fresh=await d.get('SELECT * FROM esim_planos WHERE id=? AND ativo=1',[plan.id]);if(!fresh)throw Error('Plano indisponível.');
  await d.save(jid,{etapa:'esim38_quantity',plano:{...fresh,preco_revenda:await d.price(customer.id,fresh.id)},ddd:String(ddd||''),esim38Key:'bulk38:'+crypto.randomUUID()});
  return show(jid,`📱 ${fresh.nome_plano}\n📍 DDD: ${ddd||'Aleatório'}\n\nQuantos eSIMs deseja comprar?${jid.startsWith('tg:')?'':`\n\n1️⃣ 1 unidade\n2️⃣ 2 unidades\n3️⃣ 3 unidades\n4️⃣ Outra quantidade\n0️⃣ Voltar`}`,[[['1 unidade','esim38_qty_1'],['2 unidades','esim38_qty_2'],['3 unidades','esim38_qty_3']],[['Outra quantidade','esim38_qty_custom']],[['Voltar','menu_esim']]]);
 }
 async function confirm(jid,customer,s,quantity){if(!safeQty(quantity))throw Error('Informe uma quantidade de 1 a 100.');const p=await d.get('SELECT * FROM esim_planos WHERE id=? AND ativo=1',[s.plano?.id]);if(!p)throw Error('Plano indisponível.');const unit=await d.price(customer.id,p.id),total=Math.round(Number(unit)*100)*Number(quantity)/100;
  const available=await d.available(p,s.ddd),manual=await d.manual(p,s.ddd);if(available<quantity&&!manual)throw Error(`Temos ${available} unidade(s) para este DDD. Escolha uma quantidade disponível.`);
  const rev=await d.get('SELECT * FROM revendas WHERE id=?',[customer.id]),postpaid=await d.postpaid(rev),saldo=Number(rev.saldo||0),can=postpaid||saldo>=total;
  const state={...s,etapa:'esim38_confirm',plano:{...p,preco_revenda:Number(unit)},quantidade:Number(quantity),totalPedido:total};await d.save(jid,state);
  const debt=jid.startsWith('wa:')?Math.max(0,-saldo):0;
  return show(jid,`🛒 CONFIRMAR COMPRA\n\n📱 ${p.nome_plano}\n📍 DDD: ${s.ddd||'Aleatório'}\n📦 Quantidade: ${quantity}\n💰 Unidade: ${money(unit)}\n💵 Total: ${money(total)}${debt?'\n📌 Débito anterior: '+money(debt)+'\n💵 Total com Pix: '+money(total+debt):''}${available<quantity?'\n⏳ '+(quantity-available)+' unidade(s) em até '+(Number(p.manual_minutes)||15)+' minutos.':''}${jid.startsWith('tg:')?'':`\n\n${can?'1️⃣ '+(postpaid?'Confirmar pós-pago':'Pagar com saldo')+'\n2️⃣ Pagar com Pix':'1️⃣ Pagar com Pix'}\n0️⃣ Voltar`}`,[...(can?[[[postpaid?'Confirmar pós-pago':'Pagar com saldo','esim38_pay_wallet']]]:[]),[['Pagar com Pix','esim38_pay_pix']],[['Alterar quantidade','esim38_qty_back']],[['Voltar','menu_esim']]]);
 }
 const args=(s,c,jid)=>({key:s.esim38Key,customerId:c.id,jid,planId:s.plano?.id,ddd:s.ddd||'',quantity:s.quantidade,total:s.totalPedido});
 async function preparePix(jid,s,c){if(!s.bulk38)return;const h=await d.bulk.reserve(args(s,c,jid));if(h.payment_id)throw Error('Este pedido já possui um Pix. Confira o pagamento anterior antes de gerar outro.');}
 async function pay(jid,c,s,kind){if(locks.has(jid))return;locks.add(jid);try{
  if(s.etapa!=='esim38_confirm')throw Error('Escolha novamente a quantidade.');
  // A price change requires a new confirmation and checkout key.
  const price=Math.round(Number(await d.price(c.id,s.plano.id))*100),old=Math.round(s.plano.preco_revenda*100);if(price!==old){await confirm(jid,c,{...s,esim38Key:'bulk38:'+crypto.randomUUID()},s.quantidade);return;}
  if(kind==='pix'){return d.pix(jid,{...s,bulk38:true,tipo_pix:'SERVICO',tipo_compra:'ESIM',valor_pix:s.totalPedido,saldo_usado:0},c);}
  await d.bulk.reserve(args(s,c,jid));const result=await deliverCheckout(c.id,jid,{...s,bulk38:true},null);if(result===false)throw Error('Entrega em acompanhamento. Confira Meus eSIMs antes de comprar novamente.');return result;
 }finally{locks.delete(jid);}}
 async function sendUnit(u){
  const receipt=await d.get('SELECT state FROM esim_delivery_receipts WHERE order_id=?',[u.unit_order_id]);
  if(receipt?.state==='sent'){await d.run("UPDATE esim38_units SET state='sent',error=NULL WHERE order_id=?",[u.unit_order_id]);await d.run("UPDATE pedidos SET status='FINALIZADO',finalizado_em=COALESCE(finalizado_em,CURRENT_TIMESTAMP) WHERE id=? AND status='PENDENTE'",[u.unit_order_id]);return true;}
  if(u.unit_state!=='ready'||u.status==='CANCELADO')return false;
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
 async function message(jid,c,text){const s=await d.load(jid),value=String(text||'').trim().toLowerCase();if(!s?.etapa?.startsWith('esim38_')||['menu','/menu','sair'].includes(value))return false;try{
  if(s.etapa==='esim38_after_delivery'){
   if(value==='0')await d.main(jid,c);else if(value==='1')await helpBundle(jid,c,s.checkout_key);else if(value==='2')await d.history(jid,c);else if(value==='3')await d.catalog(jid,c);else await show(jid,'Escolha 1, 2, 3 ou 0 para voltar.');return true;
  }
  if(s.etapa==='esim38_help_unit'){
   const h=await d.get('SELECT * FROM esim38_checkouts WHERE checkout_key=? AND customer_id=? AND jid=?',[s.checkout_key,c.id,jid]);if(!h)throw Error('Pedido não encontrado.');
   const units=await d.bulk.units(s.checkout_key);if(value==='0')await afterMenu(jid,h,units);else{const selected=/^[1-9]\d*$/.test(value)?s.orders?.[Number(value)-1]:null;if(!selected||!units.some(u=>u.unit_order_id===selected&&u.status!=='CANCELADO'))await show(jid,'Escolha uma unidade da lista ou 0 para voltar.');else await d.help(jid,c,selected);}return true;
  }
  if(s.etapa==='esim38_bundle'){if(value==='0')await d.history(jid,c);else if(/^\d+$/.test(value)&&s.orders[Number(value)-1])await d.order(jid,c,s.orders[Number(value)-1]);else await show(jid,'Escolha uma unidade da lista.');return true;}
  if(value==='0'){await d.catalog(jid,c);return true;}
  if(s.etapa==='esim38_quantity'){if(value==='4'){await d.save(jid,{...s,etapa:'esim38_custom'});await show(jid,'📦 Digite a quantidade desejada (1 a 100).\n0️⃣ Voltar');}else if(/^[123]$/.test(value))await confirm(jid,c,s,Number(value));else await show(jid,'Escolha 1, 2, 3 ou 4.');}
  else if(s.etapa==='esim38_custom'){await confirm(jid,c,s,Number(value));}
  else if(s.etapa==='esim38_confirm'){const rev=await d.get('SELECT * FROM revendas WHERE id=?',[c.id]),can=await d.postpaid(rev)||Number(rev.saldo)>=s.totalPedido;if(value==='1')await pay(jid,c,s,can?'wallet':'pix');else if(value==='2'&&can)await pay(jid,c,s,'pix');else await show(jid,'Escolha uma opção de pagamento ou 0 para voltar.');}
 }catch(e){await show(jid,'⚠️ '+e.message);}return true;}
 async function callback(jid,c,data){if(!data.startsWith('esim38_'))return false;try{let m;if((m=data.match(/^esim38_bundle_(\d+)$/)))await bundle(jid,c,Number(m[1]));else {const s=await d.load(jid);if(!s?.etapa?.startsWith('esim38_'))throw Error('Abra o plano novamente.');if(data==='esim38_qty_back')await begin(jid,c,s.plano,s.ddd);else if(data==='esim38_qty_custom'){await d.save(jid,{...s,etapa:'esim38_custom'});await show(jid,'📦 Digite a quantidade desejada (1 a 100).',[[['Voltar','esim38_qty_back']]]);}else if((m=data.match(/^esim38_qty_([123])$/)))await confirm(jid,c,s,Number(m[1]));else if((m=data.match(/^esim38_pay_(wallet|pix)$/)))await pay(jid,c,s,m[1]);}}
 catch(e){await show(jid,'⚠️ '+e.message);}return true;}
 async function tick(){if(ticking)return;ticking=true;try{await d.bulk.init();await d.bulk.expire();await d.bulk.assignWaiting();
 await d.run("UPDATE esim38_units SET state='sent',error=NULL WHERE order_id IN (SELECT order_id FROM esim_delivery_receipts WHERE state='sent') AND state!='sent'");
 await d.run("UPDATE esim38_units SET state='canceled' WHERE order_id IN (SELECT id FROM pedidos WHERE status='CANCELADO') AND state!='canceled'");
 for(const old of await d.all("SELECT order_id FROM esim38_legacy_ready WHERE state='ready' LIMIT 10")){const claim=await d.run("UPDATE esim38_legacy_ready SET state='sending' WHERE order_id=? AND state='ready'",[old.order_id]);if(!claim.changes)continue;try{const ok=await d.deliverManual(old.order_id);await d.run('UPDATE esim38_legacy_ready SET state=? WHERE order_id=?',[ok?'sent':'uncertain',old.order_id]);}catch(e){await d.run("UPDATE esim38_legacy_ready SET state='uncertain' WHERE order_id=?",[old.order_id]);await d.alert('⚠️ Entrega pendente do mesmo QR: pedido #'+old.order_id);}}
 const ready=await d.all("SELECT DISTINCT checkout_key FROM esim38_units WHERE state IN ('ready','uncertain') LIMIT 20");for(const r of ready)for(const u of await d.bulk.units(r.checkout_key))await sendUnit(u);await d.run("UPDATE pix_pedidos SET status='delivered' WHERE status IN ('completed','manual_pending','delivery_pending') AND EXISTS(SELECT 1 FROM esim38_checkouts h WHERE h.payment_id=pix_pedidos.payment_id AND h.gateway=pix_pedidos.gateway AND h.state='allocated' AND EXISTS(SELECT 1 FROM esim38_units u JOIN pedidos p ON p.id=u.order_id WHERE u.checkout_key=h.checkout_key AND p.status='FINALIZADO') AND NOT EXISTS(SELECT 1 FROM esim38_units u JOIN pedidos p ON p.id=u.order_id WHERE u.checkout_key=h.checkout_key AND p.status NOT IN ('FINALIZADO','CANCELADO')))");
 await flushAfterMenus();
 await d.restock.materialize();await d.restock.flush();}finally{ticking=false;}}
 async function stock(key,planId,count){await d.bulk.assignWaiting();await d.restock.record(key,planId,count);await tick();}
 return {begin,confirm,message,callback,preparePix,deliverCheckout,bundle,tick,stock};
}
module.exports={createEsimBulkFlow};
