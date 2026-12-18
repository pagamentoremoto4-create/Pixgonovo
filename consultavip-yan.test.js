const assert=require('node:assert/strict');
const test=require('node:test');
const yan=require('./consultavip-yan');
test('menu e consultas privadas sem tráfego externo',async()=>{
 process.env.YAN_VIP_IDS='91';
 process.env.YAN_VIP_TOKEN='fake-secret';
 const chat={type:'private',id:91},from={id:91};
 let file,calls=0;
 const bot={answerCallbackQuery:async()=>{},sendMessage:async(id,t,o)=>{file=o?.reply_markup?.inline_keyboard;return {message_id:55}},sendDocument:async(id,b)=>{file=JSON.parse(b.toString())}};
 const yes=async()=>true;
 assert.equal(yan.rows(92).length,0);
 assert.equal(yan.rows(91).length,1);
 const msg={chat,from,reply_to_message:{message_id:55}};
 const select=key=>yan.callback(bot,{from,message:{chat},id:'1',data:'yvip:'+key},yes);
 for(const [key,text] of Object.entries({cpf_pro:'12345678909',telefone4:'11912345678',nome_basic:'NOME TESTE',placamob:'ZZZ0Z00',cnh_simples:'01234567890'})){
   await select(key);
   const req=async url=>{
     calls++;
     assert.deepEqual([...url.searchParams.keys()],['token',key]);
     assert.equal(url.searchParams.get(key),text);
     return {ok:true,json:async()=>({status:true,response:{key}})};
   };
   assert.equal(await yan.message(bot,{...msg,text},yes,req),true);
   assert.match(file[0][0].url,/https:.*resultado#[a-f0-9]{48}$/);
   assert.match(file[1][0].callback_data,/^ypdf:/);
   assert.equal(await yan.message(bot,{...msg,text},yes,req),false);
   await new Promise(resolve=>setTimeout(resolve,260));
 }
 assert.equal(calls,5);
 for(const [text,active] of [['ABC',yes],['00000000000',async()=>false]]){
   await select('cpf_pro');
   await yan.message(bot,{...msg,text},active,async()=>{calls++});
 }
 assert.equal(calls,5);
});
test('entrada direta, correção, histórico privado, cancelamento e navegação',async()=>{
 const chat={type:'private',id:91},from={id:91},yes=async()=>true;
 const out=[];let calls=0;
 const bot={answerCallbackQuery:async()=>{},sendMessage:async(id,text,o)=>{out.push({text,buttons:o.reply_markup.inline_keyboard});return {message_id:101}}};
 const select=k=>yan.callback(bot,{from,message:{chat},data:'yvip:'+k},yes);
 const enter=text=>yan.message(bot,{from,chat,text},yes,async()=>{calls++;return {ok:true,status:200,json:async()=>({status:true,response:{campo:'teste'}})}});
 await select('menu');assert.deepEqual(out.at(-1).buttons.map(r=>r.length),[2,2,2,2]);
 await select('telefone4');assert.match(out.at(-1).text,/Exemplo/);
 await enter('11 9123-4567');assert.equal(calls,0);assert.match(out.at(-1).text,/nono/);
 await enter('+55 (11) 91234-5678');assert.equal(calls,1);
 assert.ok(out.some(m=>m.text.includes('Consultando')));
 await select('history');assert.ok(out.at(-1).buttons[0][0].url);
 assert.equal(require('./premium-view').recent('92',()=>true).length,0);
 await select('placamob');await select('cancel');assert.equal(await enter('ABC1234'),false);
 await select('nome_basic');assert.equal(await enter('/start'),false);
 assert.equal(await enter('Teste Exemplo'),false);
 assert.equal(calls,1);
 assert.equal(yan.normalize('telefone4','(11) 3456-7890'),'1134567890');
 assert.equal(yan.normalize('placamob','abc-1234'),'ABC1234');
 assert.equal(yan.normalize('cpf_pro','123.456.789-00'),'');
});
