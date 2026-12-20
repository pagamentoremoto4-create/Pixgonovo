'use strict'
const startEmoji={menu_esim:'📶',hero_sms_apps:'✉️',menu_assinatura_premium:'👑',menu_servicos:'🔑',account:'👛',menu_historico:'🛍️',menu_suporte:'🎧',admin_inicio:'🛡️',channel:'✈️'}
const startSticker=require('./gold-menu')
async function loadStartIcons(client,admin,theme='gold',size='large'){
 const preset=theme==='gold'&&size==='large'
 const prefix=preset?'CUGold_v2':'CUIcons1_'+theme+'_'+size
 const name=prefix+'_by_'+(await client.getMe()).username
 let set
 try{set=await client.getStickerSet(name)}catch(e){
  if(!/STICKERSET_INVALID|sticker set not found/i.test(e.response?.body?.description||''))throw e
  const formData={name,user_id:String(admin),title:'Central Unlocker • '+theme+' '+size,sticker_type:'custom_emoji'}
  formData.stickers=JSON.stringify(Object.entries(startEmoji).map(([key,emoji],i)=>{
   const field='menu'+i
   formData[field]={value:variant(key,theme,size),options:{filename:field+'.tgs',contentType:'application/x-tgsticker'}}
   return {sticker:'attach://'+field,format:'animated',emoji_list:[emoji]}
  }))
  await client._request('createNewStickerSet',{formData})
  set=await client.getStickerSet(name)
 }
 const ids={}
 for(const [key,emoji] of Object.entries(startEmoji)){
  const sticker=set.stickers.find(s=>s.is_animated&&s.emoji?.replace(/️/g,'')===emoji.replace(/️/g,''))
  if(!sticker?.custom_emoji_id)throw Error('incomplete')
  ids[key]=sticker.custom_emoji_id
 }
 console.log('PIXGO_MENU',prefix,'animated 9/9')
 return ids
}
const {gunzipSync,gzipSync}=require('node:zlib')
const keys=Object.keys(startEmoji)
const labels=['Comprar eSIM','Receber SMS','Assinatura Premium','Desbloqueios','Minha conta','Meus pedidos','Suporte','Administração','Entrar no Canal Oficial']
const titles=['Sinal','WhatsApp','Coroa','Cadeado','Carteira','Caixa','Headset','Escudo','Avião']
const themes={gold:'Gold',neon:'Neon',premium:'Premium'}
const sizes={small:'Compacto',normal:'Médio',large:'Ampliado'}
function variant(key,theme,size){
 const raw=startSticker(key)
 if(theme==='gold'&&size==='large')return raw
 const doc=JSON.parse(gunzipSync(raw)),layer=doc.layers[0]
 const scale=layer.ks.s.k[0]*({small:0.74,normal:0.87,large:1})[size]
 layer.ks.s.k=[scale,scale,100]
 if(theme!=='gold'){
  const palette=theme==='neon'?['30ffdf','e0ffff','082859']:['ca9cff','fffaff','412572']
  for(const g of layer.shapes)for(const x of g.it){
   if(!['st','fl'].includes(x.ty))continue
   const hex=palette[x.c.k[0]<0.6?2:x.c.k[1]>0.94?1:0]
   x.c.k=hex.match(/../g).map(s=>parseInt(s,16)/255).concat(1)
  }
 }
 return gzipSync(JSON.stringify(doc))
}
module.exports={keys,labels,titles,themes,sizes,startEmoji,loadStartIcons,variant}
