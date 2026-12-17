'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const att=require('../att-hot-offer');
const name='At&t Usa ATT - IPhone & Genric ( All Model Support ) Clean Service (No Refund For Denial) ⚡️Hot Offer⚡️';
function fixture(){
  const db=new DatabaseSync(':memory:');
  const run=(sql,p=[])=>db.prepare(sql).run(...p);
  const get=(sql,p=[])=>db.prepare(sql).get(...p);
  const all=sql=>db.prepare(sql).all();
  const addColumnIfMissing=(t,c,type)=>{
    if(!all('PRAGMA table_info('+t+')').some(r=>r.name===c))run('ALTER TABLE '+t+' ADD COLUMN '+c+' '+type);
  };
  db.exec(`CREATE TABLE servicos_catalogo(id INTEGER PRIMARY KEY,api_provider,api_service_id,nome,ativo,preco_padrao,api_manual_price,api_price_mode);
    CREATE TABLE revendas(id INTEGER PRIMARY KEY,saldo,atualizado_em);
    INSERT INTO revendas VALUES(1,200,NULL);
    CREATE TABLE pedidos(id INTEGER PRIMARY KEY,tipo,servico_id,revenda_id,valor,cobrado,estornado DEFAULT 0,status,motivo_cancelamento,atualizado_em);`);
  run("INSERT INTO servicos_catalogo VALUES(1,'DHRU','hot',?,1,1,1,'AUTO'),(2,'DHRU','cheap',?,0,0,0,'AUTO')",[name,name.replace('Hot Offer','Cheapest Script')]);
  const order=(id,service,paid)=>run("INSERT INTO pedidos(id,tipo,servico_id,revenda_id,valor,cobrado,status) VALUES(?,'REVENDA',?,1,100,?,'PENDENTE')",[id,service,paid]);
  return {run,get,all,addColumnIfMissing,order};
}
test('Migration binds only Hot Offer and leaves earlier orders untouched',async()=>{
  const f=fixture();
  f.order(1,1,1);
  await att.install(f);
  await att.install(f);
  f.order(2,2,1);
  assert.deepEqual(f.all('SELECT preco_padrao FROM servicos_catalogo ORDER BY id').map(x=>x.preco_padrao),[100,0]);
  assert.equal(f.get('SELECT count(att_preco_original) n FROM pedidos').n,0);
  assert.equal(att.matches(f.get('SELECT * FROM servicos_catalogo WHERE id=1')),true);
});
for(const paid of [0,1])for(const fee of [0,1])test('paid='+paid+' fee='+fee+' settles once',async()=>{
  const f=fixture();
  await att.install(f);
  f.order(1,1,paid);
  if(paid)f.run('UPDATE revendas SET saldo=saldo-100');
  for(const expected of [1,0])assert.equal((await att.settle(f.run,1,fee,'test')).changes,expected);
  assert.equal(f.get('SELECT saldo FROM revendas').saldo,200-fee);
  assert.equal(f.get('SELECT valor FROM pedidos').valor,fee);
});
test('No fees for technical errors or pending statuses',()=>{
  assert.equal(att.outcome('rejected','timeout','CANCELADO'),'refund');
  assert.equal(att.outcome('processing','denied','EM PROCESSO'),null);
  assert.equal(att.outcome('failed','','CANCELADO'),'refund');
  assert.equal(att.outcome('rejected','','CANCELADO'),'fee');
  assert.equal(att.outcome('completed','Unlock denied','FINALIZADO'),'fee');
  assert.equal(att.outcome('success','Unlocked','FINALIZADO'),'success');
  assert.equal(att.outcome('completed','Product: **'+name+'**\n\nResult:\n\nUnlocked\n\n*Date: 2026-12-17 14:02 UTC • iPhone Unlocking Store*','FINALIZADO'),'success');
  assert.equal(att.outcome('completed','Not Unlocked','FINALIZADO'),'fee');
  assert.equal(att.outcome('completed','Unlocked?','FINALIZADO'),'review');
  assert.equal(att.outcome('rejected','Unlocked','CANCELADO'),'review');
  assert.equal(att.outcome('completed','Still locked','FINALIZADO'),'review');
});
const source=require('node:fs').readFileSync(require.resolve('../index.js'),'utf8');
function extract(name){
  const start=source.search(new RegExp('(?:async )?function '+name+'\\('));
  assert.ok(start>=0);
  return source.slice(start,source.indexOf('\n}',start)+2);
}
for(const paid of [0,1])for(const [status,replay,cost] of [
  ['completed','Past due',1],['completed','Lost or stolen',1],
  ['completed',"Looks like the IMEI doesn't match an AT&T device",1],
  ['rejected','resubmit please',0],
  ['success','Unpaid payments',1],['rejected','Unpaid payments',1],
  ['completed','Product: **'+name+'**\n\nQuantity: **1**\n\nResult:\n\nUnpaid payments\n\n*Date: 2026-12-16 14:20 UTC • iPhone Unlocking Store*',1],
  ['completed','Product: **'+name+'**\n\nQuantity: **1**\n\nResult:\n\nUnlocked\n\n*Date: 2026-12-17 14:02 UTC • iPhone Unlocking Store*',100],
  ['success','Unlocked',100],['completed','Not Unlocked',1],['completed','Unknown',null],['completed','Denied',1],['rejected','Order rejected',1],['failed','Timeout',0]
])test('callback '+status+' '+replay.slice(0,12)+' cost='+cost+' prepaid='+paid,async()=>{
  const f=fixture();
  await att.install(f);
  f.run('CREATE TABLE dhru_orders(pedido_id,order_uuid,status,feedback_json,resultado,atualizado_em)');
  f.run('INSERT INTO dhru_orders(pedido_id) VALUES(1)');
  f.run('ALTER TABLE pedidos ADD COLUMN finalizado_em');
  f.run('ALTER TABLE pedidos ADD COLUMN entrada_label');
  f.order(1,1,paid);
  if(paid)f.run('UPDATE revendas SET saldo=saldo-100');
  const noop=()=>'',messages=[];
  const feedback=require('node:vm').runInNewContext(
    ['processarFeedbackDhruInterno','dhruExtrairStatus','dhruStatusNormalizado','dhruExtrairRetorno','dhruDecodeReplay','finalizarPedido'].map(extract).join('\n')+'\nprocessarFeedbackDhruInterno',
    {...f,attHot:att,consultaVipTech:{feedback:noop},timUnlockPedidoIdFromReference:noop,Buffer,
     centralUnlockerFormatarResult:String,centralUnlockerMotivoPt:String,dhruEntradaPedidoPt:noop,nomeServicoWhatsApp:noop,
     centralUnlockerMensagem:noop,brl:String,notificarPainel:noop,normalizarNomeServico:noop,enviarAvisoDestinatarios:noop,
     enviarParaCanaisCliente:(_,text)=>messages.push(text)});
  for(let i=0;i<2;i++)await feedback({reference_id:'1',status,replay});
  if(cost===null){
    assert.equal(f.get('SELECT status FROM pedidos').status,'PENDENTE');
    assert.equal(messages.length,0);
    assert.equal(f.get('SELECT saldo FROM revendas').saldo,200-paid*100);
    return;
  }
  assert.equal(f.get('SELECT saldo FROM revendas').saldo,200-cost);
  assert.equal(messages.length,1);
});
test('Hot Offer shows terms before purchase and confirmation before charging',async()=>{
  const f=fixture();
  await att.install(f);
  const item=f.get('SELECT * FROM servicos_catalogo WHERE id=1');
  item.prazo='Automático via Dhru';
  const sent=[],sessions=[];
  const brl=n=>'R$ '+Number(n).toFixed(2).replace('.',',');
  const ctx={attHot:att,brl,carregarSessaoPedido:async()=>null,precoDaRevenda:async()=>100,
    salvarSessaoPedido:async(_,s)=>sessions.push(s),nomeServicoWhatsApp:()=>name,
    caminhoFotoDhruServico:()=>null,enviarImagem:async(_,path,caption,opts)=>{
      assert.equal(path,att.photo);
      assert.equal(require('node:fs').readFileSync(path).subarray(1,4).toString(),'PNG');
      assert.equal(opts.keepCaption,true);
      sent.push(caption);return true;
    },enviarTexto:async(_,s)=>sent.push(s),
    iconeEntradaServico:()=>'',labelEntradaServico:()=>'IMEI'};
  const vm=require('node:vm');
  await vm.runInNewContext('('+extract('iniciarServicoWhatsApp')+')',ctx)('wa',{},item);
  assert.equal(sent.length,1);
  assert.doesNotMatch(sent[0],/Dhru|API|Pré-pago|Pós-pago|Prazo/i);
  assert.ok(sent[0].length<1024);
  assert.match(sent[0],/quitado[\s\S]*IMEI vinculado[\s\S]*fraude[\s\S]*100,00[\s\S]*1,00[\s\S]*99,00[\s\S]*COMPRAR AGORA/);
  await vm.runInNewContext('('+extract('prepararConfirmacaoServicoWhatsApp')+')',ctx)('wa',{},item,sessions[0],['IMEI']);
  assert.match(sent[1],/100,00[\s\S]*1,00[\s\S]*CONFIRMAR PEDIDO/);
  assert.equal(sessions[1].attCotacao,100);
  assert.match(att.receipt({id:1,cobrado:1,valor:100},'','Unpaid payments',1,brl),/Pagamentos pendentes[\s\S]*99,00[\s\S]*1,00/);
  assert.doesNotMatch(att.receipt({id:1,cobrado:0,valor:100},'','Unpaid payments',1,brl),/Estorno/);
  assert.match(att.receipt({id:1,cobrado:0,valor:100},'','Unlocked',null,brl),/DESBLOQUEADO[\s\S]*100,00/);
});
