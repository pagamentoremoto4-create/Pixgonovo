'use strict'
const fs=require('node:fs'),path=require('node:path')
const primary=id=>/^[1-9]\d*$/.test(String(id))&&Number(id)<2**52
const actions=new Set(['menu_esim','menu_servicos','hero_sms_apps','menu_assinatura_premium','menu_historico','menu_conta','menu_cadastrar_pix','menu_pagar','menu_suporte','menu_vincular_whatsapp','esim_after_list_0','admin_inicio'])
let clip
function movie(){
 if(!clip){
  const html=fs.readFileSync(path.join(__dirname,'neon-bot1.html'),'utf8')
  clip=Buffer.from(html.split('const movie="data:video/mp4;base64,')[1].split('"')[0],'base64')
 }
 return clip
}
module.exports=function install(app,admin,token,bot,api){
 const retired=(_,res)=>res.status(410).send('Volte à conversa e envie /menu.')
 app.get('/bot1/neon',retired)
 for(const p of ['/bot1/neon','/bot1/neon/open'])app.post(p,retired)
 const owner=id=>String(id)===String(admin)
 let fileId
 async function customer(id){
  const c=await api.customer(id)
  return c&&String(c.telegram_id)===String(id)&&c.status==='ATIVA'?c:null
 }
 async function render(id,c,account=false){
  let icons={},panel={}
  try{await api.prepare();const config=JSON.parse(await api.getConfig('central_nitro_emojis_v1','{}'));icons=config.ids||{};if(config.enabled)panel=config.panel||{}}catch{}
  const name=String(c.nome||'Cliente').trim().split(/\s/)[0].slice(0,28).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  const money=Number(c.saldo||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
  const clientId=String(c.id||id)
  const text=account?'👤 MINHA CONTA\n\nOlá, '+name+'!\nID  <code>'+id+'</code>   •   Saldo  '+money:
   'Olá, <b>'+name+'</b>! 👋\n🆔 ID do cliente · <code>'+clientId+'</code>\n💰 Saldo · <b>'+money+'</b>'
  function keyboard(simple){
   function b(label,action,key,fallback,emoji,style='primary'){
    const callback_data='nitro:'+action
    if(simple)return {text:fallback+' '+label,callback_data}
    const symbol={menu_esim:'phone',hero_sms_apps:'sms',menu_assinatura_premium:'crown',menu_servicos:'key',account:'user',menu_historico:'orders',menu_suporte:'headset',esim_after_list_0:'chip',admin_inicio:'shield',home:'back',menu_pagar:'wallet',menu_conta:'user'}[action]
    if(symbol&&panel[symbol])return {text:label,callback_data,style,icon_custom_emoji_id:panel[symbol]}
    const btn=api.button(label,callback_data,style,'TG_ICON_'+key,fallback)
    if(!btn.icon_custom_emoji_id&&icons[emoji])return {...btn,text:label,icon_custom_emoji_id:icons[emoji]}
    return btn
   }
   const rows=account?[
    [b('Adicionar saldo','menu_pagar','PAGAR','💳','pix','success')],
    [b('Cadastrar Pix','menu_cadastrar_pix','PIX','💠','pix'),b('Vincular WhatsApp','menu_vincular_whatsapp','WHATSAPP','📲','bell')],
    [b('Dados da conta','menu_conta','CARTEIRA','👤','gear')],
    [b('Voltar','home','VOLTAR','↩️','rocket')]
   ]:[
    [b('Comprar eSIM','menu_esim','ESIM','📲','cart','success')],
    [b('Receber SMS','hero_sms_apps','WHATSAPP_SMS','💬','bell')],
    [b('Assinaturas Premium','menu_assinatura_premium','PREMIUM','👑','rocket')],
    [b('Desbloqueio em geral','menu_servicos','SERVICOS','⚙️','gear')],
    [b('Minha conta','account','CARTEIRA','👤','pix')],
    [b('Meus pedidos','menu_historico','PEDIDOS','📦','box')],
    [b('Suporte','menu_suporte','SUPORTE','🎧','horn')],
    [b('Meus eSIMs','esim_after_list_0','ESIM','📱','box','success')],
   ]
   if(!account&&owner(id))rows.push([b('Administração','admin_inicio','ADMIN','🔐','gear','danger')])
   return {inline_keyboard:rows.flat().map(button=>[button])}
  }
  async function send(simple){
   const reply_markup=keyboard(simple)
   if(account)return bot().sendMessage(id,text,{parse_mode:'HTML',reply_markup})
   const result=await bot().sendAnimation(id,fileId||Buffer.from(movie()),{caption:text,parse_mode:'HTML',reply_markup},{filename:'Nitro.mp4',contentType:'video/mp4'})
   if(result?.animation?.file_id)fileId=result.animation.file_id
   return result
  }
  try{await send(false)}catch(e){
   if(e.response?.body?.error_code!==400)throw e
   fileId=null
   try{await send(true)}catch(err){
    if(err.response?.body?.error_code!==400)throw err
    await bot().sendMessage(id,text,{parse_mode:'HTML',reply_markup:keyboard(true)})
   }
  }
  return true
 }
 async function home(id){
  if(!primary(id))return false
  const c=await customer(id)
  if(!c)return false
  return render(id,c)
 }
 async function navigate(id,action){
  const c=await customer(id)
  if(!c)return bot().sendMessage(id,'Envie /start para abrir seu cadastro.')
  if(action==='admin_inicio'&&!owner(id))return
  if(actions.has(action))return api.open(action,Number(id),c)
  if(await api.access(id))await render(id,c,action==='account')
 }
 return {home,
  async command(msg){
   const id=msg?.from?.id
   if(!primary(id)||msg.chat?.type!=='private'||String(msg.chat.id)!==String(id))return false
   if(!['/novo','/preview','/antigo','/meumenu','/padrao'].includes(String(msg.text||'').trim().toLowerCase()))return false
   await navigate(id,'home')
   return true
  },
  async callback(q){
   if(!/^(nitro|ouro):/.test(q.data||'')||!primary(q.from?.id))return false
   await bot().answerCallbackQuery(q.id).catch(()=>{})
   if(q.message?.chat?.type==='private'&&String(q.message.chat.id)===String(q.from.id))await navigate(q.from.id,q.data.split(':')[1])
   return true
  }
 }
}
