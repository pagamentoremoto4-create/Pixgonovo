const test=require('node:test'),assert=require('node:assert/strict'),create=require('../ouro');
function fixture(){
 let n=0,view;
 const bot={async sendAnimation(_,stream,{caption,reply_markup}){stream.destroy();view={caption,reply_markup};return {message_id:++n}},async answerCallbackQuery(){},async editMessageCaption(caption,{reply_markup}){view={caption,reply_markup}},async sendMessage(){n++}};
 const m=create('71',()=>bot,(text,callback_data)=>({text,callback_data}),async()=>{});
 const cmd=(text,id=71,type='private')=>m.command({text,from:{id},chat:{type,id}});
 const click=(data,id=71)=>m.callback({id:'a',from:{id},message:{animation:{},message_id:1,chat:{type:'private',id}},data});
 return {cmd,click,view:()=>view,n:()=>n};
}
test('Somente admin privado e comandos separados',async()=>{
 const f=fixture();for(const args of [['/novo',72],['/novo',71,'group'],['/menu'],['/start']])assert.equal(await f.cmd(...args),false);
 assert.equal(f.n(),0);assert.equal(await f.click('menu_esim'),false);await f.cmd('/preview');
 assert(f.view().reply_markup.inline_keyboard.flat().every(b=>b.callback_data.startsWith('ouro:')));
});
test('Compra fictícia, clique repetido, saída e isolamento',async()=>{
 const f=fixture();await f.cmd('/novo');await f.click('ouro:1:esim',72);assert.match(f.view().caption,/Olá/);
 await f.click('ouro:1:esim');await f.click('ouro:2:buy');await f.click('ouro:2:buy');assert.match(f.view().caption,/125,00/);
 await f.cmd('/antigo');await f.click('ouro:3:home');assert.match(f.view().caption,/Compra simulada/);
 await f.cmd('/novo');assert.match(f.view().caption,/150,00/);
});
