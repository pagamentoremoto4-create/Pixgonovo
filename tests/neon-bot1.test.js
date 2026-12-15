const assert=require('node:assert/strict'),test=require('node:test'),crypto=require('node:crypto');
const install=require('../neon-bot1');
const posts={},store=new Map(),calls=[];
let button;
const api={getConfig:(k,d)=>store.get(k)||d,setConfig:(k,v)=>store.set(k,v),customer:async()=>({telegram_id:71,saldo:24.35,nome:'Teste'}),standard:async()=>{button=undefined},open:async(action,id)=>calls.push([action,id])};
const menu=install({get(){},post(k,fn){posts[k]=fn}},'71','mock',()=>({answerCallbackQuery:async()=>{},sendMessage:async(_,text,opts)=>{button=opts?.reply_markup.inline_keyboard[0][0]}}),api);
const msg=(id,text,type='private')=>menu.command({from:{id},chat:{id,type},text});
const callback=(id,data,type='private')=>menu.callback({id:'id',data,from:{id},message:{chat:{id,type}}});
const now=Math.floor(Date.now()/1000);
function sample(id,time=now){
 const data={auth_date:String(time),query_id:'demo',user:JSON.stringify({id})};
 const key=crypto.createHmac('sha256','WebAppData').update('mock').digest();
 const hash=crypto.createHmac('sha256',key).update('auth_date='+time+'\nquery_id=demo\nuser='+data.user).digest('hex');
 return new URLSearchParams({hash,...data}).toString();
}
const post=(path,body)=>posts['/bot1/neon'+path]({body},{set(){},status(n){return {send:()=>n}},send:html=>html});
test('Bot 1: padrão, isolamento do administrador e retorno',async()=>{
 assert.equal(await msg(71,'/menu'),false);
 assert.equal(await msg(72,'/novo'),false);assert.equal(await msg(71,'/novo','group'),false);
 assert.equal(await menu.home(71),false);
 await callback(72,'nitro:premium');await callback(71,'nitro:premium','group');assert.equal(store.size,0);
 assert.equal(button,undefined);
 for(const c of ['/novo','/preview']){assert(await msg(71,c));assert.equal(button.web_app.url,'https://pixgonovo.onrender.com/bot1/neon')}
 await callback(71,'nitro:premium');assert.equal(await menu.home(71),true);assert.equal(await menu.home(72),false);
 assert(await msg(71,'/antigo'));assert.equal(button,undefined);assert.equal(await menu.home(71),false);
 assert.equal(await menu.callback({data:'menu_esim'}),false);
});
test('Perfil autenticado, saldo da conta e ações de navegação',async()=>{
 const open=initData=>post('',{initData});
 for(const v of [undefined,'',sample(72),sample(71,now-600)])assert.equal(await open(v),403);
 const html=await open(sample(71));assert.match(html,/id="clientId">71</);assert.match(html,/data:video\/mp4;base64,/);assert(!html.includes('__TELEGRAM_ID__'));assert(html.includes('24,35'));
 const script=html.split('<script>')[1].split('</script>')[0];new Function(script);
 const ticket=JSON.parse(script.match(/const profile=(.*?);\n/)[1]).ticket;
 assert.equal(await post('/open',{ticket,action:'pagar_20'}),403);
 assert.equal(await post('/open',{ticket,action:'menu_esim'}),'ok');
 assert.equal(await post('/open',{ticket,action:'menu_esim'}),403);
 assert.deepEqual(calls,[['menu_esim',71]]);
});
