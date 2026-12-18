'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {create}=require('../consulta-dhru-wa');
function fixture(group=false){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE consulta_dhru_execucoes(id INTEGER,cliente_jid,grupo_whatsapp,entrada,nome_exibicao,status,order_uuid,resultado,erro,atualizado_em,finalizado_em,mensagem_jid,mensagem_key,mensagem_enviada_em,aviso_processo,resultado_entregue DEFAULT 0);
 INSERT INTO consulta_dhru_execucoes(id,cliente_jid,entrada,nome_exibicao,status) VALUES(1,'12345678901@s.whatsapp.net','{"IMEI/Serial Number":"DEMO"}','ICLOUD','ENVIANDO')`);
 if(group)db.exec("UPDATE consulta_dhru_execucoes SET grupo_whatsapp='123@g.us'");
 const sent=[],load=()=>db.prepare('SELECT * FROM consulta_dhru_execucoes').get();
 const socket={user:{id:'11111111111@s.whatsapp.net'},
 async sendMessage(jid,msg){sent.push(msg);return {key:{remoteJid:jid,id:String(sent.length),fromMe:true}}},
 async relayMessage(jid,msg){sent.push({jid,msg})}};
 const deps={load,run:(s,a)=>db.prepare(s).run(...a),format:x=>x,reason:x=>x,finish:()=>{},
 sdk:()=>import('@whiskeysockets/baileys'),connect:r=>({socket,jid:r.grupo_whatsapp||r.cliente_jid})};
 const {update}=create(deps);
 return {deps,sent,load,socket,step:(status,result)=>update(1,{status,result,uuid:'test'})};
}
for(const group of [false,true])test('Cartão, edição e cópia '+(group?'grupo':'privado'),async()=>{
 const {step,sent,load}=fixture(group);
 await step('pending');await step('processing');await step('processing');
 assert.match(sent[0].text,/PENDENTE/);assert.doesNotMatch(sent[0].text,/\{/);
 assert.equal(sent[1].edit.id,'1');assert.match(sent[1].text,/EM PROCESSO/);
 const result='Modelo: DEMO\nFMI: ON';
 await Promise.all([step('success',result),step('completed',result),step('processing')]);
 assert.equal(sent.length,4);
 const card=sent[2].msg.viewOnceMessage.message.interactiveMessage;
 assert.match(card.body.text,/FINALIZADO/);
 const btn=card.nativeFlowMessage.buttons[0];
 assert.equal(btn.name,'cta_copy');assert.equal(JSON.parse(btn.buttonParamsJson).copy_code,result);
 assert.equal(sent[3].delete.id,'1');assert.equal(load().resultado_entregue,1);
});
test('Rejeição edita o aviso',async()=>{
 const {step,sent}=fixture();await step('pending');await step('failed','Inválido');
 assert.match(sent[1].text,/REJEITADO[\s\S]+Inválido/);assert.ok(sent[1].edit);
});
test('Falha no cartão e no texto recuperada após reinício',async()=>{
 const {step,deps,load,socket,sent}=fixture();await step('pending');
 socket.relayMessage=async()=>{throw Error()};const send=socket.sendMessage;socket.sendMessage=async()=>{throw Error()};
 await assert.rejects(step('done','OK'));assert.equal(load().resultado_entregue,0);assert.equal(sent.length,1);
 socket.sendMessage=send;await create(deps).update(1,{});
 assert.match(sent[1].text,/FINALIZADO/);assert.equal(load().resultado_entregue,1);
});
test('Conclusão imediata extensa sem cortes',async()=>{
 const {step,sent}=fixture();const text='x'.repeat(6000);
 await step('done',text);await step('pending');assert.equal(sent.length,1);
 assert.equal(sent[0].document.toString(),text);
});
