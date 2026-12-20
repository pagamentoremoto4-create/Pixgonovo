'use strict'
const {randomBytes}=require('node:crypto')
const {keys,labels,themes,sizes,titles,loadStartIcons}=require('./menu-library')
const svg=require('./menu-preview')
const config='bot1_menu_choices_v1',path='/admin/icones-bot1'
const valid=n=>typeof n==='string'&&/^[0-8]$/.test(n)
const emojiId=id=>typeof id==='string'&&/^[1-9]\d{4,19}$/.test(id)
const preset=(n,t,s)=>valid(n)&&Object.hasOwn(themes,t)&&Object.hasOwn(sizes,s)
const defaults=i=>({n:String(i),theme:'gold',size:'large'})
const describe=c=>c.custom?'Telegram · '+c.id:titles[c.n]+' · '+themes[c.theme]+' · '+sizes[c.size]
const button=(text,data,id)=>({text,callback_data:'cuico:'+data,...(id?{icon_custom_emoji_id:id}:{})})
const token=()=>randomBytes(12).toString('hex')
const order=[0,1,2,3,4,5,6,8,7]
module.exports=function({admin,bot,getConfig,setConfig}){
 const csrf=token(),packs=new Map(),drafts=new Map()
 let queue=Promise.resolve(),prompt
 const read=async()=>JSON.parse(await getConfig(config,'{}'))
 const owner=(user,chat)=>chat?.type==='private'&&user?.id===chat.id&&String(user.id)===String(admin)
 function draft(i,c,source){
  const nonce=token()
  if(drafts.size>=100)drafts.delete(drafts.keys().next().value)
  drafts.set(nonce,{i,c,source,until:Date.now()+600000})
  return nonce
 }
 async function resolve(c){
  if(c.custom){
   if(!emojiId(c.id))throw Error('id')
   const rows=await bot()._request('getCustomEmojiStickers',{form:{custom_emoji_ids:JSON.stringify([c.id])}})
   if(!rows.some(x=>x.custom_emoji_id===c.id))throw Error('unavailable')
   return c
  }
  if(!preset(c.n,c.theme,c.size))throw Error('preset')
  const name=c.theme+c.size
  if(!packs.has(name))packs.set(name,loadStartIcons(bot(),admin,c.theme,c.size).catch(e=>{packs.delete(name);throw e}))
  return {...c,id:(await packs.get(name))[keys[c.n]]}
 }
 async function save(nonce,source){
  const d=drafts.get(nonce)
  if(!d||d.source!==source||Date.now()>d.until)throw Error('expired')
  drafts.delete(nonce)
  const choice=d.c?await resolve(d.c):null
  const job=queue.then(async()=>{
   const values=await read()
   if(d.i==='all')return setConfig(config,'{}')
   if(!valid(d.i))throw Error('target')
   if(choice)values[keys[d.i]]=choice
   else delete values[keys[d.i]]
   await setConfig(config,JSON.stringify(values))
  })
  queue=job.catch(()=>{})
  return job
 }
 const send=(text,rows)=>bot().sendMessage(admin,text,{reply_markup:{inline_keyboard:rows}})
 const back=[button('⬅️ Ícones','list')]
 async function list(note=''){
  const values=await read()
  return send(note+'🎨 Personalizar ícones\n\nEscolha o botão que deseja alterar.',[
   ...order.map(i=>[button(labels[i],'pick:'+i,values[keys[i]]?.id)]),
   [button('Restaurar todos · Gold ampliado','reset')],[{text:'⬅️ Administração',callback_data:'admin_inicio'}]])
 }
 async function pick(i,n,t,s){
  const saved=(await read())[keys[i]]||defaults(i)
  if(n===undefined)({n,theme:t,size:s}=saved.custom?defaults(i):saved)
  if(!preset(n,t,s))return list()
  const mark=(a,b)=>a===b?'✓ ':''
  const opt=(j,u,v)=>['pick',i,j,u,v].join(':')
  const rows=[]
  for(let k=0;k<9;k+=3)rows.push(titles.slice(k,k+3).map((title,j)=>button(mark(n,String(j+k))+title,opt(j+k,t,s))))
  for(const [group,isTheme] of [[themes,true],[sizes,false]])rows.push(Object.entries(group).map(([id,title])=>button(mark(isTheme?t:s,id)+title,isTheme?opt(n,id,s):opt(n,t,id))))
  return send(labels[i]+'\nAtual · '+describe(saved)+'\n\nEscolha o desenho, a cor e o tamanho.',[
   ...rows,[button('👁 Ver prévia',['preview',i,n,t,s].join(':'))],
   [button('Enviar meu emoji','own:'+i),button('Restaurar','default:'+i)],back])
 }
 async function confirmation(i,c){
  const value=await resolve(c||defaults(i))
  return send('Prévia · '+labels[i]+'\n'+describe(value)+'\nO botão abaixo é uma amostra.',[
   [button(labels[i],'sample',value.id)],[button(c?'Salvar ícone':'Restaurar Gold ampliado','save:'+draft(i,c,'tg'))],
   [button('Editar','pick:'+i)],back])
 }
 const failure=()=>send('Não foi possível concluir. Confira o emoji ou abra uma nova prévia. Nenhum outro botão foi alterado.',[back])
 async function callback(q){
  if(!String(q.data||'').startsWith('cuico:'))return false
  const ok=owner(q.from,q.message?.chat)
  await bot().answerCallbackQuery(q.id,{text:ok?'':'Acesso restrito'}).catch(()=>{})
  if(!ok)return true
  const [,op,i,n,t,s]=q.data.split(':')
  try{
   if(op==='sample')return true
   prompt=null
   if(op==='list')await list()
   else if(op==='save'){await save(i,'tg');await list('✅ Salvo. Use /menu para conferir.\n\n')}
   else if(op==='reset')await send('Restaurar os nove ícones Gold ampliados?',[[button('Sim, restaurar','save:'+draft('all',null,'tg'))],back])
   else if(valid(i)){
    if(op==='pick')await pick(i,n,t,s)
    if(op==='preview'&&preset(n,t,s))await confirmation(i,{n,theme:t,size:s})
    if(op==='default')await confirmation(i,null)
    if(op==='own'){
     const m=await bot().sendMessage(admin,'Responda a esta mensagem com um emoji personalizado do Telegram ou o ID numérico dele. Use /icones para cancelar.',{reply_markup:{force_reply:true}})
     prompt={i,id:m.message_id,until:Date.now()+600000}
    }
   }
  }catch{await failure()}
  return true
 }
 async function command(m){
  if(!owner(m?.from,m?.chat))return false
  if(/^\/icones(?:@\w+)?$/i.test(m.text||'')){prompt=null;await list();return true}
  if(!prompt||!prompt.id||m.reply_to_message?.message_id!==prompt.id)return false
  const {i,until}=prompt
  const id=m.entities?.find(e=>e.type==='custom_emoji')?.custom_emoji_id||m.sticker?.custom_emoji_id||String(m.text||'').trim()
  try{
   if(until<Date.now())throw Error('expired')
   await confirmation(i,{custom:true,id})
   prompt=null
  }catch{await failure()}
  return true
 }
 function mount(app,page){
  const hidden=(key,v)=>'<input type="hidden" name="'+key+'" value="'+v+'">'
  const form=(op,body)=>'<form method="post" action="'+path+'">'+hidden('csrf',csrf)+hidden('op',op)+body+'</form>'
  const wrap=body=>page('Ícones do Bot 1','<div class="topbar"><h1>Ícones do Bot 1</h1><a class="btn" href="/admin">Painel</a></div>'+body)
  const cancel='<a class="btn" href="'+path+'">Cancelar</a>'
  const confirm=(i,c,html)=>wrap('<div class="card"><h2>Prévia</h2>'+html+
   form('save',hidden('nonce',draft(i,c,'web'))+'<button class="btn">Confirmar e salvar</button> '+cancel)+'</div>')
  const show=c=>c.custom?'Emoji do Telegram':svg(keys[c.n],c.theme,c.size)
  const error=res=>res.status(400).send(wrap('<div class="card">Não foi possível aplicar a escolha. Verifique o ID ou gere uma nova prévia. '+cancel+'</div>'))
  app.get(path,async(req,res)=>{
   res.set('Cache-Control','no-store')
   try{
    const values=await read()
    const i=req.query.i
    if(valid(i)){
     const old=values[keys[i]]||defaults(i),c=old.custom?defaults(i):old
     const options=(group,field,current)=>'<select name="'+field+'">'+Object.entries(group).map(([k,v])=>'<option value="'+k+'" '+(k===current?'selected':'')+'>'+v+'</option>').join('')+'</select>'
     const grid=titles.map((title,k)=>'<label style="display:flex;gap:6px;align-items:center;padding:9px;background:#172332;color:white;border-radius:10px;cursor:pointer"><input style="width:auto" type="radio" name="n" value="'+k+'" '+(c.n===String(k)?'checked':'')+'>'+svg(keys[k],c.theme,c.size)+title+'</label>').join('')
     return res.send(wrap('<div class="card"><h2>'+labels[i]+'</h2><p>Atual · '+describe(old)+'</p>'+
      form('preview',hidden('i',i)+'<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(158px,1fr));gap:8px">'+grid+'</div><p>Estilo '+options(themes,'theme',c.theme)+' Tamanho '+options(sizes,'size',c.size)+'</p><button class="btn">Ver prévia</button> '+cancel)+
      '</div><div class="card"><h2>Emoji personalizado do Telegram</h2><p>Para visualizar a animação de um emoji próprio, envie-o pelo comando /icones no bot. O tamanho dele é definido pelo arquivo original.</p>'+
      form('custom',hidden('i',i)+'<input name="id" inputmode="numeric" required pattern="[0-9]{5,20}" placeholder="ID do emoji"><button class="btn">Verificar ID</button>')+
      '</div>'+form('reset',hidden('i',i)+'<button class="btn">Restaurar este botão</button>')))
    }
    const cards=order.map(j=>{
     const c=values[keys[j]]||defaults(j)
     return '<a href="'+path+'?i='+j+'" class="card" style="display:flex;align-items:center;gap:14px;color:inherit;text-decoration:none;margin:0"><span style="background:#172332;padding:7px;border-radius:12px;color:white">'+show(c)+'</span><span style="flex:1"><b>'+labels[j]+'</b><br><small>'+describe(c)+'</small></span>Editar ›</a>'
    })
    res.send(wrap('<p>'+(req.query.saved==='1'?'✅ Alterações salvas. ':'')+'As alterações aparecem ao abrir o menu novamente. Use /menu no Telegram.</p><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));gap:12px">'+cards.join('')+'</div><br>'+form('reset',hidden('i','all')+'<button class="btn">Restaurar todos os ícones</button>')))
   }catch{error(res)}
  })
  app.post(path,async(req,res)=>{
   res.set('Cache-Control','no-store')
   if(req.body?.csrf!==csrf)return res.sendStatus(403)
   const {op,i,n,theme,size,id,nonce}=req.body
   try{
    if(op==='save'){await save(nonce,'web');return res.redirect(303,path+'?saved=1')}
    if(op==='reset'&&i==='all')return res.send(confirm(i,null,'<p>Restaurar os nove ícones Gold ampliados?</p>'))
    if(!valid(i))return error(res)
    let c
    if(op==='preview'&&preset(n,theme,size))c={n,theme,size}
    else if(op==='custom'&&emojiId(id))c=await resolve({custom:true,id})
    else if(op==='reset')c=null
    else return error(res)
    const value=c||defaults(i)
    res.send(confirm(i,c,'<div style="display:flex;align-items:center;gap:10px;background:#23374a;padding:12px;border-radius:10px;color:white">'+show(value)+' '+labels[i]+'</div><p>'+describe(value)+'</p>'))
   }catch{error(res)}
  })
 }
 return {mount,command,callback}
}
