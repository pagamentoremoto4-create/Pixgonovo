'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {createNoticeHistory,renderNoticeHistory}=require('../admin-notice-history');
function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE destinatarios_avisos(id INTEGER,canal TEXT,ultimo_status TEXT,ultimo_envio TEXT);
  INSERT INTO destinatarios_avisos VALUES(7,'TELEGRAM','ERRO: PRIVATE','2026-12-16 01:00:00');
  CREATE TABLE community_outbox(id INTEGER,slot TEXT,event_key TEXT,state TEXT,updated_at TEXT,body TEXT,destination TEXT);
  INSERT INTO community_outbox VALUES(1,'tg_sales','pedido:PRIVATE','uncertain','2026-12-16 12:00:00','PRIVATE','PRIVATE');
  CREATE TABLE esim38_restock(id INTEGER,created_at TEXT);
  CREATE TABLE esim38_restock_outbox(id INTEGER,event_id INTEGER,kind TEXT,state TEXT);
  INSERT INTO esim38_restock VALUES(2,'2026-12-16 12:10:00');
  INSERT INTO esim38_restock_outbox VALUES(1,2,'customer','pending'),(2,2,'group','sent')`);
  const deps={all:q=>db.prepare(q).all(),run:(q,args=[])=>db.prepare(q).run(...args)};
  return {db,deps,h:createNoticeHistory(deps)};
}
test('one legacy snapshot, separate attempts and no payload',async t=>{
  const {h,db,deps}=fixture(t);
  await h.record(7,'TELEGRAM','PAGAMENTO','sent');
  await h.record(7,'TELEGRAM','PAGAMENTO','failed');
  const data=await createNoticeHistory(deps).read();
  assert.deepEqual(data.missing,[]);
  assert.equal(data.rows.length,6);
  assert.equal(data.rows.filter(r=>r.scope==='public').length,2);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM admin_notice_history').get().n,3);
  const html=renderNoticeHistory(data);
  assert.doesNotMatch(html,/PRIVATE/);
  for(const label of ['15/12/2026','22:00:00','Sem confirmação','Enviado','Falha','Pendente','Criação'])assert.ok(html.includes(label));
});
test('unknown fields stay anonymous and unavailable sources are explicit',async t=>{
  const {db,h}=fixture(t);
  db.exec("DROP TABLE community_outbox");
  await h.record(8,'PRIVATE','PRIVATE','PRIVATE');
  const data=await h.read();
  assert.deepEqual(data.missing,['Publicações']);
  assert.doesNotMatch(JSON.stringify(data),/PRIVATE/);
  assert.match(renderNoticeHistory(data),/Histórico parcial/);
});
test('a history write error does not trigger a resend or reject the caller',async()=>{
  const h=createNoticeHistory({run:async()=>{throw Error('unavailable')}});
  await assert.doesNotReject(h.record(1,'TELEGRAM','ESIM','sent'));
});
