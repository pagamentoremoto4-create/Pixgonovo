const assert=require('node:assert/strict'),test=require('node:test'),crypto=require('node:crypto');
const install=require('../neon-bot1');
let post,button;
const menu=install({get(){},post(_,fn){post=fn}},'71','mock',()=>({sendMessage:async(_,text,opts)=>{button=opts?.reply_markup.inline_keyboard[0][0]}}));
test('Bot 1, acesso privado e comandos',async()=>{
 const msg=(id,text,type='private')=>menu.command({from:{id},chat:{id,type},text});
 assert.equal(await msg(71,'/menu'),false);
 assert.equal(await msg(72,'/novo'),false);assert.equal(await msg(71,'/novo','group'),false);
 assert.equal(button,undefined);
 for(const c of ['/novo','/preview']){assert(await msg(71,c));assert.equal(button.web_app.url,'https://pixgonovo.onrender.com/bot1/neon')}
 assert(await msg(71,'/antigo'));assert.equal(button,undefined);
 assert.equal(await menu.callback({data:'menu_esim'}),false);
});
test('Perfil real apenas do administrador, dados simulados',()=>{
 const now=Math.floor(Date.now()/1000);
 function sample(id,time=now){
 const data={auth_date:String(time),query_id:'demo',user:JSON.stringify({id})};
 const key=crypto.createHmac('sha256','WebAppData').update('mock').digest();
 const hash=crypto.createHmac('sha256',key).update('auth_date='+time+'\nquery_id=demo\nuser='+data.user).digest('hex');
 return new URLSearchParams({hash,...data}).toString();
 }
 const open=initData=>post({body:{initData}},{set(){},status(n){return {send:()=>n}},send:html=>html});
 for(const v of [undefined,'',sample(72),sample(71,now-600)])assert.equal(open(v),403);
 const html=open(sample(71));assert.match(html,/id="clientId">71</);assert.match(html,/data:video\/mp4;base64,/);assert(!html.includes('__TELEGRAM_ID__'));
 new Function(html.split('<script>')[1].split('</script>')[0]);
});
