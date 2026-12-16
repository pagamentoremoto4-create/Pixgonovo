'use strict';
const {transaction}=require('./customer-billing');
// One merchant-funded exception. Never create a provider refund receipt.
async function adjust(filename){
 return transaction(filename,async({get,run})=>{
  const o=await get('SELECT * FROM hero_sms_orders WHERE id=75');
  if(!o||String(o.activation_id)!=='1293660397'||o.price_brl!==43||o.payment_method!=='pix'||
     o.expires_at!=='2026-12-16T23:03:38.000Z'||Date.parse(o.expires_at)>Date.now())return 'identity_mismatch';
  const existing=await get('SELECT * FROM hero_sms_refund_ledger WHERE order_id=75');
  if(existing||o.refund_status!=='none')return existing?.customer_id===o.customer_id&&existing.amount_brl===43&&o.refund_status==='credited'?'already_credited':'review_ledger';
  if(!['number_received','cancel_pending','canceled'].includes(o.status)||o.sms_received||o.sms_code||
     await get('SELECT 1 FROM hero_sms_sms_events WHERE order_id=75'))return 'review_activation';
  const paid=await get(`SELECT 1 FROM pix_pedidos p JOIN hero_sms_pix_receipts r ON r.payment_id=p.payment_id
    WHERE p.payment_id=? AND p.revenda_id=? AND p.cliente_jid=? AND p.gateway='mercadopago'
    AND p.valor=43 AND p.status='delivered' AND r.order_id=75 AND r.amount_brl=43
    AND r.gateway=p.gateway AND r.provider_status='completed'`,[o.payment_id,o.customer_id,o.customer_jid]);
  if(!paid)return 'review_payment';
  await run("INSERT INTO hero_sms_refund_ledger(order_id,customer_id,amount_brl,source) VALUES(75,?,43,'merchant_authorized_expired_75')",[o.customer_id]);
  const change=await run('UPDATE revendas SET saldo=COALESCE(saldo,0)+43,atualizado_em=CURRENT_TIMESTAMP WHERE id=?',[o.customer_id]);
  if(change.changes!==1)throw Error('missing_customer');
  await run("UPDATE hero_sms_orders SET status='canceled',refund_status='credited',last_error='Crédito autorizado pela loja. Reembolso da Hero não confirmado.',updated_at=CURRENT_TIMESTAMP WHERE id=75");
  const state=JSON.stringify({status:'canceled',phone:o.phone,refund_status:'credited',payment_method:'pix'});
  await run(`INSERT INTO hero_sms_external_events(order_id,state,delivered) VALUES(75,?,0)
    ON CONFLICT(order_id) DO UPDATE SET state=excluded.state,delivered=0,updated_at=CURRENT_TIMESTAMP`,[state]);
  return 'credited_43';
 });
}
module.exports={adjust};
