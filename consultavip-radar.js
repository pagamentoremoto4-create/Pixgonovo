'use strict'
const path=require('node:path')
const info={
 450:['☁️','iCloud ON/OFF','Verifica o Buscar iPhone e o modo perdido do iCloud.','SERVICOS'],
 676:['🟠','Mi Account ON/OFF','Verifica se o bloqueio Mi está ativo.','WHATSAPP_SMS'],
 457:['🔄','IMEI ↔ Serial','Converte IMEI em número de série ou o inverso.','PEDIDOS'],
 479:['🛡️','Restrição IMEI','Consulta a lista mundial de bloqueios da GSMA.','ADMIN'],
 1180:['🔒','Operadora e Garantia','Consulta operadora, garantia, Buscar iPhone e bloqueio de SIM.','ESIM'],
 462:['📶','T-Mobile USA','Verifica bloqueio ou pagamento pendente na T-Mobile dos EUA.','ESIM'],
 451:['🧪','iCloud','Consulta o modo perdido do iCloud.','SERVICOS']
}
function details(c){
 const [icon,sub,description,slot]=info[c.servico_id]||['📱','','','ESIM']
 const name=String(c.nome_exibicao||c.comando).replace(/^\//,'').replace(/^blacklist$/i,'BLACKLIST')
 const mismatch=Number(c.servico_id)===450&&/t[ _-]?mobile/i.test(name)
 const title=name+(sub&&!mismatch?' · '+sub:'')
 return {title,icon,description,slot,mismatch}
}
async function list(bot,d,uid,rows,page){
 const count=Math.max(1,Math.ceil(rows.length/10))
 page=Math.max(0,Math.min(page,count-1))
 const visible=rows.slice(page*10,page*10+10)
 const icons=new Map()
 try{for(const x of await d.all("SELECT chave,valor FROM configs WHERE chave GLOB 'TG_ICON_*'"))if(/^[1-9]\d{0,19}$/.test(x.valor))icons.set(x.chave,String(x.valor))}catch{}
 function keyboard(custom){
  const kb=[]
  const buttons=visible.map(c=>{
   const {title,icon,slot}=details(c)
   const id=custom&&(icons.get('TG_ICON_CV_'+String(c.comando).replace(/^\//,'').toUpperCase())||icons.get('TG_ICON_'+slot))
   return {text:(id?'':icon+' ')+title.slice(0,60),callback_data:'cv44_device_'+c.id,...(id?{icon_custom_emoji_id:id}:{})}
  })
  for(let i=0;i<buttons.length;i+=2)kb.push(buttons.slice(i,i+2))
  const nav=[]
  if(page)nav.push({text:'⬅️ Anterior',callback_data:'cv44_devices_'+(page-1)})
  if(page+1<count)nav.push({text:'Próxima ➡️',callback_data:'cv44_devices_'+(page+1)})
  if(nav.length)kb.push(nav)
  kb.push([{text:'📚 Histórico',callback_data:'cv44_history_0'},{text:'🏠 Menu principal',callback_data:'cv_menu'}])
  return {inline_keyboard:kb}
 }
 const caption=rows.length?'📡 RADAR · CONSULTAS DE APARELHOS\nEscolha o serviço e confira os dados antes de enviar.':'Nenhuma consulta de aparelhos habilitada no momento.'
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
