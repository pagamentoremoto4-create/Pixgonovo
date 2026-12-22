'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const source=require('node:fs').readFileSync(require.resolve('../index.js'),'utf8');
function section(a,b){
 const i=source.indexOf(a),j=source.indexOf(b,i);
 assert(i>=0&&j>i);
 return source.slice(i,j);
}
const flow=require('../hero-wa-flow');
const key={country:'73',service:'wa',preco:32};
const offer={...key,nome:'WhatsApp',stock:1,cost:1,quote:{cost:1,price:32,createdAt:Date.now()}};
function setup(saldo=0,mode='PRE_PAGO'){
 const calls=[];
 const ctx=vm.createContext({
  heroCountryPicker:require('../hero-country-picker'),heroCountryLabel:()=> 'Brasil',
  heroCommerce:{live:async()=>offer,allowed:async()=>true},customerBilling:{heroMode:async()=>mode},
  get:async sql=>sql.includes('saldo')?{saldo}:null,brl:v=>'R$ '+v,
  salvarSessaoPedido:async(_,s)=>ctx.sess=s,enviarTexto:async(_,text)=>ctx.text=text,
  from:'wa:1',cliente:{id:1},heroCheckout:async(...args)=>calls.push(args[3]),calls,
  heroWaFlow:{readQuote:fn=>flow.readQuote(fn,async()=>{})},heroSmsChave:async()=>'dummy',
  heroProtocol:{providerErrorSummary:()=>''}
 });
 vm.runInContext(section('const heroWaQuoting','async function heroTelegramApps')+section('async function heroSmsV1','async function heroReplaceOrder'),ctx);
 ctx.select=()=>ctx.heroWaSelect(ctx.from,{heroPaises:[key],heroPagina:3},ctx.cliente,'1');
 ctx.reply=option=>{
  ctx.opcao=ctx.lower=option;
  return vm.runInContext('(async()=>{'+section("  if(sess?.etapa==='hero_oferta'){","  if (sess?.etapa === 'online_categorias')")+'})()',ctx);
 };
 return ctx;
}
test('saldo negativo vai direto ao Pix, sem compra ao digitar 1',async()=>{
 const c=setup(-139);await c.select();assert.equal(c.sess.etapa,'hero_oferta');
 assert.doesNotMatch(c.text,/Pagar com saldo/);assert.match(c.text,/Pagar com Pix/);
 await c.reply('1');assert.deepEqual(c.calls,[]);await c.reply('2');assert.deepEqual(c.calls,['pix']);
});
test('saldo e pós-pago mantêm opção 1',async()=>{
 for(const c of [setup(32),setup(-1,'POS_PAGO')]){
  await c.select();assert.match(c.text,/Pagar com saldo|Usar pós-pago/);
  await c.reply('1');assert.deepEqual(c.calls,['saldo']);
 }
});
test('falha na consulta preserva país e página sem autorizar pagamento',async()=>{
 const c=setup();c.heroCommerce.live=async()=>{throw Error('timeout');};
 await c.select();assert.match(c.text,/Tentar novamente/);assert.equal(c.sess.heroPagina,3);
 assert.equal(c.sess.heroSelecionado.country,'73');assert.equal(c.sess.heroOferta,undefined);
});
test('somente GET de cotação repete uma vez em erro transitório',async()=>{
 for(const [method,path,status,n] of [['GET','/activations/offers/sms?services=wa',503,2],['GET','/activations/offers/sms?services=wa',401,1],['POST','/activations',503,1],['GET','/activations/offers/sms',503,1]]){
  const c=setup();let count=0;c.axios=async()=>({status:++count===1?status:200,data:'ok'});
  const result=c.heroSmsV1(method,path);
  if(n===2)assert.equal(await result,'ok');else await assert.rejects(result);
  assert.equal(count,n);
 }
 let tries=0;await assert.rejects(flow.readQuote(async()=>{tries++;throw Object.assign(Error(),{code:'ECONNABORTED'});},async()=>{}));assert.equal(tries,2);
});
test('checkout real simulado bloqueia mudança de custo e falha antes do débito ou Pix',async()=>{
 for(const method of ['saldo','pix','changed','down']){
  const c=setup(50);let debits=0,pix=0,orders=0;
  Object.assign(c,{heroPedidosInit:async()=>{},heroSmsVitrine:async()=>[offer],heroValidCountry:()=>true,
   heroPurchaseRejection:require('../hero-sms-purchase-rejection'),checkoutError:require('../hero-sms-checkout-errors').checkoutError,
   gatewaysPagamentoAtivos:async()=>({lista:['mercadopago'],padrao:'mercadopago'}),
   run:async()=>{orders++;return {lastID:1};},DB_PATH:':memory:',debitHeroOrder:async()=>({changes:++debits}),
   heroBuyPaid:async()=>{},whatsappMenu:{pixReady:async()=>true},verificarPagamento:()=>{},
   gerarPix:async()=>{pix++;return {paymentId:'test',qrCode:'test'};}
  });
  vm.runInContext(section('const heroCheckoutInFlight =','async function heroApplyPurchaseRejection'),c);
  await c.select();
  if(method==='changed')c.heroCommerce.live=async()=>({...offer,cost:2});
  if(method==='down')c.heroCommerce.live=async()=>{throw Error('timeout');};
  await c.reply(method==='saldo'?'1':'2');
  if(['changed','down'].includes(method)){assert.equal(orders,0);assert.match(c.text,/Consultar novo preço/);}
  assert.equal(pix,Number(method==='pix'));assert.equal(debits,Number(method==='saldo'));
 }
});
test('cartão com SMS usa um único título e pedidos têm estado visível',()=>{
 const result=require('../hero-sms-order-card').renderOrderCard({status:'sms_received',sms_code:'test'});
 assert.equal(JSON.stringify(result).match(/SMS RECEBIDOS/g).length,1);
 assert.equal(flow.orderLabel('number_received'),'Aguardando SMS');
});
