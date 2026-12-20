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
test('Nitro no chat, vídeo aprovado, dados individuais, somente link oficial',async()=>{
 const {menu,sent}=fixture()
 await menu.home(72);await menu.home(71)
 assert.equal(sent[0].file.toString('ascii',4,8),'ftyp')
 assert.equal(sent[1].file,'clip')
 for(const s of sent){
  assert(s.caption.includes('25,65'));assert(s.caption.includes('ID do cliente · <code>'+s.id+'</code>'));assert.equal(s.parse_mode,'HTML');assert(!s.caption.includes('NITRO'));assert(s.caption.includes('A&amp;B&lt;'))
  assert(s.reply_markup.inline_keyboard.every(row=>row.length===1))
  const rows=s.reply_markup.inline_keyboard.flat()
  assert.deepEqual(rows.filter(b=>b.url).map(b=>b.url),[require('../official-channel').button.url]);assert(rows.every(b=>!b.web_app))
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
 assert.deepEqual(calls.slice(4).map(x=>x[0]),['menu_esim','hero_sms_apps','menu_assinatura_premium','menu_servicos','menu_suporte']);assert(calls.every(x=>x[1]===72))
})
test('rejeição dos ícones mantém o menu na conversa',async()=>{
 const {menu,bot,sent}=fixture()
 const send=bot.sendAnimation;let n=0
 bot.sendAnimation=async(...a)=>{if(!n++)throw {response:{body:{error_code:400}}};return send(...a)}
 await menu.home(72)
 assert.equal(sent.length,1);assert(!sent[0].reply_markup.inline_keyboard[0][0].icon_custom_emoji_id)
})
test('Gold: nove animações, WhatsApp no SMS e acesso administrativo restrito',async()=>{
 const {menu,bot,sent}=fixture()
 let set,created=0
 bot.getMe=async()=>({username:'CentralUnlocker_bot'})
 bot.getStickerSet=async name=>{
  assert.equal(name,'CUGold_v2_by_CentralUnlocker_bot')
  if(!set)throw {response:{body:{description:'STICKERSET_INVALID'}}}
  return set
 }
 bot._request=async(method,{formData:f})=>{
  assert.equal(method,'createNewStickerSet')
  created++
  const list=JSON.parse(f.stickers)
  assert.equal(list.length,9)
  set={stickers:list.map((s,i)=>{
   const data=f[s.sticker.slice(9)].value
   assert(data.length<65536)
   const doc=JSON.parse(require('node:zlib').gunzipSync(data))
   assert(doc.layers[0].shapes.length && doc.op/doc.fr<=3)
   assert(JSON.stringify(doc).includes('"a":1'))
   if(i===1)assert.equal(doc.layers[0].ks.r.a,1)
   return {emoji:s.emoji_list[0],is_animated:true,custom_emoji_id:String(1000+i)}
  })}
 }
 await menu.home(71)
 await new Promise(resolve=>setImmediate(resolve))
 for(const id of [71,72]){
  await menu.home(id)
  const rows=sent.at(-1).reply_markup.inline_keyboard.flat()
  assert.equal(rows.length,id===71?9:8)
  assert(rows.every(b=>b.icon_custom_emoji_id&&!b.style))
  assert.equal(rows[1].callback_data,'nitro:hero_sms_apps')
  assert.equal(rows[1].icon_custom_emoji_id,'1001')
  assert.equal(rows[7].url,require('../official-channel').button.url)
  assert.equal(rows[7].icon_custom_emoji_id,'1008')
 }
 assert.equal(created,1)
})
test('Gold ampliado: escala, espessura e tamanho dos nove arquivos TGS',()=>{
 const sticker=require('../gold-menu')
 const scales={menu_esim:119,hero_sms_apps:110,menu_assinatura_premium:116,menu_servicos:119,account:120,menu_historico:120,menu_suporte:120,channel:119,admin_inicio:117}
 for(const [key,scale] of Object.entries(scales)){
  const data=sticker(key)
  assert(data.length<65536)
  const {layers:[layer]}=JSON.parse(require('node:zlib').gunzipSync(data))
  assert.deepEqual(layer.ks.s.k,[scale,scale,100])
  if(key==='hero_sms_apps')assert.deepEqual(layer.shapes[0].it.at(-1).s.k,[119,119])
  assert(layer.shapes.some(g=>g.it.some(x=>x.ty==='st'&&x.w.k>40)))
 }
})
