'use strict';
const {fromOrder}=require('./esim-offers');
const {VALID}=require('./esim-ddd-reader');

function customer(name){
 const first=String(name||'').normalize('NFC').trim().split(/\s/)[0];
 if(!/^\p{L}+(?:[-’']\p{L}+)*$/u.test(first)||/^(cliente|assinante|usuário|telegram|revenda)$/i.test(first))return '';
 const chars=Array.from(first.split(/[-’']/)[0]);
 return chars.slice(0,Math.min(2,chars.length-1)).join('')+'***';
}
function product(value,fallback){
 const s=String(value||'').replace(/\s+/g,' ').trim();
 return !s||s.length>300||/@|https?:|www\.|LPA:|(?:\d[\s().+-]*){8}|[<>\u202a-\u202e]/i.test(s)?fallback:s;
}
function completed(source,r){
 if(/CANCEL|ESTORN|REFUND|REJEIT|FALH|FAILED/i.test(r.status)||Number(r.estornado)>0)return false;
 if(source==='pedido')return r.status==='FINALIZADO'&&Number(r.cobrado)>0;
 if(source==='hero')return r.status==='finished'&&!!r.activation_id&&!!r.phone&&
  (Number(r.sms_received)===1||!!r.sms_code)&&r.refund_status!=='credited'&&r.payment_method!=='external';
 return source==='consulta'&&r.status==='PAGO'&&!!r.confirmado_em;
}
const cards=require('./telegram-sale-cards');
async function notice(d,hasTable,source,r,p,cfg={},sequence=async()=>0){
 let kind,label,ddd='',price,country,quantity=1;
 const snap=source==='pedido'?fromOrder(r):null;
 let payload=p.payload||'menu';
 const catalog=r.servico_id&&await hasTable('servicos_catalogo')&&await d.get('SELECT * FROM servicos_catalogo WHERE id=?',[r.servico_id]);
 if(source==='consulta'){
  kind='vip';
  const plan=r.plano_id&&await hasTable('consulta_assinatura_planos')&&await d.get('SELECT * FROM consulta_assinatura_planos WHERE id=?',[r.plano_id]);
  price=plan?.preco;label='ConsultaVIP'+(plan?.nome?' • '+product(plan.nome,'VIP'):'');
 }else if(source==='hero'){
  kind='sms';
  const offer=await d.smsPublicOffer?.(r);
  price=offer?.preco;
  country=cards.country(r.country,offer?.pais);
  label=product(offer?.nome||p.service,'Número SMS');
  if(/^[a-z0-9]{1,16}$/.test(r.service||''))payload='sms_'+r.service;
 }else if(snap?.plano_id||/^esim_/.test(payload)||/^eSIM\b/i.test(p.service)){
  kind='esim';
  if(r.id&&await hasTable('esim38_units')){
   const batch=await d.get(`SELECT MIN(u.order_id) leader,COUNT(*) n,
    SUM(CASE WHEN o.status='FINALIZADO' AND o.cobrado>0 AND COALESCE(o.estornado,0)=0 THEN 1 ELSE 0 END) done
    FROM esim38_units u JOIN pedidos o ON o.id=u.order_id
    WHERE u.checkout_key=(SELECT checkout_key FROM esim38_units WHERE order_id=?)`,[r.id]);
   if(batch.n>1){
    if(batch.leader!==r.id)return {skip:true};
    if(batch.done!==batch.n)return null;
    quantity=batch.n;
   }
  }
  const item=await hasTable('esim_estoque')&&await d.get("SELECT plano_id,ddd FROM esim_estoque WHERE pedido_id=? AND status='VENDIDO' LIMIT 1",[r.id]);
  const manual=await hasTable('esim_manual_fulfillment')&&await d.get('SELECT plan_id,ddd,state FROM esim_manual_fulfillment WHERE order_id=?',[r.id]);
  if(manual&&manual.state!=='sent')return null;
  const id=Number(snap?.plano_id||item?.plano_id||manual?.plan_id);
  if(Number.isSafeInteger(id)&&id>0)payload='esim_'+id;
  if(!/^(esim|servico)_\d+$/.test(payload))payload='esim_0';
  const area=String(item?.ddd||manual?.ddd||'').trim();
  if(VALID.has(area))ddd=area;
  const planId=id||Number(payload.match(/^esim_(\d+)$/)?.[1]);
  const current=planId&&await hasTable('esim_planos')&&await d.get('SELECT * FROM esim_planos WHERE id=?',[planId]);
  const plan=product(snap?.nome_plano||current?.nome_plano||catalog?.nome,'eSIM');
  price=current?.preco_cliente;
  label=cards.branded(/^eSIM\b/i.test(plan)?plan:'eSIM '+plan,snap?.categoria||current?.categoria);
  if(quantity>1){
   const batch=await d.get('SELECT ddd FROM esim38_checkouts WHERE checkout_key=(SELECT checkout_key FROM esim38_units WHERE order_id=?)',[r.id]);
   ddd=VALID.has(batch?.ddd)?batch.ddd:'';
  }
 }else if(/^premium_/.test(payload)){
  kind='premium';price=catalog?.preco_padrao;
  label=product(catalog?.nome_exibicao||catalog?.nome,'Premium');
 }else{
  kind='service';price=catalog?.preco_padrao;label=product(catalog?.nome_exibicao||catalog?.nome,'Serviço digital');
 }
 const fields=[['👤 Cliente',customer(p.name)],[kind==='service'?'🛠 Serviço':'📱 Produto',label],['📍 DDD',ddd],['🌎 País',country]];
 const time=r.finalizado_em||r.confirmado_em||r.updated_at||r.criado_em||r.created_at||new Date().toISOString();
 return {...cards.card(kind,cfg,await sequence(kind),fields,price,quantity,time),batch:quantity>1,payload};
}

// Resolve availability when opening the link, since stock may change after publication.
async function availableLink(d,userId,payload){
 if(!/^esim_\d+$/.test(payload))return true;
 const plans=await d.all("SELECT p.id,p.nome_plano FROM esim_planos p WHERE p.ativo=1 AND (p.delivery_mode='HYBRID' OR EXISTS (SELECT 1 FROM esim_estoque e WHERE e.plano_id=p.id AND e.status='DISPONIVEL')) ORDER BY p.nome_plano,p.id");
 if(plans.some(p=>'esim_'+p.id===payload))return true;
 const rows=plans.slice(0,8).map(p=>[{text:String(p.nome_plano).slice(0,60),callback_data:'esim_'+p.id}]);
 rows.push([{text:'📱 Ver todos os planos',callback_data:'menu_esim'}]);
 await d.bot().sendMessage(userId,plans.length?'Este plano está esgotado. Escolha outro eSIM disponível.':'Nenhum eSIM disponível no momento.',{reply_markup:{inline_keyboard:rows}});
 return false;
}
module.exports={customer,completed,notice,availableLink};
