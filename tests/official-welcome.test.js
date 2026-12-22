'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create,subject}=require('../official-welcome');
function fixture(){
 const id='123@g.us', a={id:'42@lid',phoneNumber:'55@s.whatsapp.net',username:'Ana'}, b={id:'43@lid'};
 const meta={id,subject,participants:[a,b,{id:'77@lid',phoneNumber:'99@s.whatsapp.net'}]};
 const sent=[], socket={user:{id:'99:1@s.whatsapp.net'},groupMetadata:async()=>meta,sendMessage:async(...args)=>sent.push(args)};
 const rows=[{grupos_json:JSON.stringify([id]),mensagem:'Boas-vindas!'}];
 const bot=create({session:async()=>({socket}),all:async()=>rows});
 const send=(participants,action='add',group=id)=>bot.handle(socket,{participants,action,id:group});
 return {id,a,b,meta,sent,socket,rows,bot,send};
}
test('menciona cada novo membro uma vez, ignora bot e não expõe telefone alternativo',async()=>{
 const {id,a,b,sent,send}=fixture();
 await send([a,b.id,'77@lid',a.id]);
 assert.deepEqual(sent,[[id,{mentions:[a.id,b.id],text:'👋 Ana @42, @43\nBoas-vindas!'}]]);
});
test('não envia a outro grupo, sessão, evento ou usuário ausente',async()=>{
 const {id,a,meta,sent,send,bot}=fixture();
 await send([a],'add','111@g.us'); await send([a],'promote');await send(['12@lid']);
 await bot.handle({},{id,action:'add',participants:[a]});
 meta.subject='Outro';await send([a]);assert.equal(sent.length,0);
});
test('impede duplicação e saúda novamente após saída e retorno',async()=>{
 const {a,sent,send}=fixture();await Promise.all([send([a]),send([a.phoneNumber])]);
 assert.equal(sent.length,1);await send([a],'remove');await send([a]);assert.equal(sent.length,2);
});
test('ignora rascunhos ausentes, ambíguos ou com múltiplos destinos',async()=>{
 const {a,rows,send,sent}=fixture(); rows[0].grupos_json='["123@g.us","222@g.us"]';await send([a]);
 rows[0].grupos_json='["123@g.us"]';rows.push(rows[0]);await send([a]);rows.length=0;await send([a]);assert.equal(sent.length,0);
});
