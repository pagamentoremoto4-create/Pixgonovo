const assert=require('node:assert/strict'),test=require('node:test'),crypto=require('node:crypto');
const install=require('../neon-bot1');
const posts={},store=new Map(),calls=[];
let button;
const api={getConfig:(k,d)=>store.get(k)||d,setConfig:(k,v)=>store.set(k,v),customer:async id=>({telegram_id:id,status:"ATIVA",saldo:24.35,nome:'Teste'}),standard:async()=>{button=undefined},open:async(action,id)=>calls.push([action,id])};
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
test('Nitro único por conta, inclusive para botões anteriores',async()=>{
 assert(await menu.home(71));assert(await menu.home(72))
 assert.equal(await menu.home(2**52+72),false)
 assert.equal(await msg(71,'/novo','group'),false)
 await msg(72,'/antigo');assert(await menu.home(72));assert(await menu.home(71))
 await callback(72,'nitro:premium');assert(await menu.home(72))
 await callback(71,'nitro:standard');assert(await menu.home(71));assert.equal(store.size,0);assert(await menu.home(72))
 const html=await post('',{initData:sample(72)})
 assert.match(html,/id="clientId">72</);assert(!html.includes("/antigo"));assert(!html.includes("admin_inicio"));assert(!html.includes("'Admin'"))
 const script=html.split('<script>')[1].split('</script>')[0];new Function(script)
 const ticket=JSON.parse(script.match(/const profile=(.*?);/)[1]).ticket
 await msg(71,'/antigo')
 assert.equal(await post('/open',{ticket,action:'admin_inicio'}),403)
 assert.equal(await post('/open',{ticket,action:'menu_conta'}),'ok')
 assert.deepEqual(calls.pop(),['menu_conta',72])
});
test('Perfil autenticado, saldo da conta e ações de navegação',async()=>{
 const open=initData=>post('',{initData});
 for(const v of [undefined,'',sample(71,now-600)])assert.equal(await open(v),403);
 const html=await open(sample(71));assert.match(html,/id="clientId">71</);assert.match(html,/data:video\/mp4;base64,/);assert(!html.includes('__TELEGRAM_ID__'));assert(html.includes('24,35'));
 const script=html.split('<script>')[1].split('</script>')[0];new Function(script);
 const ticket=JSON.parse(script.match(/const profile=(.*?);\n/)[1]).ticket;
 assert.equal(await post('/open',{ticket,action:'pagar_20'}),403);
 assert.equal(await post('/open',{ticket,action:'menu_esim'}),'ok');
 assert.equal(await post('/open',{ticket,action:'menu_esim'}),403);
 assert.deepEqual(calls,[['menu_esim',71]]);
});
