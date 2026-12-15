const {test}=require('node:test'),assert=require('node:assert/strict'),fx=require('../telegram-alerts')
const ids=Object.fromEntries(Object.keys(fx.keys).map((k,i)=>[k,String(i+100)]))
const cfg={ids,enabled:true,off:[]}
test('campanhas com foto, links e botões',()=>{
 const opts={caption:'Novo & <clube>',reply_markup:{inline_keyboard:[[{text:'🛒 Comprar agora',url:'https://example.org'}]]}}
 const [,file,o]=fx.decorate('sendPhoto',[3,'file',opts],cfg,'anuncio')
 assert.equal(file,'file');assert.match(o.caption,/📣.*Novo &amp; &lt;clube&gt;/);assert.equal(opts.caption,'Novo & <clube>')
 assert.equal(o.reply_markup.inline_keyboard[0][0].icon_custom_emoji_id,ids.cart)
 assert.equal(o.reply_markup.inline_keyboard[0][0].url,'https://example.org')
})
test('reposição, compra, aviso e formatos preservados',()=>{
 const check=(s,o,c=cfg)=>fx.decorate('sendMessage',[5,s,o],c)?.[1]
 assert.match(check('Estoque renovado! Vivo 70 GB'),/📦.*🟣/)
 assert.match(check('🔓 CENTRALUNLOCKER\n✅ Compra realizada'),/emoji-id="101"/)
 assert.match(check('*Aviso*',{parse_mode:'Markdown'}),/<b>Aviso<\/b>/)
 assert.equal(check('Aviso',{}, {...cfg,off:['aviso']}),undefined)
 assert.equal(check('Aviso',{entities:[]}),undefined)
 assert.equal(check('Minha conta'),undefined)
})
test('registro automático simulado, pausa e teste só do administrador',async()=>{
 const sent=[];let set,saved
 const bot={sendMessage:async(...a)=>sent.push(a),getMe:async()=>({username:'cu_bot'}),getStickerSet:async()=>{if(!set)throw {response:{body:{description:'STICKERSET_INVALID'}}};return set},
 _request:async(k,{formData:f})=>{if(k==='uploadStickerFile'){assert(f.sticker.value.length<256*1024);return {file_id:f.sticker.options.filename}}assert.equal(k,'createNewStickerSet');assert.equal(JSON.parse(f.stickers).length,12)
 set={sticker_type:f.sticker_type,stickers:Object.entries(fx.keys).map(([k,emoji])=>({emoji,custom_emoji_id:ids[k]}))}}}
 const api=await fx.install(bot,{auto:true,admin:1,getConfig:async()=>'{}',setConfig:async(k,v)=>saved=JSON.parse(v)})
 await api.ready;assert.deepEqual(saved,cfg);assert.equal(sent.length,0)
 const cmd=(id,a)=>api.command({from:{id},chat:{id,type:'private'},text:'/animacoes '+a})
 assert.equal(await cmd(2,'teste'),false);await cmd(1,'teste');assert.equal(sent.length,4);assert(sent.every(a=>a[0]===1))
 await cmd(1,'desligar compra');await bot.sendMessage(2,'Compra realizada');assert.equal(sent.at(-1)[1],'Compra realizada')
 await fx.run('anuncio',()=>bot.sendMessage(2,'Texto livre'));assert.match(sent.at(-1)[1],/📣/)
})
test('rejeição explícita usa original, timeout não duplica',async()=>{
 for(const reject of [true,false]){
  let n=0
  const bot={sendMessage:async(id,s)=>{if(!n++)throw reject?{response:{body:{error_code:400,description:'invalid emoji'}}}:Error('timeout');return s}}
  await fx.install(bot,{getConfig:async()=>JSON.stringify(cfg)})
  const r=bot.sendMessage(1,'Aviso')
  if(reject)assert.equal(await r,'Aviso');else await assert.rejects(r)
  assert.equal(n,reject?2:1)
 }
})
