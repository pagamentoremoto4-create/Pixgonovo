// node --test stability.test.cjs (Node 22.13+)
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {DatabaseSync}=require('node:sqlite');
const src=require('node:fs').readFileSync(__dirname+'/index.js','utf8');
function part(from,to){
  const start=src.indexOf(from),end=src.indexOf(to,start+1);
  assert(start>=0&&end>start);
  return src.slice(start,end);
}
const retry=part('const waPrincipalRetry=', 'function agendarReconexaoSessaoMulti');
test('intervalos progressivos independentes por sessão',()=>{
  const ctx={};
  vm.runInNewContext(retry,ctx);
  const s={};
  assert.deepEqual(Array.from({length:8},()=>ctx.waRetryDelay(s)),[3000,5000,10000,20000,30000,45000,300000,300000]);
  assert.equal(ctx.waRetryDelay({}),3000);
});
test('timer único, ignora socket ativo e não força QR',()=>{
  let calls=0,registered=false;
  const timers=[],s={enabled:true};
  const ctx={whatsappExtra:{a:s},setTimeout:f=>timers.push(f),
    sessaoWhatsAppRegistrada:()=>registered,iniciarWhatsAppExtra:async(k,o)=>{assert.equal(o.modo,'restaurar');calls++}};
  vm.runInNewContext(retry+part('function agendarReconexaoExtra','async function processarMensagemSuporte'),ctx);
  const run=()=>ctx.agendarReconexaoExtra('a');
  run();run();assert.equal(timers.length,1);timers.shift()();
  registered=true;run();s.socket={};timers.shift()();assert.equal(calls,0);
  s.socket=null;run();timers.shift()();assert.equal(calls,1);
});
test('seleção real da fila em SQLite',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE hero_sms_orders(id,status,payment_method,activation_id,updated_at);
    CREATE TABLE hero_sms_message_refs(order_id,updated_at);
    CREATE TABLE hero_sms_external_events(order_id,state,delivered);
    CREATE TABLE hero_sms_notifications(order_id,code,delivered);
    INSERT INTO hero_sms_orders VALUES
    (1,'finished','pix',1,'2026-01-01'),(2,'canceled','pix',2,'2026-01-01'),
    (3,'test_closed','pix',3,'2026-01-01'),(4,'number_received','pix',4,NULL),
    (5,'finished','pix',5,NULL),(6,'canceled','pix',6,NULL),(7,'finished','external',7,NULL),
    (8,'finished','pix',8,'2026-01-03');
    INSERT INTO hero_sms_message_refs SELECT id,'2026-01-02' FROM hero_sms_orders WHERE id IN(1,2,3,8);
    INSERT INTO hero_sms_external_events VALUES(5,'done',0),(7,'done',0);
    INSERT INTO hero_sms_notifications VALUES(6,'x',0),(1,'old',1);`);
  const sql=src.match(/const orders=await all\("(SELECT o.id,o.status,e.state AS event_state[^"]+)"/)[1];
  assert.deepEqual(db.prepare(sql).all().map(r=>r.id),[6,5,8,4]);
  db.close();
});
for(const result of ['offline','false','success']){
  test('entrega e concorrência '+result,async()=>{
    let calls=0;const writes=[];
    const ctx={heroStatusUpdatesRunning:false,heroPedidosInit:async()=>{},heroRecoverRejectedPurchases:async()=>{},
      all:async q=>q.includes('AS event_state')?[{id:1,status:'finished',event_delivered:0,event_state:'done',pending_code:'x'}]:[],
      run:async(q,args)=>writes.push({q,args}),heroUpdateOrderCard:async()=>{calls++;
        if(result==='offline')throw Object.assign(new Error(),{code:'HERO_SESSION_OFFLINE'});
        return result==='success';}};
    vm.runInNewContext(part('const heroCardRetryAfter=', 'async function heroPollSms'),ctx);
    await Promise.all([ctx.heroStatusUpdates(),ctx.heroStatusUpdates()]);
    if(result==='offline')await ctx.heroStatusUpdates();
    assert.equal(calls,1);assert.equal(writes.length,result==='success'?2:0);
    if(writes.length)assert.match(writes[1].q,/code=\?/);
  });
}
test('sem diagnóstico bruto de entrada',()=>assert(!src.includes('WA ENTRADA BRUTA')));
