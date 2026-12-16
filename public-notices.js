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
async function notice(d,hasTable,source,r,p){
 let title='✅ Nova Venda Realizada',button='🛒 Comprar também',label,ddd='';
 const snap=source==='pedido'?fromOrder(r):null;
 let payload=p.payload||'menu';
 const catalog=r.servico_id&&await hasTable('servicos_catalogo')&&await d.get('SELECT nome FROM servicos_catalogo WHERE id=?',[r.servico_id]);
 if(source==='consulta'){
  title='⭐ Nova Assinatura VIP Realizada';button='⭐ Assinar também';
  const plan=r.plano_id&&await hasTable('consulta_assinatura_planos')&&await d.get('SELECT nome FROM consulta_assinatura_planos WHERE id=?',[r.plano_id]);
  label='ConsultaVIP'+(plan?.nome?' • '+product(plan.nome,'VIP'):'');
 }else if(source==='hero'){
  label=product(p.service,'Número SMS');
 }else if(snap?.plano_id||/^esim_/.test(payload)||/^eSIM\b/i.test(p.service)){
  const item=await hasTable('esim_estoque')&&await d.get("SELECT plano_id,ddd FROM esim_estoque WHERE pedido_id=? AND status='VENDIDO' LIMIT 1",[r.id]);
  const manual=await hasTable('esim_manual_fulfillment')&&await d.get('SELECT plan_id,ddd,state FROM esim_manual_fulfillment WHERE order_id=?',[r.id]);
  if(manual&&manual.state!=='sent')return null;
  const id=Number(snap?.plano_id||item?.plano_id||manual?.plan_id);
  if(Number.isSafeInteger(id)&&id>0)payload='esim_'+id;
  if(!/^(esim|servico)_\d+$/.test(payload))payload='esim_0';
  const area=String(item?.ddd||manual?.ddd||'').trim();
  if(VALID.has(area))ddd='📍 DDD '+area;
  const planId=id||Number(payload.match(/^esim_(\d+)$/)?.[1]);
  const current=planId&&await hasTable('esim_planos')&&await d.get('SELECT nome_plano FROM esim_planos WHERE id=?',[planId]);
  const plan=product(snap?.nome_plano||current?.nome_plano||catalog?.nome,'eSIM');
  label=/^eSIM\b/i.test(plan)?plan:'eSIM '+plan;
 }else if(/^premium_/.test(payload)){
  title='💎 Nova Assinatura Premium Realizada';button='💎 Assinar também';
  label=product(catalog?.nome,'Premium');
 }else{
  title='✅ Serviço Concluído';button='🛒 Contratar também';label=product(catalog?.nome,'Serviço digital');
 }
 const name=customer(p.name);
 const text=[title+'\n','📦 '+label,ddd,name&&'👤 '+name].filter(Boolean).join('\n');
 return {text,button,payload};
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
