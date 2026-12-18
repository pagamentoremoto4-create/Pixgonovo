const test=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
test('recupera apenas cartão órfão do mesmo usuário, sem reenviar',async()=>{
 const db=new DatabaseSync(':memory:');
 const cards=require('../consultavip-cards').create({
   run:(q,p=[])=>db.prepare(q).run(...p),
   all:(q,p=[])=>db.prepare(q).all(...p)
 });
 await cards.init();
 db.exec(`CREATE TABLE consultas_assinatura(id INTEGER PRIMARY KEY,cliente_jid,status);
 CREATE TABLE consultavip47_deliveries(id INTEGER PRIMARY KEY);
 INSERT INTO consultavip47_deliveries VALUES (3);`);
 for(let i=1;i<=6;i++){
  db.prepare("INSERT INTO consultas_assinatura VALUES (?,?,'AGUARDANDO_RESULTADO')").run(i,i===4?'tg:2':'tg:1');
  db.prepare("INSERT INTO consultavip47_cards(kind,request_id,uid,phase,updated_at) VALUES (?,?,'1','processing',datetime('now',?))").run(i===6?'d':'y',i,i===5?'-1 minute':'-1 hour');
 }
 await cards.refresh(2);
 await cards.refresh(2);
 assert.deepEqual(db.prepare("SELECT request_id FROM consultavip47_cards WHERE phase='uncertain'").all().map(x=>x.request_id),[1]);
 db.close();
});
test('falha de gravação retoma leitura e limita tentativas sem reenviar',async()=>{
 const src=require('node:fs').readFileSync(require.resolve('../index.js'),'utf8');
 const fn=src.slice(src.indexOf('async function consultaTratarTextoRespostaTelegram('),src.indexOf('  try{\n    if(link){',src.indexOf('async function consultaTratarTextoRespostaTelegram(')))+'}';
 let polls=0,failed=0;
 const ctx={consultaEmMemoria:{id:1,canal:'TELEGRAM'},consultaPollingTimer:null,consultaTimeoutTimer:null,
 consultaExtrairLinkTelegram:()=>'',consultaExtrairDadoTelegram:()=>'',consultaMensagemIntermediariaYan:()=>false,
 consultaRespostaSemResultado:()=>false,consultaVipTech:{init:async()=>{}},consultaLimparTextoYan:x=>x,
 run:async()=>{throw Error('busy')},consultaTelegramIniciarPolling:()=>polls++,consultaFalhar:()=>failed++,
 console:{error(){}},setTimeout:()=>1,clearTimeout(){}};
 const handler=require('node:vm').runInNewContext('('+fn+')',ctx);
 for(let i=0;i<3;i++)await handler('teste','1',{forcarTexto:true});
 assert.equal(polls,2);assert.equal(failed,1);
});
