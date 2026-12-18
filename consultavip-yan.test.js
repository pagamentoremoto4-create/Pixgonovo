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
 for(const [key,text] of Object.entries({cpf_pro:'00000000000',telefone4:'0000000000',nome_basic:'NOME TESTE',placamob:'ZZZ0Z00',cnh_simples:'00000000000'})){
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
