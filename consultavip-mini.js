'use strict'
const crypto=require('node:crypto')
const path=require('node:path')
const radar=require('./consultavip-radar')
const route='/consulta-vip/radar'
let appApi
function user(raw,token){
 if(typeof raw!=='string'||!raw||raw.length>8192||!token)return
 const params=new URLSearchParams(raw),hash=params.get('hash')
 if(!/^[0-9a-f]{64}$/.test(hash)||new Set(params.keys()).size!==[...params].length)return
 params.delete('hash')
 params.sort()
 const secret=crypto.createHmac('sha256','WebAppData').update(token).digest()
 const check=crypto.createHmac('sha256',secret).update([...params].map(([k,v])=>k+'='+v).join('\n')).digest()
 if(!crypto.timingSafeEqual(check,Buffer.from(hash,'hex')))return
 const age=Date.now()/1000-Number(params.get('auth_date'))
 if(!Number.isFinite(age)||age< -30||age>1800)return
 try{const u=JSON.parse(params.get('user'));if(Number.isSafeInteger(u.id)&&u.id>0)return {id:u.id,first_name:String(u.first_name||'Cliente')}}catch{}
}
function fail(message){throw Object.assign(new Error(message),{client:true})}
function bind(d,commands,execute){
 const tickets=new Map()
 const clear=setInterval(()=>{for(const [k,v] of tickets)if(v.until<Date.now())tickets.delete(k)},60000)
 clear.unref()
 async function api(u,b){
  const uid=String(u.id),chat={type:'private',id:u.id}
  if(b.action==='status'){
   if(!Number.isSafeInteger(b.id))fail('Consulta inválida.')
   const r=await d.get('SELECT status,resultado FROM consulta_dhru_execucoes WHERE id=? AND cliente_jid=?',[b.id,'cvtg:'+uid])
   if(!r)fail('Consulta indisponível.')
   return {status:r.status,result:r.status==='CONCLUIDA'?d.format(r.resultado||'')||'Confira a resposta no Telegram.':''}
  }
  if(d.status(await d.license(uid,chat))!=='ATIVA')fail('Ative seu plano no bot para consultar.')
  const rows=radar.services(await commands())
  if(b.action==='menu')return {rows:rows.map(c=>({id:c.id,key:Number(c.servico_id),title:radar.details(c).title}))}
  if(!Number.isSafeInteger(b.id))fail('Serviço inválido.')
  const c=rows.find(r=>r.id===b.id)
  if(!c)fail('Serviço indisponível. Abra o menu novamente.')
  const p=await d.product(c.servico_id)
  if(!p?.product_uuid)fail('Serviço temporariamente indisponível.')
  const fields=d.fields(p)
  if(!fields.length)fail('Serviço sem campos configurados.')
  const fingerprint=JSON.stringify([c.servico_id,p.product_uuid,fields])
  if(b.action==='fields')return {fields:fields.map(f=>({label:d.fieldLabel?.(f.name)||f.name,optional:f.required===false}))}
  if(b.action==='review'){
   if(!Array.isArray(b.values)||b.values.length!==fields.length)fail('Confira os campos.')
   const values=Object.create(null)
   for(const [i,f] of fields.entries()){
    const s=typeof b.values[i]==='string'?b.values[i].trim():''
    if(!s&&f.required===false)continue
    if(!s||s.length>2000||/[\r\n]/.test(s))fail('Confira os dados informados.')
    try{values[f.name]=d.validate(f,s)}catch{fail('Confira o IMEI ou código informado.')}
   }
   if(!Object.keys(values).length)fail('Informe os dados do aparelho.')
   const ticket=crypto.randomBytes(24).toString('hex')
   tickets.set(uid,{ticket,values,until:Date.now()+300000,id:c.id,fingerprint})
   return {ticket,review:fields.map(f=>values[f.name]||'')}
  }
  if(b.action!=='confirm')fail('Ação inválida.')
  const t=tickets.get(uid)
  if(!t||t.ticket!==b.ticket||t.id!==b.id||t.until<=Date.now()||t.fingerprint!==fingerprint)fail('Revisão expirada ou já enviada. Confira o histórico no bot.')
  tickets.delete(uid)
  const out=await execute({chat,from:u},{c,p,fields,values:t.values})
  if(!out?.id)fail('Confira a mensagem no Telegram antes de tentar novamente.')
  return {id:out.id}
 }
 appApi={api,token:()=>d.bot()?.token}
 return api
}
function mount(app){
 app.get(route,(req,res)=>res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'self' https://telegram.org; connect-src 'self'; base-uri 'none'; form-action 'none'"}).sendFile(path.join(__dirname,'vip-mini.html')))
 app.get(route+'/app.js',(req,res)=>res.set('Cache-Control','no-store').sendFile(path.join(__dirname,'vip-mini.js')))
 app.post(route+'/api',async(req,res)=>{
  res.set('Cache-Control','no-store')
  try{
   const u=user(req.body?.initData,appApi?.token())
   if(!u)return res.status(401).json({error:'Abra o Radar pelo botão do Consulta VIP no Telegram.'})
   res.json(await appApi.api(u,req.body))
  }catch(e){
   if(!e.client)console.warn('CV_MINI_ERROR',e.code||'internal')
   res.status(e.client?400:503).json({error:e.client?e.message:'Falha de conexão. Confira o histórico no Telegram.'})
  }
 })
}
function launch(bot){
 if(!bot?.token)return null
 const base=process.env.RENDER_EXTERNAL_URL||'https://pixgonovo.onrender.com'
 if(!base.startsWith('https://'))return null
 return {text:'📡 Radar 1 · Menu animado',web_app:{url:new URL(route,base).href},style:'primary'}
}
function verifyMenu(result,button){
 if(!button)return
 const found=result?.reply_markup?.inline_keyboard?.flat().some(b=>b.web_app?.url===button.web_app.url)
 console.info('CV_MINI_MENU',found?'confirmed':'unverified')
}
module.exports={bind,mount,user,route,launch,verifyMenu}
