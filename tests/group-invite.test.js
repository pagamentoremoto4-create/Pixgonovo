const test=require('node:test'),assert=require('node:assert/strict'),{DatabaseSync}=require('node:sqlite');
const {create,outside,cards}=require('../group-invite');
const phone='5511991234567',jid='wa:'+phone;
const socket={groupMetadata:async()=>({id:'g',subject:require('../official-welcome').subject,participants:[{id:'123@s.whatsapp.net'}]}),onWhatsApp:async()=>[{exists:true,jid:phone+'@s.whatsapp.net'}]};
async function setup(){
 const db=new DatabaseSync(':memory:'),sent=[];
 db.exec("CREATE TABLE pedidos(id INTEGER PRIMARY KEY,status,cliente_jid,revenda_id,estornado);CREATE TABLE revendas(id,status,telegram_id,jid,whatsapp);CREATE TABLE mirror_clients(user_id,revenda_id);INSERT INTO revendas VALUES(1,'ATIVA','42','wa:"+phone+"','"+phone+"'),(2,'ATIVA','4503599627370500',NULL,NULL);INSERT INTO mirror_clients VALUES('42',1),('4',2);INSERT INTO pedidos VALUES(1,'FINALIZADO','"+jid+"',1,0)");
 const bot={getChat:async()=>({id:-100,type:'channel'}),sendPhoto:async(id,file,opt)=>{sent.push(id);return {}}};
 const d={sent,db,getConfig:async()=> 'cached',wait:async()=>{},bot:()=>bot,conf:async()=>({tg_sales:'@test'}),second:{legacyDb:'absent',config:async()=>({enabled:true}),getClient:async()=>bot},target:async()=>({jid:'g'}),session:async()=>({conectado:true,socket}),text:async id=>sent.push(id)};
 for(const m of ['get','run','all'])d[m]=async(q,p=[])=>db.prepare(q)[m](...p);
 const a=create(d);await a.init();return {...a,...d};
}
test('cinco pares com link, público deduplicado e privado único',async()=>{
 const a=await setup();
 assert.equal(cards.length,5);
 for(const c of cards){assert.ok(require('fs').existsSync(c.image));assert.match(c.caption,/chat.whatsapp.com/)}
 const out=await a.destinations(true);assert.deepEqual([...out],[['-100',1],['42',1],['4',2]]);
 await a.queue(0,out);await a.tick();await a.queue(0,out);await a.tick();
 assert.deepEqual(a.sent,['-100','42','4']);
 assert.deepEqual([...(await a.destinations(false)).keys()],['-100']);
});
test('pula membros, números alternativos e listas incompletas',async()=>{
 assert.ok(await outside(socket,'g',phone));
 for(const id of ['551191234567@s.whatsapp.net',phone+'@s.whatsapp.net','123@lid']){
 const s={groupMetadata:async()=>({...await socket.groupMetadata(),participants:[{id}]})};
 assert.equal(await outside(s,'g',phone),false);
 }
});
test('apenas compras novas finalizadas, uma vez por número',async()=>{
 const a=await setup();
 for(const id of [2,3]){
 await a.run("INSERT INTO pedidos VALUES(?,'PENDENTE',?,1,0)",[id,jid]);
 await a.run("UPDATE pedidos SET status='FINALIZADO' WHERE id=?",[id]);
 }
 await a.run('UPDATE gi_sales SET at=unixepoch()-60');
 assert.equal((await a.all('SELECT * FROM gi_sales')).length,2);
 await a.sales();await a.sales();assert.deepEqual(a.sent,[jid]);
});
