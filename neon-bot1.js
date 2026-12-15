'use strict';
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const route='/bot1/neon',url='https://pixgonovo.onrender.com'+route;
const landing=`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Central Unlocker</title><script src="https://telegram.org/js/telegram-web-app.js"></script></head>
<body style="background:#091425;color:#eef6ff;text-align:center;font:16px system-ui;padding:12vh 18px">
<h2>Central Unlocker</h2><p id="status">Abra pelo botão do comando /novo no chat privado do Bot 1.</p>
<form method="post" action="/bot1/neon"><input name="initData" type="hidden"></form>
<script>
const app=window.Telegram?.WebApp;
if(app?.initData){
 document.getElementById('status').textContent='Abrindo a prévia privada…';
 const form=document.forms[0];form.elements.initData.value=app.initData;
 app.ready();app.expand();form.submit();
}
</script></body></html>`;
module.exports=function install(app,admin,token,bot,api){
 const owner=String(admin||'');
 const matches=id=>/^[1-9]\d*$/.test(owner)&&String(id)===owner;
 function authorized(raw){
  if(!token||typeof raw!=='string'||raw.length>16384)return false;
  try{
   const data=new URLSearchParams(raw),hash=data.get('hash');
   if(!/^[a-f0-9]{64}$/.test(hash)||new Set(data.keys()).size!==Array.from(data.keys()).length)return false;
   data.delete('hash');data.sort();
   const check=Array.from(data,([k,v])=>k+'='+v).join('\n');
   const key=crypto.createHmac('sha256','WebAppData').update(token).digest();
   const expected=crypto.createHmac('sha256',key).update(check).digest();
   if(!crypto.timingSafeEqual(expected,Buffer.from(hash,'hex')))return false;
   const age=Date.now()/1000-Number(data.get('auth_date'));
   return age>=-30&&age<=300&&matches(JSON.parse(data.get('user')).id);
  }catch{return false}
 }
 const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex'};
 app.get(route,(_,res)=>res.set(headers).send(landing));
 const key='bot1_menu_'+owner;
 const chosen=async()=>await api.getConfig(key,'standard')==='nitro';
 const sessions=new Map();
 const actions=new Set(['menu_esim','menu_servicos','hero_sms_apps','menu_assinatura_premium','menu_historico','menu_conta','menu_cadastrar_pix','menu_pagar','menu_suporte','menu_vincular_whatsapp','esim_after_list_0','admin_inicio']);
 const customer=async()=>{
  const c=await api.customer(owner);
  return c&&matches(c.telegram_id)?c:null;
 };
 app.post(route,async(req,res)=>{
  res.set(headers);
  if(!authorized(req.body?.initData))return res.status(403).send('Acesso privado. Abra pelo Telegram.');
  try{
   const c=await customer();
   if(!c)return res.status(403).send('Envie /start no Bot 1.');
   const html=fs.readFileSync(path.join(__dirname,'neon-bot1.html'),'utf8');
   const ticket=crypto.randomBytes(32).toString('hex');
   for(const [id,end] of sessions)if(end<Date.now())sessions.delete(id);
   if(sessions.size>=8)sessions.delete(sessions.keys().next().value);
   sessions.set(ticket,Date.now()+300000);
   const name=String(c.nome||'Cliente').trim().split(/\s/)[0].slice(0,20);
   const profile=JSON.stringify({name,balance:Number(c.saldo).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}),ticket}).replace(/</g,'\\u003c');
   return res.send(html.replaceAll('__TELEGRAM_ID__',owner).replace('__PROFILE__',()=>profile));
  }catch{return res.status(503).send('Não foi possível abrir. Use /antigo no chat.')}
 });
 app.post(route+'/open',async(req,res)=>{
  res.set(headers);
  const {ticket,action}=req.body||{};
  if(!actions.has(action)||!(sessions.get(ticket)>Date.now()))return res.status(403).send('Abra o menu novamente.');
  sessions.delete(ticket);
  try{
   const c=await customer();
   if(!c)return res.status(403).send('Conta indisponível.');
   await api.open(action,Number(owner),c);
   return res.send('ok');
  }catch{return res.status(503).send('Confira o chat ou use /antigo.')}
 });
 const send=(text,inline_keyboard)=>bot().sendMessage(owner,text,{reply_markup:{inline_keyboard}});
 const choice={text:'✨ Meu menu',callback_data:'nitro:choose'};
 async function launch(){
  await send('Nitro Premium · Acesso exclusivo do administrador. Serviços e saldo reais. Continue no chat após escolher uma opção.',[[{text:'Abrir Nitro Premium',web_app:{url}}],[choice,{text:'↩ Padrão',callback_data:'nitro:standard'}]]);
 }
 async function choose(){
  const active=await chosen();
  await send('Meu menu · Só você verá a alteração. Escolha o menu para /start e /menu.',[[{text:(active?'':'✓ ')+'Padrão',callback_data:'nitro:standard'}],[{text:(active?'✓ ':'')+'Nitro Premium',callback_data:'nitro:premium'}],[{text:'Voltar ao painel',callback_data:'admin_inicio'}]]);
 }
 async function standard(){
  sessions.clear();
  const c=await customer();
  if(!c)return bot().sendMessage(owner,'Envie /start.');
  return api.standard(Number(owner),c);
 }
 return {
  async home(id){
   if(!matches(id))return false;
   try{if(!await chosen())return false;await launch();return true}catch{return false}
  },
  async command(msg){
   if(!matches(msg?.from?.id)||msg.chat?.type!=='private'||!matches(msg.chat.id))return false;
   const cmd=String(msg.text||'').trim().toLowerCase();
   if(!['/novo','/preview','/antigo','/meumenu','/padrao'].includes(cmd))return false;
   if(cmd==='/meumenu')await choose();
   else if(cmd==='/antigo'||cmd==='/padrao'){await api.setConfig(key,'standard');await standard()}
   else await launch();
   return true;
  },
  async callback(q){
   const data=String(q.data||'');
   if(!data.startsWith('nitro:')&&!data.startsWith('ouro:'))return false;
   const allowed=matches(q.from?.id)&&matches(q.message?.chat?.id)&&q.message.chat.type==='private';
   await bot().answerCallbackQuery(q.id,allowed?{}:{text:'Acesso privado.'}).catch(()=>{});
   if(!allowed)return true;
   if(data==='nitro:standard'){await api.setConfig(key,'standard');await standard()}
   else if(data==='nitro:premium'){await api.setConfig(key,'nitro');await launch()}
   else await choose();
   return true;
  }
 };
};
