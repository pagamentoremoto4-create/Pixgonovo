const test=require('node:test'),assert=require('node:assert/strict');
const {canClose,close}=require('../hero-manual-close');
test('entrega manual só encerra pedido elegível uma vez, preservando a carteira',async()=>{
 const db=new (require('node:sqlite').DatabaseSync)(':memory:');
 db.exec(`CREATE TABLE hero_sms_orders(id INTEGER,customer_id INTEGER,price_brl REAL,status,payment_method,refund_status,activation_id,phone,sms_code,sms_received,last_error,updated_at);
 CREATE TABLE hero_sms_wallet_debits(order_id,customer_id,amount_brl);
 CREATE TABLE hero_sms_refund_ledger(order_id);
 INSERT INTO hero_sms_orders VALUES(1,2,43,'uncertain','saldo','none',NULL,NULL,NULL,0,'Hero SMS recusou a operação (HTTP 422): {"title":"WRONG_MAX_PRICE"}',NULL);
 INSERT INTO hero_sms_orders SELECT 2,customer_id,price_brl,status,payment_method,refund_status,NULL,NULL,NULL,0,last_error,NULL FROM hero_sms_orders;`);
 const get=(s,p)=>db.prepare(s).get(...p),run=(s,p)=>db.prepare(s).run(...p);
 assert.equal(await close(run,1,43),false);
 db.exec('INSERT INTO hero_sms_wallet_debits VALUES(1,2,43),(2,2,43)');
 assert.ok(await canClose(get,1));
 for(const q of ["UPDATE hero_sms_orders SET status='paid'","UPDATE hero_sms_orders SET payment_method='pix'","UPDATE hero_sms_orders SET refund_status='credited'","UPDATE hero_sms_orders SET sms_received=1","UPDATE hero_sms_orders SET last_error='timeout'","UPDATE hero_sms_wallet_debits SET customer_id=4","UPDATE hero_sms_wallet_debits SET amount_brl=10","INSERT INTO hero_sms_refund_ledger VALUES(1)"]){
 db.exec('SAVEPOINT scenario;'+q);
 assert.equal(await close(run,1,43),false);
 db.exec('ROLLBACK TO scenario; RELEASE scenario');
 }
 assert.equal(await close(run,1,42),false);
 assert.equal(await close(run,1,43),true);
 assert.equal(await close(run,1,43),false);
 assert.equal(get('SELECT status FROM hero_sms_orders WHERE id=1',[]).status,'manual_delivered');
 assert.equal(get('SELECT status FROM hero_sms_orders WHERE id=2',[]).status,'uncertain');
 assert.equal(get('SELECT count(*) n FROM hero_sms_refund_ledger',[]).n,0);
 assert.equal(get('SELECT sum(amount_brl) n FROM hero_sms_wallet_debits',[]).n,86);
 db.close();
});
