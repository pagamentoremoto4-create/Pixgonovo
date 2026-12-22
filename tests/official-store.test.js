'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {create}=require('../official-store');
const {subject,title}=require('../official-welcome');
const channel=require('../official-channel').id;
async function setup(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const get=async(s,p=[])=>db.prepare(s).get(...p),all=async(s,p=[])=>db.prepare(s).all(...p),run=async(s,p=[])=>db.prepare(s).run(...p);
 db.exec(`CREATE TABLE campanhas_anuncios(id INTEGER PRIMARY KEY,nome,mensagem,grupos_json,destino_grupos_whatsapp,modo_envio,ativo);
 CREATE TABLE esim_planos(id,nome_plano,preco_revenda,ativo,revisar_categoria);
 CREATE TABLE esim_estoque(plano_id,ddd,status);
 CREATE TABLE esim38_units(order_id,checkout_key);
 CREATE TABLE pedidos(id,valor,finalizado_em,renqis_checkout_token,ggsoma_checkout_token,revenda_id,status,estornado,servico_id);
 INSERT INTO esim_planos VALUES(1,'Vivo 70 GB',75,1,0);
 INSERT INTO esim_estoque VALUES(1,'11','DISPONIVEL');
 INSERT INTO campanhas_anuncios VALUES(38,'eSIM VIVO 70 GB','VIVO 60 GB','[]',1,'RECORRENTE',1);`);
 const jid='123@g.us',sent=[],routes={};let clock=Date.now(),n=5;
 await run("INSERT INTO campanhas_anuncios VALUES(50,?,'Olá',?,1,'RASCUNHO',0)",[title,JSON.stringify([jid])]);
 const sock={groupMetadata:async id=>({id,subject,participants:[{}]}),sendMessage:async(id,b)=>{assert.equal(id,jid);sent.push(b);return {key:{}}}};
 const deps={get,all,run,now:()=>clock,session:async()=>({socket:sock}),bot:()=>({sendMessage:async(id,text,opts)=>{assert.equal(id,channel);sent.push({text,opts});return {message_id:1}}}),
  getConfig:async k=>k==='renqis_fx'?JSON.stringify({rate:5,at:clock}):k==='go_vivo70_v1'?'':'1',setConfig:async()=>{},
  products:async()=>[{id:7,api_provider:'RENQIS',json:'{"yourPrice":2}',preco_padrao:50}],stock:()=>n,name:()=>'Premium',image:()=>null,
  html:String,page:(_,x)=>x,links:async()=>({whatsapp:'https://wa.me/5511',telegram:'https://t.me/Bot'}),payload:()=> 'esim_1',allowed:async()=>true};
 const s=create(deps);await s.init();s.mount({get:(u,fn)=>routes.page=fn,post:(u,fn)=>routes.save=fn});
 const page=async()=>{let html;await routes.page({query:{}},{send:x=>html=x});return html};
 const csrf=(await page()).match(/name="csrf" value="(.*?)"/)[1];
 const flash=(f={})=>s.change({csrf,action:'post',mode:'flash',sku:'premium_7',price:'36,00',duration:'10',qty:'1',wa:'on',tg:'on',...f});
 return {s,csrf,flash,page,run,get,sent,jid,stock:x=>n=x,advance:m=>clock+=m*60000};
}
test('Vivo 70 GB e edição sem mudar os destinos',async t=>{
 const {s,csrf,page,get}=await setup(t);await s.alignVivo();
 assert.equal((await get('SELECT mensagem FROM campanhas_anuncios WHERE id=38')).mensagem,'VIVO 70 GB');
 await s.change({csrf,action:'welcome',text:'Bem-vindos!'});assert.match(await page(),/Bem-vindos!/);
 await assert.rejects(s.change({action:'settings'}));
});
test('piso, concorrência, atribuição e expiração',async t=>{
 const {s,flash,sent,advance,run}=await setup(t);
 await assert.rejects(flash({price:35.99}),/margem/);
 const id=await flash();await s.tick();assert.equal(sent.length,2);assert.ok(sent[0].text.includes(id));assert.ok(sent[1].opts.reply_markup.inline_keyboard[0][0].url.includes(id));
 for(const i of [1,2]){await s.visit(id,i);assert.equal(await s.quote(i,'premium_7','t'+i,50),36)}
 const results=await Promise.allSettled([1,2].map(i=>s.claim('t'+i,i,'premium_7',50)));
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 const i=results.findIndex(x=>x.status==='fulfilled')+1;
 await run("INSERT INTO pedidos VALUES(1,36,CURRENT_TIMESTAMP,?,NULL,?,'FINALIZADO',0,7)",['t'+i,i]);
 assert.equal((await s.stats()).margin,26);
 advance(11);assert.equal(await s.quote(i,'premium_7','new',50),50);await assert.rejects(s.visit(id,3));
});
test('primeira leitura silenciosa, reposição e limite de repetição',async t=>{
 const {s,sent,stock,advance}=await setup(t);await s.tick();assert.equal(sent.length,0);
 stock(0);await s.tick();stock(2);await s.tick();assert.equal(sent.length,1);
 advance(120);stock(25);await s.tick();assert.equal(sent.length,1);
});
test('espelha uma vez, sem repetir grupos já selecionados',async t=>{
 const {s,run,jid,sent}=await setup(t);
 const row={slot:'tg_public',event_key:'ad:38:round',destination:channel,body:'{"text":"VIVO 70 GB"}'};
 await s.mirror(row);await s.mirror(row);await s.tick();assert.equal(sent.length,1);
 await run('UPDATE campanhas_anuncios SET grupos_json=? WHERE id=38',[JSON.stringify([jid])]);
 await s.mirror({...row,event_key:'ad:38:next'});await s.tick();assert.equal(sent.length,1);
});
test('eSIM, encerramento manual e acesso privado por produto',async t=>{
 const {s,flash,csrf}=await setup(t);const id=await flash({sku:'esim_1',price:50});await s.tick();await s.visit(id,8);
 assert.equal(await s.quote(8,'esim_1','bulk38:x',75),50);assert.equal(await s.quote(9,'esim_1','other',75),75);
 await s.change({csrf,action:'stop',id});await assert.rejects(s.claim('bulk38:x',8,'esim_1',75));
});
