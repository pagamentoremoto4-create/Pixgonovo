'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {create}=require('../consulta-dhru-wa');
function fixture(group=false,command='/check'){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE consulta_dhru_execucoes(id INTEGER,cliente_jid,grupo_whatsapp,entrada,nome_exibicao,status,order_uuid,resultado,erro,atualizado_em,finalizado_em,mensagem_jid,mensagem_key,mensagem_enviada_em,aviso_processo,resultado_entregue DEFAULT 0);
 INSERT INTO consulta_dhru_execucoes(id,cliente_jid,entrada,nome_exibicao,status) VALUES(1,'12345678901@s.whatsapp.net','{"IMEI/Serial Number":"DEMO"}','ICLOUD','ENVIANDO')`);
 if(group)db.exec("UPDATE consulta_dhru_execucoes SET grupo_whatsapp='123@g.us'");
 db.exec("ALTER TABLE consulta_dhru_execucoes ADD COLUMN comando TEXT");
 db.prepare("UPDATE consulta_dhru_execucoes SET comando=?,nome_exibicao=?").run(command,command.slice(1).toUpperCase());
 const sent=[],load=()=>db.prepare('SELECT * FROM consulta_dhru_execucoes').get();
 const socket={ev:new (require('node:events').EventEmitter)(),
 async waUploadToServer(){return {mediaUrl:'https://example.invalid/header',directPath:'/header'}},user:{id:'11111111111@s.whatsapp.net'},
 async sendMessage(jid,msg){sent.push(msg);return {key:{remoteJid:jid,id:String(sent.length),fromMe:true}}},
 async relayMessage(jid,msg){sent.push({jid,msg})}};
 const deps={receiptTimeout:100,load,run:(s,a)=>db.prepare(s).run(...a),format:x=>x,reason:x=>x,finish:()=>{},
 sdk:()=>import('@whiskeysockets/baileys'),connect:r=>({socket,jid:r.grupo_whatsapp||r.cliente_jid})};
 const {update}=create(deps);
 return {deps,sent,load,socket,step:(status,result)=>update(1,{status,result,uuid:'test'})};
}
test('Eventos simultâneos entregam somente um cartão final',async()=>{
 const {step,sent,cards,load}=experiment(false,'/check');
 await step('pending');
 await Promise.all([step('success','OK'),step('completed','OK'),step('processing')]);
 assert.equal(cards.length,1);assert.equal(sent.length,2);
 assert.ok(sent.every(m=>!m.delete));assert.equal(load().resultado_entregue,1);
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
test('WhatsApp aceita o botão mas não o exibe: texto permanece na mensagem original',async()=>{
 const {sent,socket,step,load}=fixture();
 socket.relayMessage=async()=>{};
 await step('pending');await step('processing');await step('done','Modelo: DEMO');
 assert.equal(sent.length,3);assert.equal(sent[2].edit.id,'1');
 assert.match(sent[2].text,/FINALIZADO[\s\S]+Modelo: DEMO/);
 assert.ok(sent.every(m=>!m.delete));assert.equal(load().resultado_entregue,1);
});
test('Edição e botão recusados: texto avulso completo sem exclusão',async()=>{
 const {sent,socket,step}=fixture();const send=socket.sendMessage;
 socket.sendMessage=async(j,m)=>{if(m.edit)throw Error();return send(j,m)};
 socket.relayMessage=async()=>{throw Error()};
 await step('pending');await step('completed','FMI: ON');
 assert.match(sent[1].text,/FINALIZADO[\s\S]+FMI: ON/);assert.ok(sent.every(m=>!m.delete));
});
test('Botão acompanha só a confirmação da própria mensagem',async()=>{
 const {socket,step,sent}=fixture();
 socket.relayMessage=async(_,msg,opt)=>{
   const ack=(id,status)=>socket.ev.emit('messages.update',[{key:{id},update:{status}}]);
   ack('outro',3);ack(opt.messageId,2);
   setImmediate(()=>ack(opt.messageId,3));
 };
 await step('done','FMI: ON');
 assert.equal(sent.length,0);
 assert.equal(socket.ev.listenerCount('messages.update'),0);
});
test('Falha no upload do cabeçalho preserva o resultado',async()=>{
 const {socket,step,sent,load}=fixture();
 socket.waUploadToServer=async()=>{throw Error('offline')};
 await step('pending');await step('done','Modelo: DEMO');
 assert.equal(sent.length,2);assert.match(sent[1].text,/Modelo: DEMO/);
 assert.equal(load().resultado_entregue,1);assert.equal(socket.ev.listenerCount('messages.update'),0);
});
function experiment(group=false,command='/icloud'){
 const f=fixture(group,command),cards=[];
 f.socket.relayMessage=async(jid,msg,opts)=>{
   cards.push({jid,msg,opts});
   f.socket.ev.emit('messages.update',[{key:{id:opts.messageId,remoteJid:jid},update:{status:3}}]);
 };
 return {...f,cards};
}
for(const command of ['/check','/xiaomi','/converter','/blacklist','/icloud','/simlock','/tmobile','/tcheck','/teste','/icloud1'])
for(const group of [true,false])test(command+' edita só o aviso e entrega um cartão final, inclusive após reinício '+group,async()=>{
 const {cards,sent,step,deps,load,socket}=experiment(group,command);
 await step('pending');await step('processing');await step('processing');
 assert.equal(cards.length,0);
 assert.match(sent[0].text,/PENDENTE/);assert.match(sent[1].text,/EM PROCESSO/);
 assert.equal(sent[1].edit.id,'1');
 await create(deps).update(1,{status:'done',result:'Modelo: DEMO\nFMI: ON'});
 await step('done','repetido');
 assert.equal(cards.length,1);assert.equal(sent.length,3);
 const sdk=await deps.sdk(),c=cards[0];
 const decoded=sdk.proto.Message.decode(sdk.proto.Message.encode(c.msg).finish());
 assert.ok(!decoded.protocolMessage&&!c.opts.additionalAttributes?.edit);
 const card=decoded.viewOnceMessage.message.interactiveMessage;
 assert.ok(card.header.imageMessage);
 assert.ok(card.body.text.includes('Serviço: '+command.slice(1).toUpperCase()));
 assert.equal(card.nativeFlowMessage.buttons[0].name,'cta_copy');
 assert.match(card.body.text,/PEDIDO #1[\s\S]*FINALIZADO[\s\S]*Modelo: DEMO\nFMI: ON/);
 const button=JSON.parse(card.nativeFlowMessage.buttons[0].buttonParamsJson);
 assert.equal(button.copy_code,'Modelo: DEMO | FMI: ON');
 assert.equal(sent[2].edit.id,'1');assert.equal(sent[2].text,'✅ Pedido #1 concluído. 👇');
 assert.ok(sent.every(m=>!m.delete));
 assert.equal(load().resultado_entregue,1);assert.equal(socket.ev.listenerCount('messages.update'),0);
});
test('/icloud sem confirmação final envia texto e não apaga o aviso',async()=>{
 const {socket,sent,step,load}=experiment();
 await step('pending');
 socket.relayMessage=async(jid,msg,opts)=>socket.ev.emit('messages.update',[{key:{id:opts.messageId},update:{status:2}}]);
 await step('done','FMI: ON');
 assert.equal(sent.length,2);assert.match(sent[1].text,/FINALIZADO[\s\S]*FMI: ON/);
 assert.equal(sent[1].edit.id,'1');assert.ok(sent.every(m=>!m.delete));assert.equal(load().resultado_entregue,1);
 assert.equal(socket.ev.listenerCount('messages.update'),0);
});
test('/icloud rejeitado continua em texto',async()=>{
 const {socket,sent,step}=experiment();
 socket.relayMessage=async()=>{throw Error('offline')};
 await step('pending');await step('processing');await step('failed','Inválido');
 assert.equal(sent.length,3);assert.equal(sent[2].edit.id,'1');assert.match(sent[2].text,/REJEITADO/);
 assert.ok(sent.every(m=>!m.delete));
});
test('/icloud sem confirmação não reduz o aviso antes da entrega',async()=>{
 const {socket,sent,step,load}=experiment();
 await step('pending');
 const send=socket.sendMessage;
 socket.relayMessage=async()=>{assert.equal(sent.length,1);throw Error('falha')};
 socket.sendMessage=async(jid,m)=>{if(m.edit)throw Error('edição recusada');return send(jid,m)};
 await step('done','FMI: ON');
 assert.equal(sent.length,2);assert.match(sent[1].text,/FINALIZADO[\s\S]*FMI: ON/);
 assert.ok(!sent[1].edit);assert.equal(load().resultado_entregue,1);
});
test('/icloud imediato entrega somente o cartão',async()=>{
 const {cards,sent,step}=experiment();await step('done','OK');
 assert.equal(cards.length,1);assert.equal(sent.length,0);
});
