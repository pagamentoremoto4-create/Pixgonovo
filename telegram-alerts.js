'use strict'
const {AsyncLocalStorage}=require('node:async_hooks')
const fs=require('node:fs'),path=require('node:path')
const context=new AsyncLocalStorage()
const run=(type,fn)=>context.run(type,fn)
const keys={box:'📦',ok:'✅',horn:'📣',bell:'🔔',gear:'⚙️',burst:'💥',tim:'🔵',vivo:'🟣',claro:'🔴',pix:'💠',cart:'🛒',rocket:'🚀'}
const icons=Object.fromEntries(Object.entries(keys).map(([k,v])=>[v,k]))
const types={estoque:'box',compra:'ok',anuncio:'horn',aviso:'bell'}
const methods=['sendMessage','sendPhoto','sendAnimation','sendVideo','sendDocument','sendAudio','editMessageText','editMessageCaption']
function hub(bot){
 return bot&&new Proxy(bot,{get(t,k){
  if(!methods.includes(k))return t[k]
  return (...args)=>run(/Comprar também|VER TODO O ESTOQUE|VER TODOS OS NÚMEROS|VER TODOS OS SERVIÇOS|VER ASSINATURAS|VER PLANOS VIP/.test(JSON.stringify(args[k.startsWith('edit')?1:2]?.reply_markup||{}))?'compra':'anuncio',()=>t[k](...args))
 }})
}
function classify(s,scope){
 if(/^(?:⭐ Nova Assinatura VIP Realizada|💎 Nova Assinatura Premium Realizada|✅ Serviço Concluído)\n/u.test(s))return 'compra'
 if(scope==='estoque'||scope==='compra')return scope
 const h=s.slice(0,145).replace(/<[^>]*>/g,'')
 if(/reposiç|estoque (renovado|atualizado)|chegou mais esim/i.test(h))return 'estoque'
 if(/(?:compra|venda|pedido|pagamento) (?:realizad|efetuad|confirmad|aprovad|concluíd)|nova (compra|venda)/i.test(h))return 'compra'
 if(scope)return scope
 if(/^(?:[^\p{L}\d]*)?(?:aviso|alerta|comunicado|notificação|lembrete|saldo adicionado|pix recebido|novo pedido|recarga confirmada|estoque baixo)\b/iu.test(h))return 'aviso'
 if(/^[^\p{L}\d]*(?:oferta|promoção|anúncio|novidade)/iu.test(h))return 'anuncio'
}
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
function decorate(method,args,cfg,scope=context.getStore()){
 const edit=method.startsWith('edit'), oi=edit?1:2,ti=edit?0:1
 const caption=!['sendMessage','editMessageText'].includes(method),media=caption&&!edit
 const o={...args[oi]},field=caption?'caption_entities':'entities'
 let s=media?o.caption:args[ti]
 if(!cfg.enabled||typeof s!=='string'||!s.trim()||o.inline_message_id||o[field]||s.includes('<tg-emoji'))return
 const type=classify(s,scope)
 if(!Object.hasOwn(types,type)||cfg.off.includes(type))return
 const mode=(o.parse_mode||'').toLowerCase()
 if(mode==='markdown'){
  if(/[\x60_\[\]\\]/.test(s)||(s.match(/\*/g)||[]).length%2)return
  s=esc(s).replace(/\*([^*]+)\*/g,'<b>$1</b>')
 }else if(!mode)s=esc(s)
 else if(mode!=='html')return
 let count=0
 const emoji=k=>'<tg-emoji emoji-id="'+cfg.ids[k]+'">'+keys[k]+'</tg-emoji>'
 const main=types[type]
 const limit=caption?1024:4096
 let length=(media?o.caption:args[ti]).length
 if(!s.includes('━━━━━━━━━━━━━━━━━━━━')&&!/^[⭐💎] Nova Assinatura /u.test(s)&&!s.includes(keys[main])&&length+keys[main].length+1<=limit){
  s=keys[main]+' '+s;length+=keys[main].length+1
 }
 const parts=s.split(/(<(?:code|pre|a)\b[^>]*>[\s\S]*?<\/(?:code|pre|a)>|<[^>]*>|https?:\/\/\S+)/gi)
 const pattern=new RegExp(Object.values(keys).join('|'),'gu')
 let carrier=false
 s=parts.map((part,i)=>{
  if(i%2)return part
  if(!carrier&&length+3<=limit&&!/[🟣🔵🔴]/u.test(s)&&!s.includes('://')&&!s.includes('@')){
   part=part.replace(/(^|\s)(Vivo|TIM|Claro)(?=\s|$|[.,!])/i,(_,space,name)=>{
    carrier=true;return space+keys[name.toLowerCase()]+' '+name
   })
  }
  return part.replace(pattern,x=>count++<6?emoji(icons[x]):x)
 }).join('')
 const rows=o.reply_markup?.inline_keyboard
 let changed=false
 if(Array.isArray(rows)){
  o.reply_markup={...o.reply_markup,inline_keyboard:rows.map(row=>row.map(b=>{
   if(b.icon_custom_emoji_id||!/^(🛒\s*)?Comprar\b/i.test(b.text))return b
   changed=true;return {...b,text:b.text.replace(/^🛒\s*/,''),icon_custom_emoji_id:cfg.ids.cart}
  }))}
 }
 if(!count&&!changed)return
 const out=args.slice()
 if(count){
  o.parse_mode='HTML'
  if(media)o.caption=s
  else out[ti]=s
 }
 out[oi]=o
 return out
}
const panelIcons=require('./panel-icons')
const setting='central_nitro_emojis_v1'
function valid(ids){return Object.keys(keys).every(k=>/^\d{1,24}$/.test(ids?.[k]))}
async function register(bot,admin){
 const name='NitroCU_v1_by_'+(await bot.getMe()).username
 let set
 try{set=await bot.getStickerSet(name)}
 catch(e){
  if(!/STICKERSET_INVALID|sticker set not found/i.test(e.response?.body?.description||''))throw e
  const formData={user_id:String(admin),name,title:'Central Unlocker • Nitro',sticker_type:'custom_emoji'}
  const stickers=[]
  for(const [k,v] of Object.entries(keys)){
   const sticker={value:fs.readFileSync(path.join(__dirname,'cu-emoji',k+'.webm')),options:{filename:k+'.webm',contentType:'video/webm'}}
   const uploaded=await bot._request('uploadStickerFile',{formData:{user_id:String(admin),sticker_format:'video',sticker}})
   if(!uploaded?.file_id)throw Error('Falha no envio do emoji')
   stickers.push({sticker:uploaded.file_id,format:'video',emoji_list:[v]})
  }
  formData.stickers=JSON.stringify(stickers)
  await bot._request('createNewStickerSet',{formData})
  set=await bot.getStickerSet(name)
 }
 if(set.sticker_type!=='custom_emoji')throw Error('tipo')
 const ids={}
 for(const [k,v] of Object.entries(keys))ids[k]=set.stickers.find(x=>x.emoji?.replace(/️/g,'')===v.replace(/️/g,''))?.custom_emoji_id
 if(!valid(ids))throw Error('pacote incompleto')
 return ids
}
async function install(bot,{admin,getConfig,setConfig,auto=false}){
 let cfg={enabled:false,off:[],ids:{}}
 try{const old=JSON.parse(await getConfig(setting,'{}'));if(valid(old.ids)&&Array.isArray(old.off))cfg=old}catch{console.warn('Nitro indisponível. Avisos originais mantidos.')}
 const send=bot.sendMessage.bind(bot)
 for(const name of methods){
  if(typeof bot[name]!=='function')continue
  const original=bot[name].bind(bot)
  bot[name]=async(...args)=>{
   let out
   try{const decorated=decorate(name,args,cfg);out=panelIcons.buttons(name,decorated||args,cfg)||decorated}catch{}
   if(!out)return original(...args)
   const file=args[1]
   if(file?.pipe&&(!file.path||file.start!=null||Number.isFinite(file.end)))return original(...args)
   try{return await original(...out)}catch(e){
    const err=e.response?.body
    if(err?.error_code!==400||!/emoji|entit|premium|sticker|BUTTON_ICON|BUTTON_TEXT|BUTTON_DATA_INVALID|button text/i.test(err.description))throw e
    if(file?.pipe)args[1]=fs.createReadStream(file.path)
    const oi=name.startsWith('edit')?1:2
    const rows=args[oi]?.reply_markup?.inline_keyboard
    if(Array.isArray(rows)&&rows.some(row=>row.some(b=>/^hero_sms_(select_|app_)/.test(b.callback_data||'')))){
     args[oi]={...args[oi],reply_markup:{...args[oi].reply_markup,inline_keyboard:panelIcons.grid(rows)}}
    }
    console.warn('CU_PANEL_FALLBACK',name)
    return original(...args)
   }
  }
 }
 async function command(msg){
  if(!admin||msg?.chat?.type!=='private'||String(msg.chat.id)!==String(admin)||String(msg.from?.id)!==String(admin))return false
  const [cmd,action,type]=String(msg.text||'').trim().toLowerCase().split(/\s+/)
  if(cmd!=='/animacoes')return false
  const reply=s=>send(admin,s)
  try{
   await ready
   let next={...cfg}
   if(action==='painel'){
    if(!valid(cfg.ids)){await reply('Ative o Nitro primeiro.');return true}
    next.panel=await panelIcons.register(bot,admin)
    next.enabled=true
    await setConfig(setting,JSON.stringify(next))
    cfg=next
    await reply('Painel conectado com 16 ícones animados.')
    return true
   }
   if(action==='registrar')next.ids=await register(bot,admin)
   else if(action==='desligar'&&!type)next.enabled=false
   else if(action&&!valid(cfg.ids)){await reply('Use /animacoes registrar para criar o pacote público da Central.');return true}
   else if(action==='teste'){
    for(const [scope,s] of Object.entries({estoque:'📦 Estoque renovado!\nVivo 70 GB • 🔵 TIM • 🔴 Claro',compra:'✅ Compra realizada! 💥',anuncio:'📣 Oferta especial 🚀 🛒',aviso:'🔔 Comunicado ⚙️ 💠'})){
     await send(...decorate('sendMessage',[admin,s],{...cfg,enabled:true,off:[]},scope))
    }
    return true
   }else if(['ligar','desligar'].includes(action)){
    if(!type)next.enabled=true
    else if(Object.hasOwn(types,type))next.off=Object.keys(types).filter(k=>k===type?action==='desligar':cfg.off.includes(k))
    else return reply('Use estoque, compra, anuncio ou aviso.').then(()=>true)
   }
   if(action&&['registrar','ligar','desligar'].includes(action)){await setConfig(setting,JSON.stringify(next));cfg=next}
   await reply('Nitro • '+(cfg.enabled?'ligado':'desligado')+'\nTipos pausados: '+(cfg.off.join(', ')||'nenhum')+'\n'+(valid(cfg.ids)?'Pacote conectado':'/animacoes registrar cria um pacote público')+'\n/animacoes painel cria um pacote público com 16 ícones e ativa o painel.\n/animacoes teste\n/animacoes ligar\n/animacoes desligar\nPara um tipo, acrescente estoque, compra, anuncio ou aviso.')
  }catch{await reply('Não consegui concluir a operação. Confira o pacote e as permissões do bot.')}
  return true
 }
 async function setup(){
  if(!auto||!admin||valid(cfg.ids))return
  try{
   const ids=await register(bot,admin)
   const next={enabled:true,ids,off:[]}
   await setConfig(setting,JSON.stringify(next))
   cfg=next
   console.log('NITRO_CU_READY 12')
  }catch(e){
   const desc=String(e.response?.body?.description||'')
   console.warn('NITRO_CU_PENDING',desc.match(/STICKER[A-Z_]+|USER_[A-Z_]+|BUTTON_[A-Z_]+|Bad Request: [a-zA-Z ]+/)?.[0]||e.name)
  }
 }
 const ready=setup().then(async()=>{
  if(auto&&admin&&cfg.enabled&&valid(cfg.ids)&&!Object.keys(panelIcons.glyphs).every(k=>cfg.panel?.[k])){
   try{
    const panel=await panelIcons.register(bot,admin)
    const next={...cfg,panel}
    await setConfig(setting,JSON.stringify(next))
    cfg=next
   }catch(e){
    const reason=String(e.response?.body?.description||e.message||'')
    console.warn('CU_PANEL_PENDING',reason.match(/STICKER[A-Z_]+|USER_[A-Z_]+|Bad Request: [a-zA-Z _]+|incomplete|upload/)?.[0]||e.name)
   }
  }
  if(auto&&admin&&cfg.enabled&&valid(cfg.ids)&&!Object.keys(panelIcons.smsGlyphs).every(k=>cfg.sms?.[k])){
   try{
    const sms=await panelIcons.register(bot,admin,true)
    const next={...cfg,sms}
    await setConfig(setting,JSON.stringify(next))
    cfg=next
   }catch{console.warn('CU_SMS_PENDING')}
  }
  if(auto&&admin&&cfg.enabled&&valid(cfg.ids)&&!['tim','vivo','claro'].every(k=>cfg.brands?.[k])){
   try{
    const brands=await panelIcons.register(bot,admin,'brands')
    const next={...cfg,brands}
    await setConfig(setting,JSON.stringify(next))
    cfg=next
   }catch{console.warn('CU_BRANDS_PENDING')}
  }
  console.log('CU_BRANDS_READY',Object.keys(cfg.brands||{}).length)
  console.log('CU_SMS_ICONS',Object.keys(cfg.sms||{}).length)
  console.log('CU_PANEL_ICONS',cfg.enabled&&valid(cfg.ids)?'active':'inactive',Object.keys(cfg.panel||{}).length)
 })
 return {command,ready}
}
module.exports={keys,run,hub,install,decorate}
