const {test}=require('node:test');
const assert=require('node:assert/strict');
const {limit,recover,refusal}=require('../hero-price-recovery');
const offer={cost:3.5,quote:{fx:5,flat:1,pct:2}};
const order={status:'uncertain',id:76,price_brl:43,cost_at_quote:3,last_error:refusal,payment_method:'pix',refund_status:'none',customer_jid:'x'};
test('fees and margin constrain the ceiling',()=>{
 assert.equal(limit(order,offer),null);
 const cap=limit(order,offer,true);
 assert.ok(cap>5&&cap*5+1+.86<=30);
 assert.equal(limit(order,{...offer,cost:6},true),null);
});
test('only confirmed refusal without activation or refund reaches claim',async()=>{
 const p={cliente_jid:'x',status:'delivery_pending'};
 for(const change of [{last_error:'timeout'},{activation_id:'1'},{refund_status:'credited'},{phone:'123'},{sms_received:1}]){
 assert.equal(await recover({...order,...change},p,()=>assert.fail(),()=>assert.fail()),false);
 }
});
test('atomic claim permits only one purchase',async()=>{
 const db=new (require('node:sqlite').DatabaseSync)(':memory:');
 db.exec(`CREATE TABLE hero_sms_orders AS SELECT 76 id, 'uncertain' status, NULL price_retry_limit, NULL activation_id, NULL phone, 0 sms_received,NULL sms_code,'none' refund_status,'p' payment_id,1 customer_id,'x' customer_jid,'56' country,'wa' service,43 price_brl,'pix' payment_method,NULL last_error;
 CREATE TABLE hero_sms_refund_ledger(order_id);
 CREATE TABLE pix_pedidos AS SELECT 'p' payment_id,'delivery_pending' status;`);
 db.prepare('UPDATE hero_sms_orders SET last_error=?').run(refusal);
 const o={...order,...db.prepare('SELECT * FROM hero_sms_orders').get()};
 const claim=()=>recover(o,{cliente_jid:'x',status:'delivery_pending'},async()=>({...offer,cost:3.1}),(sql,args)=>db.prepare(sql).run(...args));
 assert.deepEqual(await Promise.all([claim(),claim()]),[true,false]);
 db.close();
});
