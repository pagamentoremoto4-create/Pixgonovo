'use strict'
// O menu nativo continua em enviarMenuTelegram e voltarHomeNoMesmoCard.
// Compatibilidade com mensagens antigas, sem abrir Mini App ou selecionar outro tema.
module.exports=function install(app,admin,token,bot,api){
 const primary=id=>Number.isSafeInteger(Number(id))&&Number(id)>0&&Number(id)<2**52
 const route='/bot1/neon'
 const retired=(_,res)=>res.status(410).send('Volte à conversa e envie /menu.')
 app.get(route,retired)
 app.post(route,retired)
 app.post(route+'/open',retired)
 async function back(id){
  const c=await api.customer(id)
  if(!c||String(c.telegram_id)!==String(id)||c.status!=='ATIVA')return bot().sendMessage(id,'Envie /start na conversa.')
  return api.standard(id,c)
 }
 return {
  async home(){return false},
  async command(msg){
   const id=msg?.from?.id
   if(!primary(id)||msg.chat?.type!=='private'||String(msg.chat.id)!==String(id))return false
   if(!['/novo','/preview','/antigo','/meumenu','/padrao'].includes(String(msg.text||'').trim().toLowerCase()))return false
   await back(id)
   return true
  },
  async callback(q){
   if(!/^(nitro|ouro):/.test(q.data||'')||!primary(q.from?.id))return false
   await bot().answerCallbackQuery(q.id).catch(()=>{})
   if(q.message?.chat?.type==='private'&&String(q.message.chat.id)===String(q.from.id))await back(q.from.id)
   return true
  }
 }
}
