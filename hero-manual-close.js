'use strict';
// A single guarded write preserves the original diagnostic and all financial entries.
const eligible = `status='uncertain' AND payment_method='saldo' AND refund_status='none'
 AND activation_id IS NULL AND phone IS NULL AND sms_code IS NULL AND COALESCE(sms_received,0)=0
 AND price_brl>0 AND last_error LIKE 'Hero SMS recusou a operação (HTTP 422): %'
 AND instr(last_error,'"title":"WRONG_MAX_PRICE"')>0
 AND EXISTS (SELECT 1 FROM hero_sms_wallet_debits d WHERE d.order_id=hero_sms_orders.id
   AND d.customer_id=hero_sms_orders.customer_id AND d.amount_brl=hero_sms_orders.price_brl)
 AND NOT EXISTS (SELECT 1 FROM hero_sms_refund_ledger r WHERE r.order_id=hero_sms_orders.id)`;
exports.canClose=(get,id)=>get('SELECT id FROM hero_sms_orders WHERE id=? AND '+eligible,[id]);
exports.close=async(run,id,amount)=>{
 if(!Number.isSafeInteger(id)||id<1||!Number.isFinite(amount)||amount<=0)return false;
 const result=await run("UPDATE hero_sms_orders SET status='manual_delivered',updated_at=CURRENT_TIMESTAMP WHERE id=? AND price_brl=? AND "+eligible,[id,amount]);
 return result.changes===1;
};
