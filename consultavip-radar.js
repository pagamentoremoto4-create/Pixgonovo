'use strict'
const path=require('node:path')
const info={
 450:['☁️','iCloud · ON/OFF','Verifica o Buscar iPhone e o modo perdido do iCloud.','icloud'],
 676:['🟠','XIAOMI · Mi Account ON/OFF','Verifica se o bloqueio Mi está ativo.','xiaomi'],
 457:['🔄','CONVERTER · IMEI ↔ Serial','Converte IMEI em número de série ou o inverso.','converter'],
 479:['🛡️','BLACKLIST · Restrição IMEI','Consulta a lista mundial de bloqueios da GSMA.','blacklist'],
 1180:['🔒','SIMLOCK · Operadora e garantia','Consulta operadora, garantia, Buscar iPhone e bloqueio de SIM.','simlock'],
 462:['📶','T-Mobile · USA','Verifica bloqueio ou pagamento pendente na T-Mobile dos EUA.','tmobile'],
 451:['🔍','iCloud · Modo perdido','Consulta o modo perdido do iCloud.','teste']
}
const order=[450,676,457,479,1180,462,451]
const command=c=>String(c.comando||'').trim().replace(/^\//,'').toLowerCase()
function details(c){
 const name=String(c.nome_exibicao||command(c)).trim().replace(/^\//,'')
 const [icon,title,description]=info[c.servico_id]||['📱',name,'']
 const mismatch=Number(c.servico_id)===450&&(/t[ _-]?mobile/i.test(name)||['tcheck','tmobile'].includes(command(c)))
 return {title,icon,description,mismatch}
}
function services(rows){
 const mapped=new Map(),others=[]
 for(const c of rows){
  if(details(c).mismatch)continue
  const key=Number(c.servico_id)
  if(!info[key]){others.push(c);continue}
  if(!mapped.has(key)||command(c)===info[key][3])mapped.set(key,c)
 }
 return [...order.map(key=>mapped.get(key)).filter(Boolean),...others]
}
const animations=new WeakMap()
const pending=new WeakMap()
function list(bot,d,uid,commands,page){
 if(!pending.has(bot))pending.set(bot,new Map())
 const jobs=pending.get(bot),key=uid+':'+page
 if(!jobs.has(key))jobs.set(key,deliver(bot,d,uid,commands,page).finally(()=>jobs.delete(key)))
 return jobs.get(key)
}
function status(e){return Number(e.response?.body?.error_code||e.response?.statusCode||(/\b429\b/.test(e.message)?429:0))}
async function pause(e){
 const seconds=Number(e.response?.body?.parameters?.retry_after??e.message?.match(/retry after (\d+)/i)?.[1]??2)
 if(!Number.isFinite(seconds)||seconds<0||seconds>120)throw e
 console.warn('CV_RADAR_LIMIT',seconds)
 await new Promise(resolve=>setTimeout(resolve,seconds*1000+250))
}
async function withLimitRetry(send){
 for(let attempt=0;;attempt++){
  try{return await send()}catch(e){
   if(status(e)!==429||attempt>=2)throw e
   await pause(e)
  }
 }
}
async function deliver(bot,d,uid,commands,page){
 const rows=services(commands)
 const count=Math.max(1,Math.ceil(rows.length/10))
 page=Math.max(0,Math.min(page,count-1))
 const visible=rows.slice(page*10,page*10+10)
 const icons=new Map()
 try{for(const x of await d.all("SELECT chave,valor FROM configs WHERE chave GLOB 'TG_ICON_CV_*'"))if(/^[1-9]\d{0,19}$/.test(x.valor))icons.set(x.chave,String(x.valor))}catch{}
 function keyboard(custom){
  const kb=[]
  const buttons=visible.map(c=>{
   const {title,icon}=details(c)
   const id=custom&&(icons.get('TG_ICON_CV_'+command(c).toUpperCase())||require('./consultavip-icons').get(bot,c.servico_id))
   return {text:(id?'':icon+' ')+title.slice(0,60),callback_data:'cv44_device_'+c.id,...(id?{icon_custom_emoji_id:id}:{})}
  })
  for(const button of buttons)kb.push([button])
  const nav=[]
  if(page)nav.push({text:'⬅️ Anterior',callback_data:'cv44_devices_'+(page-1)})
  if(page+1<count)nav.push({text:'Próxima ➡️',callback_data:'cv44_devices_'+(page+1)})
  if(nav.length)kb.push(nav)
  kb.push([{text:'📚 Histórico',callback_data:'cv44_history_0'},{text:'🏠 Menu principal',callback_data:'cv_menu'}])
  return {inline_keyboard:kb}
 }
 const caption=rows.length?'📡 RADAR · APARELHOS\nEscolha uma consulta para começar.':'Nenhuma consulta de aparelhos habilitada no momento.'
 const file=animations.get(bot)
 const asset=path.join(__dirname,'vip-radar.gif')
 const markup=keyboard(true)
 const animated=markup.inline_keyboard.flat().filter(b=>b.icon_custom_emoji_id).length
 const canEdit=typeof bot.editMessageMedia==='function'&&typeof bot.sendMessage==='function'
 if(!file&&canEdit){
  const result=await withLimitRetry(async()=>{
   try{return await bot.sendMessage(uid,caption,{reply_markup:markup})}
   catch(e){
    if(status(e)!==400||!animated)throw e
    markup.inline_keyboard=keyboard(false).inline_keyboard
    return bot.sendMessage(uid,caption,{reply_markup:markup})
   }
  })
  console.info('CV_RADAR_SENT buttons',result?.reply_markup?.inline_keyboard?.flat().filter(b=>b.icon_custom_emoji_id).length||0)
  if(result?.message_id){
   Promise.resolve().then(()=>bot.editMessageMedia(
    {type:'animation',media:'attach://'+asset,caption},
    {chat_id:uid,message_id:result.message_id,reply_markup:JSON.stringify(markup)}
   )).then(msg=>{
    if(msg?.animation?.file_id)animations.set(bot,msg.animation.file_id)
   }).catch(e=>console.warn('CV_RADAR_MEDIA_SKIPPED',status(e)))
  }
  return result
 }
 if(bot.sendAnimation){
  try{
   const result=await bot.sendAnimation(uid,file||asset,{caption,reply_markup:markup},file?undefined:{filename:'radar.gif',contentType:'image/gif'})
   if(result?.animation?.file_id)animations.set(bot,result.animation.file_id)
   console.info('CV_RADAR_SENT animation',result?.reply_markup?.inline_keyboard?.flat().filter(b=>b.icon_custom_emoji_id).length||0)
   return result
  }catch(e){
   if(status(e)===429)await pause(e)
   else if(status(e)===400){
    animations.delete(bot)
    if(!canEdit&&animated){
     try{return await bot.sendAnimation(uid,asset,{caption,reply_markup:keyboard(false)},{filename:'radar.gif',contentType:'image/gif'})}
     catch(err){if(status(err)===429)await pause(err)}
    }
   }
   console.warn('CV_RADAR_FALLBACK',status(e))
  }
 }
 return withLimitRetry(()=>bot.sendMessage(uid,caption,{reply_markup:keyboard(false)}))
}
function mask(v){return String(v).replace(/\b\d{11}(\d{4})\b/g,'•••• •••• ••• $1')}
module.exports={details,list,mask,withLimitRetry}
