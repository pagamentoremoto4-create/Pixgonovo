'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const sqlite=require('sqlite3');
const {createRecovery}=require('../pix-recovery');
async function fixture(t) {
  const db=new sqlite.Database(':memory:');
  t.after(()=>db.close());
  const query=method=>(sql,params=[])=>new Promise((resolve,reject)=>db[method](sql,params,function(err,row){
    if(err)reject(err);else resolve(method==='run'?this:row);
  }));
  const calls=[];
  const d={run:query('run'),get:query('get'),all:query('all'),online:async()=>true,busy:()=>false,
    kick:()=>false,send:async()=>{},verify:async id=>calls.push(id),alert:async()=>calls.push('alert'),
    deliver:async p=>{calls.push('QR');await d.run("UPDATE pix_pedidos SET status='delivered' WHERE payment_id=?",[p.payment_id]);}};
  await d.run(`CREATE TABLE pix_pedidos(payment_id TEXT PRIMARY KEY,criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
    status TEXT DEFAULT 'pending',gateway TEXT DEFAULT 'mercadopago',cliente_jid TEXT DEFAULT 'wa:123',
    revenda_jid TEXT,contexto_json TEXT,tipo_pagamento TEXT DEFAULT 'SERVICO')`);
  const worker=createRecovery(d);
  await worker.init();
  await d.run('INSERT INTO pix_pedidos(payment_id,contexto_json) VALUES(?,?)',['p1',JSON.stringify({tipoCompra:'ESIM',bulk38:true,esim38Key:'k'})]);
  async function approve(){
    await d.run("UPDATE pix_pedidos SET status='completed' WHERE status='pending'");
    await d.run('UPDATE pix_dispatch SET approved_at=approved_at-130');
  }
  return {d,worker,calls,approve};
}
test('restart restores pending polls, never touches a terminal payment',async t=>{
  const {d,worker,calls}=await fixture(t);
  await d.run("INSERT INTO pix_pedidos(payment_id,status) VALUES('old','delivered')");
  await worker.tick();
  assert.deepEqual(calls,['p1']);
});
test('disconnect, restart and concurrent workers dispatch once using the same checkout',async t=>{
  const {d,worker,calls,approve}=await fixture(t);
  await approve();
  d.online=async()=>false;
  await worker.tick();
  await worker.tick();
  assert.deepEqual(calls,['alert']);
  d.online=async()=>true;
  await Promise.all([worker.tick(),createRecovery(d).tick()]);
  await worker.tick();
  assert.deepEqual(calls,['alert','QR']);
});
test('interrupted credit is flagged once and never credited twice',async t=>{
  const {d,worker,calls,approve}=await fixture(t);
  await d.run("UPDATE pix_pedidos SET tipo_pagamento='SALDO'");
  await approve();
  await worker.tick();await worker.tick();
  assert.deepEqual(calls,['alert']);
});
test('manual check requires matching customer and is rate limited',async t=>{
  const {worker,calls}=await fixture(t);
  await worker.check('wa:456','p1');
  await worker.check('wa:123','p1');
  await worker.check('wa:123','p1');
  assert.deepEqual(calls,['p1']);
});
test('no replay of manual delivery or uncertain send',async t=>{
  const {d,worker,calls,approve}=await fixture(t);
  await approve();
  await d.run("UPDATE pix_pedidos SET status='manual_pending'");
  await worker.tick();
  assert.deepEqual(calls,['alert']);
});
test('Mercado Pago poll and webhook race: reject wrong amount then allocate once',async t=>{
  const {d,worker}=await fixture(t);
  const src=require('node:fs').readFileSync(require.resolve('../index.js'),'utf8');
  const code=src.slice(src.indexOf('const pagamentosEmVerificacao ='),src.indexOf('async function finalizarPedido('));
  const tasks=[], deliveries=[];
  let amount=12;
  const env={...d,console,require:()=>({createRecovery:()=>worker}),enviarTexto:async()=>{},
    parseHeroPixContext:()=>null,whatsappMenu:{},checkoutDiagnostic:e=>{throw e;},
    consultarStatus:async()=>({success:true,data:{status:'completed',payment_id:'p1',amount}}),
    entregarEsimPagoDireto:async(...params)=>{deliveries.push(params);return true;},
    setTimeout:cb=>tasks.push(cb),setInterval:cb=>tasks.push(cb),clearInterval:()=>{}};
  require('node:vm').runInNewContext(code,env);
  const args=['p1',123,'wa:123',25,'SERVICO',JSON.stringify({tipoCompra:'ESIM',bulk38:true,esim38Key:'k'}),'mercadopago'];
  await env.verificarPagamento(...args);
  await tasks[1]();
  assert.equal(deliveries.length,0);
  amount=25;
  await Promise.all([tasks[0](),tasks[0](),env.verificarPagamento(...args)]);
  await env.verificarPagamento(...args);
  await tasks.at(-1)();
  assert.equal(deliveries.length,1);
  assert.equal((await d.get('SELECT status FROM pix_pedidos')).status,'delivered');
});
