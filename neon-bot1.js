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
module.exports=function install(app,admin,token,bot){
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
 app.post(route,(req,res)=>{
  res.set(headers);
  if(!authorized(req.body?.initData))return res.status(403).send('Prévia privada. Abra novamente pelo /novo no Bot 1.');
  const html=fs.readFileSync(path.join(__dirname,'neon-bot1.html'),'utf8');
  return res.send(html.replaceAll('__TELEGRAM_ID__',owner));
 });
 return {
  async command(msg){
   if(!matches(msg?.from?.id)||msg.chat?.type!=='private'||!matches(msg.chat.id))return false;
   const cmd=String(msg.text||'').trim().toLowerCase();
   if(!['/novo','/preview','/antigo'].includes(cmd))return false;
   if(cmd==='/antigo')await bot().sendMessage(owner,'Use /menu para abrir o menu original.');
   else await bot().sendMessage(owner,'◆ Central Unlocker • Aurora Premium\n\nPrévia exclusiva do administrador. O ID é real. Saldo, cadastro e compras são simulados.',{reply_markup:{inline_keyboard:[[{text:'✨ Abrir Aurora Premium',web_app:{url}}]]}});
   return true;
  },
  async callback(q){
   if(!String(q.data||'').startsWith('ouro:'))return false;
   await bot().answerCallbackQuery(q.id,{text:matches(q.from?.id)?'Ouro substituído. Envie /novo.':'Prévia indisponível.'}).catch(()=>{});
   return true;
  }
 };
};
