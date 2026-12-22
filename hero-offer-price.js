'use strict';

// All amounts here are in the provider currency, before conversion and fees.
const minimum=0.0067;
function amount(value){
  if(typeof value!=='number' && !(typeof value==='string' && /^\d+(\.\d+)?$/.test(value)))return NaN;
  return Number(value);
}
function choosePrice(offer,rejected=0){
  const p=offer?.prices;
  const base=amount(p?.default??p?.retail??p?.min);
  if(!Number.isFinite(base)||base<0)throw Error('Oferta SMS inválida; preço inválido.');
  const rates=[p.default,p.retail,p.min].filter(x=>x!=null).map(amount);
  if(rates.some(v=>!Number.isFinite(v)||v<0))throw Error('Preço da oferta inválido.');
  const floor=Math.max(minimum,...rates);
  const valid=v=>Number.isFinite(v)&&v>=floor&&v>rejected;
  const map=offer.map;
  if(map!=null && (typeof map!=='object'||(Array.isArray(map)&&map.length)))return null;
  if(map!=null && Object.keys(map).length){
    const levels=Object.entries(map)
      .filter(([,qty])=>amount(qty)>0 && Number.isSafeInteger(amount(qty)))
      .map(([price])=>amount(price)).filter(valid);
    return levels.length?Math.min(...levels):null;
  }
  // Without a price ladder, never fabricate a higher bid.
  if(offer.counts?.defaultPrice!=null && !(amount(offer.counts.defaultPrice)>0) && floor===amount(p.default))return null;
  return rates.includes(floor)&&valid(floor)?floor:null;
}

async function rejectedPrices(all){
  const rows=await all(`SELECT o.service,o.country,MAX(COALESCE(o.price_retry_limit,o.cost_at_quote)) AS rejected
    FROM hero_sms_purchase_rejections r JOIN hero_sms_orders o ON o.id=r.order_id
    WHERE r.code='WRONG_MAX_PRICE' AND r.http_status=422 AND r.source='provider_purchase_response'
    AND r.created_at>=datetime('now','-1 hour') AND o.activation_id IS NULL
    GROUP BY o.service,o.country`);
  return new Map(rows.map(r=>[r.service+':'+r.country,Number(r.rejected)]));
}
async function auditRejections(all){
  return all(`SELECT o.id,o.service,o.country,o.cost_at_quote,o.status,o.refund_status,
    CASE WHEN o.payment_method='postpaid' AND o.refund_status='not_charged' AND d.order_id IS NULL AND a.charged_at IS NULL THEN 'not_charged'
    WHEN o.refund_status='credited' AND l.customer_id=o.customer_id AND l.amount_brl=o.price_brl
    AND l.source='purchase_WRONG_MAX_PRICE' THEN 'credited' ELSE 'review' END AS result
    FROM hero_sms_purchase_rejections r JOIN hero_sms_orders o ON o.id=r.order_id
    LEFT JOIN hero_sms_refund_ledger l ON l.order_id=o.id
    LEFT JOIN hero_sms_postpaid a ON a.order_id=o.id
    LEFT JOIN hero_sms_wallet_debits d ON d.order_id=o.id
    WHERE r.code='WRONG_MAX_PRICE' AND r.created_at>=datetime('now','-24 hours')
    ORDER BY o.id DESC LIMIT 25`);
}
module.exports={choosePrice,rejectedPrices,auditRejections};
