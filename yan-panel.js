'use strict';
const crypto=require('node:crypto');
const path='/admin/consultavip/premium';
const csrf=crypto.randomBytes(32).toString('hex');
let cfg, db, routes;
const token=()=>cfg?.secret ? db.decrypt(cfg.secret) : (process.env.YAN_VIP_TOKEN||'').trim();
const ids=()=>cfg?.ids ?? (process.env.YAN_VIP_IDS||'');
const allActive=()=>cfg?.ids==='';
const allowed=k=>!cfg || cfg.modules.includes(k);
function mount(app,deps,types){
 db=deps;routes=types;
 require('./premium-view').mount(app);
 app.get(path,async(req,res)=>{
  res.set('Cache-Control','no-store');
  try{
   await init();
   const used=await count();
   const status={saved:'Configuração salva.',ok:'Servidor respondeu. O teste não valida o token.',fail:'Servidor indisponível.'}[String(req.query.msg)];
   const fields=Object.entries(routes).map(([k,[name]])=>`<label><input type="checkbox" name="${k}" ${allowed(k)?'checked':''}> ${name}</label>`).join(' ');
   const hidden=`<input type="hidden" name="csrf" value="${csrf}">`;
   const form=`<div class="card"><a href="/admin/consultavip">← Consulta VIP</a>
    <h2>⚡ Configurações Premium</h2><p>${typeof status==='string'?status:''}</p>
    <p>Saldo estimado <b>${Math.max(0,cfg.balance-used+cfg.base)}</b> · Consultas debitáveis registradas <b>${used}</b></p>
    <p>Vencimento informado <b>${cfg.date.split('-').reverse().join('/')}</b> · Token ${token()?'configurado':'indisponível'}</p>
    <p>Estimativa local. Uso externo e falhas podem alterar o saldo. Confira em <a href="https://yanbuscas.com/apis#minhas-apis" rel="noreferrer">Minhas APIs</a>.</p>
    <form method="post" action="${path}">${hidden}
    <label>Novo token Yan (em branco mantém o atual)</label><input type="password" name="secret" autocomplete="new-password" maxlength="32" minlength="32">
    <label>Acesso atual — ${allActive()?'Todos os assinantes ativos':'Somente IDs autorizados com plano ativo'}</label>
    <label>Para liberar todos os assinantes ativos, deixe em branco. Para restringir, informe IDs Telegram separados por vírgula. Para suspender o acesso, desmarque todos os módulos.</label>
    <input name="ids" value="${db.escape(ids())}">
    <fieldset><legend>Módulos ativos</legend>${fields}</fieldset>
    <label>Corrigir saldo restante (opcional)</label><input type="number" name="balance" min="0" max="999999999">
    <label>Vencimento</label><input type="date" name="date" required value="${cfg.date}">
    <button>Salvar alterações</button></form></div>
    <div class="card"><form method="post" action="${path}">${hidden}<button name="test" value="1">Testar conexão sem enviar token</button></form></div>`;
   res.send(db.page('Consultas Premium',form));
  }catch{res.status(503).send('Painel Premium indisponível.');}
 });
 app.post(path,async(req,res)=>{
  const b=req.body||{};
  if(b.csrf!==csrf)return res.status(403).send('Reabra o painel.');
  const done=m=>res.redirect(303,path+'?msg='+m);
  try{
   await init();
   if(b.test==='1'){
    const r=await (db.request||fetch)('https://api.yanbuscas.com/api.php',{method:'HEAD',redirect:'error',signal:AbortSignal.timeout(6000)});
    return done([200,204,400,401,405].includes(r.status)?'ok':'fail');
   }
   const secret=String(b.secret||'').trim(), users=String(b.ids||'').replace(/\s*,\s*/g,',').trim();
   if(typeof b.ids!=='string'||(secret&&!/^[A-Za-z0-9_-]{32}$/.test(secret))||(users&&!/^\d{1,16}(,\d{1,16})*$/.test(users))||
     !/^\d{4}-\d\d-\d\d$/.test(b.date)||typeof b.date!=='string'||!Number.isFinite(Date.parse(b.date))||
     (b.balance!==''&&!/^\d{1,9}$/.test(b.balance)))return res.status(400).send('Confira token, IDs, saldo e vencimento.');
   const next={...cfg,ids:users,date:b.date,modules:Object.keys(routes).filter(k=>b[k]==='on')};
   if(secret) next.secret=db.encrypt(secret);
   if(b.balance!==''){next.balance=Number(b.balance);next.base=await count();}
   await db.setConfig('yan_vip_panel',JSON.stringify(next));
   cfg=next;
   done('saved');
  }catch{res.status(503).send('Operação indisponível. Tente novamente.');}
 });
}
async function init(){
 if(cfg)return;
 const raw=await db.getConfig('yan_vip_panel','');
 cfg??=raw?JSON.parse(raw):{balance:4998,base:0,date:'2027-01-17',modules:Object.keys(routes)};
}
async function count(){return Number(await db.getConfig('yan_vip_used','0'));}
async function record(status){
 if(db&&[200,400,404].includes(status))await db.run("INSERT INTO configs(chave,valor) VALUES('yan_vip_used','1') ON CONFLICT(chave) DO UPDATE SET valor=CAST(valor AS INTEGER)+1");
}
module.exports={mount,init,token,ids,allActive,allowed,record};
