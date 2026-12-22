'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const sqlite=require('sqlite3');

function fixture(t) {
  const db=new sqlite.Database(':memory:');
  t.after(()=>db.close());
  const call=method=>(sql,p=[])=>new Promise((resolve,reject)=>db[method](sql,p,function(error,row){
    if(error) reject(error); else resolve(row??this);
  }));
  const get=call('get'),run=call('run'),all=call('all');
  db.exec(`CREATE TABLE campanhas_anuncios(id INTEGER PRIMARY KEY,ativo,pausa_estoque DEFAULT 0,compra_tipo,compra_ref,produto_id,servico_id_compra,ultima_detalhes,atualizado_em);
    CREATE TABLE servicos_catalogo(id,api_provider);
    INSERT INTO servicos_catalogo VALUES(4,NULL),(5,'RENQIS');
    CREATE TABLE esim_planos(id,ativo,revisar_categoria);
    CREATE TABLE esim_estoque(plano_id,status);
    INSERT INTO esim_planos VALUES(1,1,0);
    INSERT INTO esim_estoque VALUES(1,'RESERVADO');
    INSERT INTO campanhas_anuncios(id,ativo,compra_tipo,compra_ref,produto_id) VALUES
      (1,1,'ESIM',1,NULL),(2,1,'LEGACY_ESIM',NULL,1),(3,0,'ESIM',1,NULL),
      (4,1,'SERVICO',4,NULL),(5,1,'SERVICO',5,NULL),(6,1,'PREMIUM',6,NULL);`);
  let stock={count:0,inStock:false};
  const item=()=>({slug:'test',stock});
  const api={readProduct:async()=>item(),readCatalog:async()=>[item()]};
  const service=require('../campaign-stock')({get,run,all,type:c=>c.compra_tipo,
    getConfig:async()=>'1',providers:{GGSOMA:api,RENQIS:api},
    product:async id=>({api_provider:id===5?'RENQIS':'GGSOMA',slug:'test',ativo:1,present:1})});
  return {service,run,api,set:s=>stock=s,c:id=>get('SELECT * FROM campanhas_anuncios WHERE id=?',[id]),
    active:async()=> (await all('SELECT id FROM campanhas_anuncios WHERE ativo=1 ORDER BY id')).map(r=>r.id)};
}

test('initial sweep, reservations, manual service, both providers, legacy and manual pauses',async t=>{
  const f=fixture(t);
  await f.service.sweep();
  assert.deepEqual(await f.active(),[4]);
  await f.run("UPDATE esim_estoque SET status='DISPONIVEL'");
  await f.run('UPDATE campanhas_anuncios SET pausa_estoque=0 WHERE id=2');
  f.set({count:2,inStock:true});
  await f.service.sweep();
  assert.deepEqual(await f.active(),[4]);
  await f.service.sweep();
  assert.deepEqual(await f.active(),[4]);
  await f.service.sweep();
  assert.deepEqual(await f.active(),[1,4,5,6]);
  assert.equal(await f.service.mirror('esim:1'),1);
  assert.equal(await f.service.mirror('servico:5'),2);
});
test('recheck during delivery and outbox, malformed data and API failure',async t=>{
  const f=fixture(t);
  f.set({count:1,inStock:true});
  const c=await f.c(6);
  await f.service.guard(c);
  assert.equal(await f.service.queued('ad:6:round'),true);
  f.set({count:0,inStock:true});
  await assert.rejects(f.service.guard(c),{stockBlocked:true});
  assert.equal(await f.service.queued('ad:6:round'),false);
  f.set({});
  await assert.rejects(f.service.guard(await f.c(5)),{stockBlocked:true});
  f.api.readProduct=async()=>{throw Error('timeout')};
  assert.equal(await f.service.mirror('servico:6'),null);
  await f.service.guard(await f.c(4));
  assert.equal((await f.c(4)).ativo,1);
});

test('API timeouts block delivery without a false pause and reset recovery',async t=>{
  const f=fixture(t);
  const read=f.api.readProduct;
  f.api.readProduct=async()=>{throw Error('timeout')};
  await assert.rejects(f.service.guard(await f.c(6)),{stockBlocked:true});
  assert.equal((await f.c(6)).ativo,1);
  await f.service.sweep();
  f.set({count:5,inStock:true});
  f.api.readProduct=read;
  await f.service.sweep();
  await f.service.sweep();
  f.api.readProduct=async()=>({stock:{count:0,inStock:false}});
  await f.service.sweep();
  f.api.readProduct=read;
  await f.service.sweep();
  await f.service.sweep();
  assert.equal((await f.c(6)).ativo,0);
  await f.service.sweep();
  assert.equal((await f.c(6)).ativo,1);
});
