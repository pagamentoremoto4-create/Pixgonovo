const test=require('node:test'),assert=require('node:assert/strict')
function fixture(){
 const sent=[],calls=[]
 const bot={answerCallbackQuery:async()=>{},sendAnimation:async(id,file,o)=>{sent.push({id,file,...o});return {animation:{file_id:'clip'}}},sendMessage:async(id,text,o)=>sent.push({id,text,...o})}
 const menu=require('../neon-bot1')({get(){},post(){}},71,'',()=>bot,{
 customer:async id=>({telegram_id:id,nome:'A&B< Silva',status:'ATIVA',saldo:25.65}),
 button:(text,callback_data)=>({text,callback_data}),prepare:async()=>{},getConfig:async()=>'{"ids":{"cart":"123"}}',
 access:async()=>true,open:async(action,id)=>calls.push([action,id])})
 const tap=(id,action)=>menu.callback({data:'nitro:'+action,from:{id},message:{chat:{id,type:'private'}}})
 return {menu,sent,calls,tap,bot}
}
test('Nitro no chat, vídeo aprovado, dados individuais, sem links',async()=>{
 const {menu,sent}=fixture()
 await menu.home(72);await menu.home(71)
 assert.equal(sent[0].file.toString('ascii',4,8),'ftyp')
 assert.equal(sent[1].file,'clip')
 for(const s of sent){
  assert(s.caption.includes('25,65'));assert(s.caption.includes('ID  <code>'+s.id+'</code>'));assert.equal(s.parse_mode,'HTML');assert(!s.caption.includes('NITRO'));assert(s.caption.includes('A&amp;B&lt;'))
  assert(s.reply_markup.inline_keyboard.every(row=>row.length===1))
  const rows=s.reply_markup.inline_keyboard.flat()
  assert(rows.every(b=>!b.url&&!b.web_app))
  assert(!rows.some(b=>b.copy_text))
  assert.equal(rows.some(b=>b.callback_data==='nitro:admin_inicio'),s.id===71)
  assert.equal(rows[0].icon_custom_emoji_id,'123')
  assert(!rows.some(b=>b.callback_data==='nitro:menu_pagar'))
 }
 assert.equal(await menu.home(2**52+72),false)
})
test('Minha conta e serviços usam os fluxos do Bot 1',async()=>{
 const {tap,sent,calls}=fixture()
 await tap(72,'account')
 assert(sent[0].reply_markup.inline_keyboard.every(row=>row.length===1))
 const buttons=sent[0].reply_markup.inline_keyboard.flat()
 assert(!buttons.some(b=>b.copy_text));assert(sent[0].text.includes('<code>72</code>'))
 for(const action of ['menu_pagar','menu_cadastrar_pix','menu_vincular_whatsapp','menu_conta']){
  assert(buttons.some(b=>b.callback_data==='nitro:'+action))
  await tap(72,action)
 }
 await tap(72,'admin_inicio');assert.equal(calls.length,4)
 await tap(72,'home');assert(sent[1].file)
 for(const b of sent[1].reply_markup.inline_keyboard.flat()){
  if(!b.callback_data||b.callback_data==='nitro:account')continue
  await tap(72,b.callback_data.slice(6))
 }
 assert.equal(calls.length,11);assert(calls.every(x=>x[1]===72))
})
test('rejeição dos ícones mantém o menu na conversa',async()=>{
 const {menu,bot,sent}=fixture()
 const send=bot.sendAnimation;let n=0
 bot.sendAnimation=async(...a)=>{if(!n++)throw {response:{body:{error_code:400}}};return send(...a)}
 await menu.home(72)
 assert.equal(sent.length,1);assert(!sent[0].reply_markup.inline_keyboard[0][0].icon_custom_emoji_id)
})
