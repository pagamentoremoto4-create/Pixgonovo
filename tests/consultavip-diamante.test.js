'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create}=require('../consultavip-tech');
const buttons=['cv44_devices_0','cv_consultar','cv44_history_0','cv_status','cva_home'];
const markup={inline_keyboard:buttons.map(callback_data=>[{text:callback_data,callback_data}])};
function setup(code){
 const calls=[];
 const bot={async sendAnimation(id,path,opts){calls.push(['gif',id,opts]);if(code)throw Object.assign(new Error('rejected'),{response:{statusCode:code}})},async sendMessage(id,text,opts){calls.push(['text',id,opts])}};
 return {calls,menu:create({dataDir:__dirname,bot:()=>bot}).menu};
}
test('private home retains all routes and omits the extra copy button',async()=>{
 const {calls,menu}=setup();await menu(321,markup,{text:'Perfil'});
 assert.equal(calls.length,1);assert.equal(calls[0][0],'gif');
 const opts=calls[0][2],items=opts.reply_markup.inline_keyboard.flat();
 assert.equal(opts.caption,'Perfil');assert.ok(!items.some(x=>x.copy_text));
 assert.deepEqual(items.map(x=>x.callback_data).filter(x=>x&&x!=='cv44_track'),buttons);
});
test('group and plan link keep classic delivery',async()=>{
 const {calls,menu}=setup();await menu(-55,markup);await menu(321,{inline_keyboard:[]});
 assert.deepEqual(calls.map(x=>x[0]),['text','text']);
});
test('rejection falls back, uncertain sends never retry blindly',async()=>{
 const a=setup(400);await a.menu(321,markup);assert.deepEqual(a.calls.map(x=>x[0]),['gif','text']);
 const b=setup(502);await assert.rejects(b.menu(321,markup));assert.equal(b.calls.length,1);
});
for(const status of [200,400,502])test('custom icons, response '+status,async()=>{
 const calls=[];
 const bot={async sendAnimation(id,file,opts){
  calls.push(opts.reply_markup.inline_keyboard.flat());
  if(calls.length===1&&status!==200)throw Object.assign(new Error('send'),{response:{statusCode:status}});
 }};
 const api=create({bot:()=>bot,all:async()=>[{chave:'TG_ICON_ESIM',valor:'1234567890123456789'},{chave:'TG_ICON_PEDIDOS',valor:'invalid'}]});
 const pending=api.menu(321,markup);
 if(status===502)await assert.rejects(pending);else await pending;
 assert.equal(calls.length,status===400?2:1);
 assert.equal(calls[0][0].icon_custom_emoji_id,'1234567890123456789');
 assert.equal(calls[0][0].text,'Consultar aparelho');
 assert.ok(!calls[0].some(b=>b.copy_text));
 assert.equal(calls[0][3].icon_custom_emoji_id,undefined);
 if(status===400)assert.equal(calls[1][0].text,'📱 Consultar aparelho');
});
test('tracking reads only the requesting private chat and never triggers a new order',async()=>{
 const reads=[],messages=[];
 const api=create({bot:()=>({answerCallbackQuery:async()=>{},sendMessage:async(id,text)=>messages.push(text)}),get:async(sql,args)=>{assert.match(sql,/WHERE uid=\?/);reads.push(args);return {kind:'d',request_id:42,phase:'processing'}}});
 const q={data:'cv44_track',from:{id:321},message:{chat:{id:321,type:'private'}}};
 await api.callback(q);assert.match(messages[0],/#42 · Em processamento/);
 q.message.chat.id=456;await api.callback(q);assert.deepEqual(reads,[['321']]);
});
test('real menu layout preserves every current route',async()=>{
 const src=require('node:fs').readFileSync(require.resolve('../index.js'),'utf8');
 const build=require('node:vm').runInNewContext('('+src.slice(src.indexOf('function consultavipMenuMarkup'),src.indexOf('const consultaPdf47=')).trim()+')',{yanVipApi:{rows:()=>[]},consultaVipAdmin:{isAdmin:()=>true}});
 const input=build('321'),{calls,menu}=setup();await menu('321',input);
 const rows=calls[0][2].reply_markup.inline_keyboard;
 assert.deepEqual(Array.from(rows,r=>Array.from(r,b=>b.callback_data||'copy')),[
 ['cv44_devices_0','cv_consultar'],['cv44_track'],['cv44_history_0','cv_status'],['cv44_link','cv_suporte'],['cv_planos_grupo'],['cv_planos_individual'],['cv44_how','cva_home']]);
});
test('private caption contains only greeting, ID and actual VIP status',async()=>{
 const {render}=require('../consultavip-profile');
 for(const status of ['ATIVA','SEM_PLANO','VENCIDA','SUSPENSA']){
 const {calls,menu}=setup();
 const text=render({id:'321',name:'Ana',status,linked:true,license:status==='SEM_PLANO'?null:{vencimento_em:'2027-02-14 15:00:00',total_consultas:99},welcome:'Mensagem'});
 await menu(321,markup,{text});
 const caption=calls[0][2].caption;
 assert.equal(caption.split('\n').length,3);
 assert.match(caption,/Olá, Ana!\n🆔 ID: 321\n/);
 assert.doesNotMatch(caption,/WhatsApp|99|Mensagem|Assinatura|ÚLTIMA/);
 if(status==='ATIVA')assert.match(caption,/VIP ativo até 14\/02\/2027/);else assert.doesNotMatch(caption,/ativo até/);
 }
});
test('inline code covers only the ID after emoji and special characters',async()=>{
 const {calls,menu}=setup();
 const text=require('../consultavip-profile').render({id:'1234567890',name:'🎉 Ana & <VIP> 1234567890',status:'SEM_PLANO'});
 await menu('1234567890',markup,{text});
 const opts=calls[0][2], [e]=JSON.parse(opts.caption_entities);
 assert.equal(e.type,'code');
 assert.equal(opts.caption.slice(e.offset,e.offset+e.length),'1234567890');
 assert.equal(e.offset,opts.caption.lastIndexOf('1234567890'));
 assert.ok(!opts.reply_markup.inline_keyboard.flat().some(b=>b.copy_text));
});
test('home groups simultaneous taps and retries only after an explicit rate limit',async()=>{
 let attempts=0
 const bot={async sendAnimation(){
  if(++attempts===1)throw Object.assign(new Error('limited'),{response:{statusCode:429,body:{parameters:{retry_after:0}}}})
 }}
 const api=create({dataDir:__dirname,bot:()=>bot})
 await Promise.all([api.menu(321,markup),api.menu(321,markup)])
 assert.equal(attempts,2)
})
test('Mini App link is present above native buttons only for private home',async()=>{
 const calls=[]
 const bot={token:'mock',async sendAnimation(id,file,opts){calls.push(opts.reply_markup.inline_keyboard);return opts}}
 await create({dataDir:__dirname,bot:()=>bot}).menu(321,markup)
 assert.match(calls[0][0][0].web_app.url,/^https:\/\/[^/]+\/consulta-vip\/radar$/)
 assert.equal(calls[0][1][0].callback_data,'cv44_devices_0')
})
