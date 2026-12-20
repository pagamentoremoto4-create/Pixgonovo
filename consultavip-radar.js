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
async function list(bot,d,uid,commands,page){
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
   const id=custom&&icons.get('TG_ICON_CV_'+command(c).toUpperCase())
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
 if(bot.sendAnimation){
  const send=custom=>bot.sendAnimation(uid,path.join(__dirname,'vip-radar.gif'),{caption,reply_markup:keyboard(custom)},{filename:'radar.gif',contentType:'image/gif'})
  for(const custom of [true,false]){
   try{return await send(custom)}catch(e){if((e.response?.statusCode||e.response?.body?.error_code)!==400)throw e}
  }
 }
 return bot.sendMessage(uid,caption,{reply_markup:keyboard(false)})
}
function mask(v){return String(v).replace(/\b\d{11}(\d{4})\b/g,'•••• •••• ••• $1')}
module.exports={details,list,mask}
