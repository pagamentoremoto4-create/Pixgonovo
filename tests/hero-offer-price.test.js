'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {choosePrice,rejectedPrices,auditRejections}=require('../hero-offer-price');
const {parseOffers,saleQuote}=require('../hero-sms-commerce');
const {parseSmsOffers}=require('../hero-sms-countries');
const {compatibleCost}=require('../hero-sms-purchase-rejection');
const offer={prices:{default:1,retail:1.1,min:0.9},counts:{total:100,defaultPrice:0},
  map:{'0.9000':12,'1.0000':5,'1.1000':0,'1.2456':5,'1.3000':8}};
const response={data:{wa:{73:offer}}};
test('catálogos escolhem a menor faixa com disponibilidade acima do piso',()=>{
 assert.equal(choosePrice(offer),1.2456);
 assert.equal(parseOffers(response)[0].cost,1.2456);
 assert.equal(parseSmsOffers(response)[0].cost,1.2456);
 assert.equal(choosePrice({...offer,prices:{default:1,retail:1,min:1.3}}),1.3);
});
test('recusa bloqueia apenas a mesma combinação e nunca inventa lance',()=>{
 const rejected=new Map([['wa:73',1.2456]]);
 assert.equal(parseOffers(response,['wa'],rejected)[0].cost,1.3);
 assert.equal(parseOffers(response,['wa'],new Map([['wa:36',1.3]]))[0].cost,1.2456);
 rejected.set('wa:73',1.3);
 assert.equal(parseOffers(response,['wa'],rejected)[0].stock,0);
 assert.equal(choosePrice({...offer,map:undefined,prices:{default:1}}),null);
 assert.equal(choosePrice({prices:{default:1},counts:{total:10}},1),null);
 assert.equal(choosePrice({prices:{default:0.001}}),null);
 assert.equal(choosePrice({...offer,map:{'1.5000':0}}),null);
});
test('câmbio, taxas e margem cobertos e mudança exige nova confirmação',()=>{
 const cost=choosePrice(offer),cfg={fx:5.37,flat:1.3,pct:3.4};
 const q=saleQuote(cost,cfg);
 const net=q.price*(1-cfg.pct/100)-cfg.flat-cost*cfg.fx;
 assert.ok(net>=25&&net<25.01);
 assert.equal(compatibleCost(q,{cost,quote:q}),true);
 assert.equal(compatibleCost(q,{cost:1.3,quote:saleQuote(1.3,cfg)}),false);
});
test('consulta SQLite distingue créditos, pós-pago, pendência e recusa antiga',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec(`CREATE TABLE hero_sms_orders(id,service,country,cost_at_quote,price_retry_limit,activation_id,status,refund_status,customer_id,price_brl,payment_method);
 CREATE TABLE hero_sms_purchase_rejections(order_id,code,http_status,source,created_at);
 CREATE TABLE hero_sms_wallet_debits(order_id);
 CREATE TABLE hero_sms_postpaid(order_id,charged_at);
 CREATE TABLE hero_sms_refund_ledger(order_id,customer_id,amount_brl,source);
 INSERT INTO hero_sms_orders VALUES(1,'wa','73',1.2,NULL,NULL,'canceled','credited',2,32,'pix'),
 (2,'wa','73',1.4,NULL,NULL,'canceled','not_charged',2,32,'postpaid'),
 (3,'wa','73',2,NULL,NULL,'purchase_rejected','none',2,32,'saldo');
 INSERT INTO hero_sms_refund_ledger VALUES(1,2,32,'purchase_WRONG_MAX_PRICE');
 INSERT INTO hero_sms_purchase_rejections SELECT id,'WRONG_MAX_PRICE',422,'provider_purchase_response',datetime('now',CASE WHEN id=3 THEN '-2 hours' ELSE '-1 minute' END) FROM hero_sms_orders;`);
 const all=sql=>db.prepare(sql).all();
 assert.equal((await rejectedPrices(all)).get('wa:73'),1.4);
 assert.deepEqual((await auditRejections(all)).map(o=>o.result),['review','not_charged','credited']);
});
