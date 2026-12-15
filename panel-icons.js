'use strict'
const {gzipSync}=require('node:zlib')
const glyphs={
 back:['↩️','3F88FF',[[[212,144],[96,256],[212,368]],[[100,256],[356,256],[396,296],[396,354]]]],
 pin:['📍','E3476E',[[[256,398],[148,244],[148,174],[196,122],[316,122],[364,174],[364,244],[256,398]],[[256,204],[256,222]]]],
 quantity:['🔢','7462E8',[[[208,135],[166,377]],[[346,135],[304,377]],[[151,210],[383,210]],[[129,302],[361,302]]]],
 wallet:['👛','009683',[[[370,192],[370,156],[126,156],[126,356],[370,356],[370,314]],[[390,213],[282,213],[252,256],[282,299],[390,299],[390,213]]]],
 help:['❓','D95729',[[[182,193],[208,146],[288,146],[330,188],[330,223],[256,277],[256,292]],[[256,358],[256,361]]]],
 sim:['📲','016DC4',[[[164,129],[282,129],[348,195],[348,383],[164,383],[164,129]],[[222,244],[222,315]],[[290,244],[290,315]]]],
 qr:['🔳','495B9E',[[[135,135],[214,135],[214,214],[135,214],[135,135]],[[298,135],[377,135],[377,214],[298,214],[298,135]],[[135,298],[214,298],[214,377],[135,377],[135,298]],[[298,298],[298,361],[375,361]]]]
}
const art=require('./menu-art')
for(const [key,value] of Object.entries(art.emoji))glyphs[key]=[value]
const prop=k=>({a:0,k})
function animation(key){
 const [,hex,paths]=glyphs[key],color=hex.match(/../g).map(v=>parseInt(v,16)/255).concat(1)
 const scale={a:1,k:[96,106,93,96,96].map((v,i)=>({t:[0,16,28,42,90][i],s:[v,v,100],i:{x:[.65],y:[1]},o:{x:[.35],y:[0]}}))}
 const shapes=[{ty:'el',p:prop([0,0]),s:prop([452,452]),d:1},{ty:'fl',c:prop(color),o:prop(100),r:1}]
 const strokes=paths.map(p=>({ty:'sh',ks:prop({i:p.map(()=>[0,0]),o:p.map(()=>[0,0]),v:p.map(pair=>pair.map(x=>x-256)),c:false})}))
 const group=it=>({ty:'gr',it:[...it,{ty:'tr',p:prop([0,0]),a:prop([0,0]),s:prop([100,100]),r:prop(0),o:prop(100),sk:prop(0),sa:prop(0)}]})
 return {tgs:1,v:'5.7.4',fr:60,ip:0,op:90,w:512,h:512,assets:[],layers:[{ty:4,ind:1,ddd:0,sr:1,ks:{o:prop(100),r:prop(0),p:prop([256,256,0]),a:prop([0,0,0]),s:scale},shapes:[group([...strokes,{ty:'st',c:prop([1,1,1,1]),o:prop(100),w:prop(key==='qr'?26:36),lc:2,lj:2}]),group(shapes)],ip:0,op:90,st:0,bm:0}]}
}
const file=k=>gzipSync(JSON.stringify(art.emoji[k]?art.render(k):animation(k)))
const smsGlyphs={wa:['💚'],tg:['✈️'],ig:['📷'],lf:['🎵'],go:['🔍'],fb:['💙'],tim:['🔵'],vivo:['🟣'],claro:['🔴']}
const premiumGroups=require('./premium-categories.json')
premiumGroups.forEach((g,i)=>{smsGlyphs['prem'+i]=[g.icon]})
async function register(bot,admin,sms=false){
 const brands=sms==='brands'
 const symbols=brands?{tim:['🔵'],vivo:['🟣'],claro:['🔴']}:sms?smsGlyphs:glyphs
 let stage='bot'
 const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
 async function request(step,fn){
  stage=step
  for(let attempt=0;;attempt++){
   try{return await fn()}catch(e){
    const body=e.response?.body
    if(attempt>=2||(body?.error_code&&body.error_code<500&&body.error_code!==429))throw e
    await pause((body?.parameters?.retry_after||3)*1000+500)
   }
  }
 }
 try{
  const name=(brands?'MarcasCU_v1_by_':sms?'AppsCU_v1_by_':'PainelCU_v2_by_')+(await request('info',()=>bot.getMe())).username
  const lookup=()=>request('lookup',()=>bot.getStickerSet(name))
  let set
  try{set=await lookup()}catch(e){
   if(!/STICKERSET_INVALID|sticker set not found/i.test(e.response?.body?.description||''))throw e
   const create=async()=>{
    const formData={user_id:String(admin),name,title:brands?'Central Unlocker • Operadoras':sms?'Central Unlocker • Apps e serviços':'Central Unlocker • Painel',sticker_type:'custom_emoji'}
    const stickers=[]
    for(const [k,[emoji]] of Object.entries(symbols)){
     const field='icon_'+k
     formData[field]={value:require('node:fs').readFileSync(require('node:path').join(__dirname,'cu-emoji',(brands?'brand-':sms?'sms-':'panel-')+k+'.webm')),options:{filename:k+'.webm',contentType:'video/webm'}}
     stickers.push({sticker:'attach://'+field,format:'video',emoji_list:[emoji]})
    }
    formData.stickers=JSON.stringify(stickers)
    return bot._request('createNewStickerSet',{formData})
   }
   try{await request('create',create)}catch(err){
    if(!/STICKERSET_NAME_OCCUPIED|name is already occupied/i.test(err.response?.body?.description||''))throw err
   }
   set=await lookup()
  }
  stage='verify'
  const ids={}
  for(const [k,[emoji]] of Object.entries(symbols)){
   const match=set.stickers.find(x=>x.is_video&&x.emoji?.replace(/️/g,'')===emoji.replace(/️/g,''))
   if(!match?.custom_emoji_id){console.warn('CU_PANEL_MISSING',k,set.stickers.length);throw Error('incomplete')}
   ids[k]=match.custom_emoji_id
  }
  return ids
 }catch(e){
  const body=e.response?.body
  console.warn('CU_PANEL_STAGE',stage,body?.error_code||String(e.code||e.name).slice(0,18),String(body?.description||'').replace(/[^a-zA-Z _]/g,' ').slice(0,86))
  throw e
 }
}
function grid(rows){
 const result=[]
 let line=[]
 for(const row of rows){
  if(row.length===1&&/^hero_sms_(select_[a-z0-9]+|app_\d+)$/.test(row[0]?.callback_data||'')&&!/voltar/i.test(row[0].text)){
   line.push(row[0])
   if(line.length===2){result.push(line);line=[]}
  }else{
   if(line.length){result.push(line);line=[]}
   result.push(row)
  }
 }
 if(line.length)result.push(line)
 return result
}
function smsCode(b){
 if(/^hero_sms_select_/.test(b.callback_data)&&!/voltar/i.test(b.text))return b.callback_data.slice('hero_sms_select_'.length)
 if(!/^hero_sms_app_\d+$/.test(b.callback_data))return null
 const label=b.text.replace(/^📲\s*/u,'').trim()
 return [/^whatsapp$/i,/^telegram$/i,/^(instagram|threads|instagram \+ threads)$/i,/^tik\s?tok$/i,/^(google|gmail|youtube|google \/ youtube \/ gmail)$/i,/^facebook$/i].map((re,i)=>re.test(label)?['wa','tg','ig','lf','go','fb'][i]:null).find(Boolean)
}
function choose(data,label){
 const d=data.replace(/^nitro:|^ouro:/,'')
 if(/^esim_cat32_/.test(d))return /tim/i.test(label)?'tim':/vivo/i.test(label)?'vivo':/claro/i.test(label)?'claro':null
 if(/^(voltar|menu$|menu principal|anteriores)/i.test(label)||/back$/.test(d))return 'back'
 if(/^(esim_ddd_|esim_aleatorio_|hero_tg_country)/.test(d))return 'pin'
 if(/qty|quantidade/.test(d))return 'quantity'
 if(/pix/i.test(d))return 'pix'
 if(/wallet|menu_pagar|menu_conta|account/.test(d))return 'wallet'
 if(/help|reason|suporte/.test(d))return 'help'
 if(/_qr_/.test(d))return 'qr'
 if(/install|servicos|admin_inicio/.test(d))return 'gear'
 if(/bundle|order|list_|historico/.test(d))return 'box'
 if(/^hero_sms_/.test(d))return null
 if(/whatsapp/.test(d))return 'bell'
 if(/premium/.test(d))return 'rocket'
 if(/^esim_\d+|^esim_return/.test(d))return 'sim'
 if(d==='menu_esim')return 'cart'
 return /^(esim|hero_|prem_|menu_|cat37_|choice37_)/.test(d)?'ok':null
}
const alternate={quantity:'box',wallet:'pix',help:'bell',qr:'gear',sim:'box'}
function buttons(method,args,cfg){
 if(!cfg.enabled)return
 const edit=method.startsWith('edit'),idx=edit?1:2,o=args[idx],rows=o?.reply_markup?.inline_keyboard
 if(!Array.isArray(rows)||!/^\d+$/.test(String(edit?o.chat_id:args[0])))return
 // Keep the selector free of automatic icons except for the central Nitro box.
 const selector=rows.some(row=>row.some(b=>b.callback_data==='esim38_qty_current'))
 const tiled=grid(rows)
 let changed=tiled.length!==rows.length
 const keyboard=tiled.map(row=>row.map(b=>{
  if(selector){
   if(b.callback_data!=='esim38_qty_current'||!cfg.ids?.box)return b
   changed=true
   return {...b,icon_custom_emoji_id:cfg.ids.box}
  }
  if(!b.callback_data||b.callback_data.startsWith('nitro:'))return b
  if(/^cat37_|^prem_/.test(b.callback_data)){
   const category=b.callback_data.match(/^cat37_page_[rg]_(\d+)_0$/)
   if(!category)return b
   const group=premiumGroups[Number(category[1])],id=cfg.sms?.['prem'+category[1]]
   if(!group||!id||![group.name,group.icon+' '+group.name].includes(b.text))return b
   changed=true
   return {...b,text:group.name,icon_custom_emoji_id:id}
  }
  if(/^esim_cat32_/.test(b.callback_data)){
   const key=choose(b.callback_data,b.text)
   const id=key&&(cfg.brands?.[key]||cfg.sms?.[key])
   if(id){
    changed=true
    return {...b,text:b.text.replace(/^(?:🔵|🔴|🟣|📲|📱)\s*/u,'')||b.text,icon_custom_emoji_id:id}
   }
  }
  if(b.icon_custom_emoji_id)return b
  if(/^hero_sms_/.test(b.callback_data)&&/Voltar|Meus números|Outros aplicativos|Nova busca/.test(b.text))return b
  const code=smsCode(b)
  if(code&&Object.hasOwn(smsGlyphs,code)&&cfg.sms?.[code]){
   changed=true
   return {...b,text:b.callback_data.startsWith('hero_sms_app_')?b.text.replace(/^📲\s*/u,''):({wa:'WhatsApp',tg:'Telegram',ig:'Instagram',lf:'TikTok',go:'Google',fb:'Facebook'}[code]||b.text),icon_custom_emoji_id:cfg.sms[code]}
  }
  const label=b.text.replace(/^(?:🔵|🔴|🟣|📲|📱|🔄|📦|🎲|📍|⬅️|🛒|🏠|✅|💠|💳|🎧|⚙️|💬|👑|👤)\s*/u,'')
  const k=choose(b.callback_data,label),id=k&&(cfg.panel?.[k]||cfg.ids[k]||cfg.ids[alternate[k]])
  if(!id||!label)return b
  changed=true
  return {...b,text:label,icon_custom_emoji_id:id}
 }))
 if(!changed)return
 const out=args.slice()
 out[idx]={...o,reply_markup:{...o.reply_markup,inline_keyboard:keyboard}}
 return out
}
module.exports={buttons,register,file,glyphs,smsGlyphs,grid}
