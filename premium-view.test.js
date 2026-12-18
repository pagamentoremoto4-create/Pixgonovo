const test=require('node:test'),assert=require('node:assert/strict');
const v=require('./premium-view');
test('proteção da página e do PDF',async()=>{
 let post,ticket,html,code,pdf,active=true;
 v.mount({get(){},post:(path,f)=>post=f});
 const bot={sendMessage:async(id,t,o)=>{ticket=o.reply_markup.inline_keyboard[0][0].url.split('#')[1];assert.doesNotMatch(t,/código/i);assert.equal(new URL(o.reply_markup.inline_keyboard[0][0].url).hostname,'vip.consultavip.workers.dev')},answerCallbackQuery:async()=>{},sendDocument:async(id,file)=>{pdf=file}};
 const res={set(){},status(n){code=n;return this},send(x){html=x}};
 await v.deliver(bot,'91','cpf_pro','CPF Pro',JSON.stringify({nome:'<script>alert(1)</script>',enderecos:[{cidade:'Exemplo'}]}),async()=>active);
 await post({body:{ticket:'invalid'}},res);assert.equal(code,403);
 await post({body:{ticket}},res);
 assert.match(html,/Exemplo/);assert.doesNotMatch(html,/<script>/);
 const q=id=>({data:'ypdf:'+ticket,from:{id},message:{chat:{type:'private',id}}});
 await v.pdf(bot,q(92),async()=>1);assert.equal(pdf,undefined);
 await v.pdf(bot,q(91),async()=>2);assert.equal(pdf,2);
 active=false;await post({body:{ticket}},res);assert.doesNotMatch(html,/Exemplo/);
 active=true;const now=Date.now;
 try{Date.now=()=>now()+901000;await post({body:{ticket}},res);assert.doesNotMatch(html,/Exemplo/);}
 finally{Date.now=now;}
});
test('link direto carrega o relatório sem código',async()=>{
 let open,html,result;
 v.mount({get:(path,fn)=>open=fn,post(){}});
 open({},{set(){},send(s){html=s}});
 const main={replaceWith(x){result=x}};
 const ticket='e'.repeat(48);
 const ctx={location:{hash:'#'+ticket},document:{querySelector:()=>main},URLSearchParams,
 DOMParser:class{parseFromString(txt){return {querySelector:()=>txt}}},
 fetch:async(url,o)=>({ok:o.body.get('ticket')===ticket&&o.method==='POST',text:async()=>'relatório'})};
 await require('node:vm').runInNewContext(html.split('<script>')[1].split('</script>')[0],ctx);
 assert.equal(result,'relatório');
});
