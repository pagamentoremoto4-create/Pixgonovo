'use strict'
const fs=require('node:fs'),path=require('node:path')
const primary=id=>/^[1-9]\d*$/.test(String(id))&&Number(id)<2**52
const actions=new Set(['menu_esim','menu_servicos','hero_sms_apps','menu_assinatura_premium','menu_historico','menu_conta','menu_cadastrar_pix','menu_pagar','menu_suporte','menu_vincular_whatsapp','esim_after_list_0','admin_inicio'])
const {AsyncLocalStorage}=require('node:async_hooks')
const menuScope=new AsyncLocalStorage()
const wrapped=new WeakSet()
function bindMenus(client){
 if(wrapped.has(client))return
 const original=client.sendMessage
 client.sendMessage=async function(id,text,options){
  const ctx=menuScope.getStore()
  const rows=options?.reply_markup?.inline_keyboard
  if(ctx&&!ctx.used&&String(ctx.id)===String(id)&&Array.isArray(rows)&&rows.length&&
     typeof text==='string'&&text.length<=950&&!options.entities&&!options.reply_markup.force_reply){
   ctx.used=true
   const inline_keyboard=rows.map(row=>row.map(btn=>
    /voltar/i.test(btn.text)&&btn.callback_data?{...btn,callback_data:'nitro:home'}:btn))
   if(await editPanel(client,id,ctx.msg,text,{parse_mode:options.parse_mode,reply_markup:{inline_keyboard}}))return ctx.msg
  }
  return original.apply(this,arguments)
 }
 wrapped.add(client)
}
async function editPanel(client,id,msg,caption,opts){
 if(!msg?.animation||!msg.message_id||caption.length>1024)return false
 try{
  await client.editMessageCaption(caption,{...opts,chat_id:id,message_id:msg.message_id})
  return true
 }catch(e){return /message is not modified/i.test(e.message||'')}
}
let clip
function movie(){
 if(!clip){
  const html=fs.readFileSync(path.join(__dirname,'neon-bot1.html'),'utf8')
  clip=Buffer.from(html.split('const movie="data:video/mp4;base64,')[1].split('"')[0],'base64')
 }
 return clip
}
const startEmoji={menu_esim:'📶',hero_sms_apps:'✉️',menu_assinatura_premium:'👑',menu_servicos:'🔑',account:'👛',menu_historico:'🛍️',menu_suporte:'🎧',admin_inicio:'🛡️'}
function startSticker(index){
 const art=require('./menu-art')
 const doc=art.render(['phone','sms','crown','key','user','orders','headset','shield'][index])
 const layer=doc.layers[0]
 const prop=k=>({a:0,k})
 function shape(points,hex){
  const v=points.map(([x,y])=>[(x-32)*8,(y-32)*8]),z=v.map(()=>[0,0])
  return {ty:'gr',it:[{ty:'sh',ks:prop({v,i:z,o:z,c:true})},
   {ty:'fl',c:prop(hex.match(/../g).map(x=>parseInt(x,16)/255).concat(1)),o:prop(100),r:1},
   {ty:'tr',p:prop([0,0]),a:prop([0,0]),s:prop([100,100]),r:prop(0),o:prop(100)}]}
 }
 const box=(x,y,w,h,c)=>shape([[x,y],[x+w,y],[x+w,y+h],[x,y+h]],c)
 if(index===0)layer.shapes=[0,1,2,3].map(i=>box(6+14*i,42-11*i,10,12+11*i,i===3?'ffdf76':'ffffff'))
 if(index===1)layer.shapes=[shape([[6,18],[32,38],[58,18],[58,24],[32,44],[6,24]],'276abe'),box(6,14,52,36,'ffffff')]
 if(index===4)layer.shapes=[box(37,29,22,13,'ffcf5a'),box(7,18,48,34,'ff76aa'),shape([[8,19],[44,8],[44,19]],'ffffff')]
 if(index===5)layer.shapes=[box(25,34,33,22,'ffcf5a'),box(31,24,4,12,'ffffff'),box(48,24,4,12,'ffffff'),box(31,23,21,4,'ffffff'),box(6,20,30,31,'ff76aa'),box(12,10,4,11,'ffffff'),box(26,10,4,11,'ffffff'),box(12,8,18,4,'ffffff')]
 if([0,1,4,5].includes(index))layer.ks.s=art.render('crown').layers[0].ks.s
 return require('node:zlib').gzipSync(JSON.stringify(doc))
}
async function loadStartIcons(client,admin){
 const name='PixGoMenu_v1_by_'+(await client.getMe()).username
 let set
 try{set=await client.getStickerSet(name)}catch(e){
  if(!/STICKERSET_INVALID|sticker set not found/i.test(e.response?.body?.description||''))throw e
  const formData={name,user_id:String(admin),title:'PixGo • Menu',sticker_type:'custom_emoji'}
  formData.stickers=JSON.stringify(Object.values(startEmoji).map((emoji,i)=>{
   const field='menu'+i
   formData[field]={value:startSticker(i),options:{filename:field+'.tgs',contentType:'application/x-tgsticker'}}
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
 console.log('PIXGO_MENU animated 8/8')
 return ids
}
module.exports=function install(app,admin,token,bot,api){
 const retired=(_,res)=>res.status(410).send('Volte à conversa e envie /menu.')
 app.get('/bot1/neon',retired)
 for(const p of ['/bot1/neon','/bot1/neon/open'])app.post(p,retired)
 const owner=id=>String(id)===String(admin)
 let fileId,startIds={},loading=false
 function prepareStart(){
  if(loading||startIds.account)return
  loading=true
  Promise.resolve().then(()=>loadStartIcons(bot(),admin)).then(ids=>{startIds=ids}).catch(e=>{
   console.warn('PIXGO_MENU fallback',String(e.response?.body?.description||e.name).slice(0,120))
   setTimeout(()=>{loading=false},60000).unref()
  })
 }
 setTimeout(prepareStart,10000).unref()

 async function customer(id){
  const c=await api.customer(id)
  return c&&String(c.telegram_id)===String(id)&&c.status==='ATIVA'?c:null
 }
 async function render(id,c,account=false,msg){
  let icons={},panel={}
  try{await api.prepare();const config=JSON.parse(await api.getConfig('central_nitro_emojis_v1','{}'));icons=config.ids||{};if(config.enabled)panel=config.panel||{}}catch{}
  const name=String(c.nome||'Cliente').trim().split(/\s/)[0].slice(0,28).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  const money=Number(c.saldo||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
  const clientId=String(id)
  const text=account?'👤 MINHA CONTA\n\nOlá, '+name+'!\nID  <code>'+id+'</code>   •   Saldo  '+money:
   '<b>Menu inicial</b> · Escolha uma opção\nOlá, <b>'+name+'</b>! 👋\n🆔 ID do cliente · <code>'+clientId+'</code>\n💰 Saldo · <b>'+money+'</b>'
  if(!account)prepareStart()
  function keyboard(simple){
   function b(label,action,key,fallback,emoji,style='primary'){
    const callback_data='nitro:'+action
    if(!account)fallback=startEmoji[action]||fallback
    if(simple)return {text:fallback+' '+label,callback_data,style}
    if(!account&&startIds[action])return {text:label,callback_data,style,icon_custom_emoji_id:startIds[action]}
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
    [b('Assinatura Premium','menu_assinatura_premium','PREMIUM','👑','rocket')],
    [b('Desbloqueios','menu_servicos','SERVICOS','⚙️','gear')],
    [b('Minha conta','account','CARTEIRA','👤','pix')],
    [b('Meus pedidos','menu_historico','PEDIDOS','📦','box')],
    [b('Suporte','menu_suporte','SUPORTE','🎧','horn')],
   ]
   if(!account)rows.push([{text:'📢 Canal Oficial • Ofertas',url:'https://t.me/CentralUnlockerupdates',...(simple?{}:{style:'success'})}])
   if(!account&&owner(id))rows.push([b('Administração','admin_inicio','ADMIN','🔐','gear','danger')])
   return {inline_keyboard:rows.flat().map(button=>[button])}
  }
  async function send(simple){
   const reply_markup=keyboard(simple)
   if(await editPanel(bot(),id,msg,text,{parse_mode:'HTML',reply_markup}))return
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
 async function orders(id,c,action,msg){
  const button=(text,data)=>({text,callback_data:'nitro:'+data})
  const send=async(text,inline_keyboard)=>{
   const opts={reply_markup:{inline_keyboard}}
   if(!await editPanel(bot(),id,msg,text,opts))return bot().sendMessage(id,text,opts)
  }
  const back=[button('⬅️ Meus pedidos','menu_historico')]
  const home=[button('🏠 Menu principal','home')]
  const titles={unlock:'Desbloqueios',premium:'Assinaturas Premium',other:'Outros serviços',all:'Histórico de serviços'}
  const match=/^orders_(unlock|premium|other|all)_(\d{1,7})$/.exec(action)
  if(!match)return send('📦 Meus pedidos\n\nEscolha uma categoria para consultar suas compras.',[
   [button('📱 Meus eSIMs','esim_after_list_0'),{text:'💬 Meus SMS',callback_data:'hero_sms_orders'}],
   [button('🔑 Desbloqueios','orders_unlock_0')],
   [button('👑 Assinaturas Premium','orders_premium_0')],
   [button('🛠 Outros serviços','orders_other_0')],
   [button('📋 Histórico de serviços','orders_all_0')],home])
  const kind=match[1],page=Number(match[2]),size=8
  let rows
  try{
   rows=await readOrders(c.id,kind,page*size,size+1)
  }catch{
   return send('Histórico temporariamente indisponível.',[[button('📋 Últimos pedidos','recent')],back,home])
  }
  const keys=[],lines=[titles[kind]+' · Página '+(page+1)]
  for(const p of rows.slice(0,size)){
   lines.push('#'+p.id+' · '+String(p.servico_nome||'Serviço').slice(0,120)+'\n'+String(p.status||'').slice(0,40)+' · '+Number(p.valor||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}))
   if(p.status==='FINALIZADO'&&['GGSOMA','RENQIS'].includes(p.api_provider))keys.push([{text:'📦 Ver entrega #'+p.id,callback_data:'prem_delivery_'+p.id}])
  }
  if(!rows.length)lines.push('Nenhum pedido encontrado nesta categoria.')
  const nav=[]
  if(page)nav.push(button('⬅️ Anterior','orders_'+kind+'_'+(page-1)))
  if(rows.length>size)nav.push(button('Próxima ➡️','orders_'+kind+'_'+(page+1)))
  if(nav.length)keys.push(nav)
  return send(lines.join('\n\n'),[...keys,back,home])
 }
 async function navigate(id,action,msg){
  const c=await customer(id)
  if(!c)return bot().sendMessage(id,'Envie /start para abrir seu cadastro.')
  if(action==='admin_inicio'&&!owner(id))return
  if(action==='menu_historico'||action.startsWith('orders_')){
   if(await api.access(id))return orders(id,c,action,msg)
   return
  }
  if(action==='recent')return api.open('menu_historico',Number(id),c)
  if(msg?.animation&&['menu_esim','menu_servicos','hero_sms_apps','menu_assinatura_premium','menu_suporte'].includes(action)){
   bindMenus(bot())
   const ctx={id,msg,used:false}
   try{return await menuScope.run(ctx,()=>api.open(action,Number(id),c))}
   finally{ctx.used=true}
  }
  if(actions.has(action))return api.open(action,Number(id),c)
  if(await api.access(id))await render(id,c,action==='account',msg)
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
   if(q.message?.chat?.type==='private'&&String(q.message.chat.id)===String(q.from.id))await navigate(q.from.id,q.data.split(':')[1],q.message)
   return true
  }
 }
}

function readOrders(customerId,kind,offset,limit){
 const sqlite=require('sqlite3')
 const file=process.env.DB_PATH||path.join(process.env.DATA_DIR||(fs.existsSync('/data')?'/data':__dirname),'database.db')
 const sql=`WITH history AS (
  SELECT p.id,p.servico_nome,p.status,p.valor,s.api_provider,
   lower(coalesce(s.categoria,'')||' '||coalesce(p.servico_nome,'')) AS label
  FROM pedidos p LEFT JOIN servicos_catalogo s ON s.id=p.servico_id
  WHERE p.revenda_id=?
 ), categorized AS (
  SELECT *,CASE
   WHEN api_provider IN ('GGSOMA','RENQIS') OR label LIKE '%assinatura%' OR label LIKE '%premium%' THEN 'premium'
   WHEN label LIKE '%desbloque%' OR label LIKE '%unlock%' OR label LIKE '%blacklist%' THEN 'unlock'
   ELSE 'other' END AS kind FROM history
 )
 SELECT * FROM categorized WHERE ?='all' OR kind=? ORDER BY id DESC LIMIT ? OFFSET ?`
 return new Promise((resolve,reject)=>{
  const db=new sqlite.Database(file,sqlite.OPEN_READONLY,error=>{
   if(error)return reject(error)
   db.all(sql,[customerId,kind,kind,limit,offset],(err,rows)=>{
    db.close()
    if(err)reject(err)
    else resolve(rows)
   })
  })
 })
}
