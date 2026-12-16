'use strict';
const refusal='Hero SMS recusou a operação (HTTP 422): {"title":"WRONG_MAX_PRICE","details":"Maximum price is less than the allowed price."}';

function limit(order,offer,exception=false){
  const {fx,flat,pct}=offer.quote;
  if(![fx,flat,pct,offer.cost,order.price_brl].every(Number.isFinite)||fx<=0||flat<0||pct<0||pct>=100||offer.cost<=0)return null;
  const budget=exception?30:order.price_brl-25;
  const available=budget-flat-order.price_brl*pct/100;
  const cap=Math.floor(available/fx*10000)/10000;
  if(cap<offer.cost||cap*fx>available+1e-9||cap<=Number(order.cost_at_quote))return null;
  return cap;
}
async function recover(o,p,live,run){
  if(o.status!=='uncertain'||o.last_error!==refusal||o.payment_method!=='pix'||
    o.activation_id||o.phone||o.sms_received||o.sms_code||o.refund_status!=='none'||
    p.cliente_jid!==o.customer_jid||!['completed','delivery_pending'].includes(p.status))return false;
  const exception=o.id===75&&o.price_brl===43&&String(o.country)==='56'&&
    /^2026-12-16 (19|22):(29|30):/.test(o.created_at)&&Date.now()<Date.parse('2026-12-16T23:30:00Z');
  if(!exception&&o.id<=75)return false;
  const offer=await live(o);
  const cap=limit(o,offer,exception);
  console.log('HERO_PRICE_CHECK',o.id,JSON.stringify({original:o.cost_at_quote,current:offer.cost,cap,exception}));
  if(!cap)return false;
  const changed=await run(`UPDATE hero_sms_orders SET status='paid',last_error=NULL,price_retry_limit=?
    WHERE id=? AND status='uncertain' AND last_error=? AND price_retry_limit IS NULL
    AND activation_id IS NULL AND phone IS NULL AND sms_received=0 AND sms_code IS NULL
    AND refund_status='none' AND payment_id=? AND customer_id=? AND customer_jid=?
    AND country=? AND service=? AND price_brl=? AND payment_method='pix'
    AND NOT EXISTS(SELECT 1 FROM hero_sms_refund_ledger WHERE order_id=hero_sms_orders.id)
    AND EXISTS(SELECT 1 FROM pix_pedidos WHERE payment_id=? AND status IN ('completed','delivery_pending'))
    AND NOT EXISTS(SELECT 1 FROM hero_sms_orders newer WHERE newer.customer_id=hero_sms_orders.customer_id
      AND newer.id>hero_sms_orders.id AND newer.service=hero_sms_orders.service AND newer.country=hero_sms_orders.country
      AND (newer.activation_id IS NOT NULL OR newer.status IN ('purchasing','paid','uncertain')))`,
    [cap,o.id,refusal,o.payment_id,o.customer_id,o.customer_jid,o.country,o.service,o.price_brl,o.payment_id]);
  return !!changed.changes;
}
module.exports={limit,recover,refusal};
