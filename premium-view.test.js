const test=require('node:test'),assert=require('node:assert/strict');
const v=require('./premium-view');
test('proteção da página e do PDF',async()=>{
 let post,ticket,pin,html,code,pdf,active=true;
 v.mount({get(){},post:(path,f)=>post=f});
 const bot={sendMessage:async(id,t,o)=>{ticket=o.reply_markup.inline_keyboard[0][0].url.split('#')[1];pin=t.match(/\d{6}/)[0]},answerCallbackQuery:async()=>{},sendDocument:async(id,file)=>{pdf=file}};
 const res={set(){},status(n){code=n;return this},send(x){html=x}};
 await v.deliver(bot,'91','cpf_pro','CPF Pro',JSON.stringify({nome:'<script>alert(1)</script>',enderecos:[{cidade:'Exemplo'}]}),async()=>active);
 await post({body:{ticket,pin:'0'}},res);assert.equal(code,403);
 await post({body:{ticket,pin}},res);
 assert.match(html,/Exemplo/);assert.doesNotMatch(html,/<script>/);
 const q=id=>({data:'ypdf:'+ticket,from:{id},message:{chat:{type:'private',id}}});
 await v.pdf(bot,q(92),async()=>1);assert.equal(pdf,undefined);
 await v.pdf(bot,q(91),async()=>2);assert.equal(pdf,2);
 active=false;await post({body:{ticket,pin}},res);assert.doesNotMatch(html,/Exemplo/);
 active=true;for(let i=0;i<5;i++)await post({body:{ticket,pin:'0'}},res);
 await post({body:{ticket,pin}},res);assert.doesNotMatch(html,/Exemplo/);
});
