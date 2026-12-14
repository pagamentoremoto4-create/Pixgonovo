'use strict';
const fs=require('node:fs'), crypto=require('node:crypto'), path=require('node:path');
const id='srv-d89nsp0jo6nc73e1e3c0', repo='pagamentoremoto4-create/Pixgonovo';
const base='/admin/config/servidor';
const providers={
 render:{name:'Render',env:'PIXGO_RENDER_API_KEY',url:'https://api.render.com/v1/services/'+id},
 github:{name:'GitHub',env:'PIXGO_GITHUB_TOKEN',url:'https://api.github.com/repos/'+repo+'/commits/main'}
};
module.exports=function install(app,{dir='/data',env=process.env,request=fetch,now=Date.now}={}){
 const master=env.PIXGO_VAULT_KEY;
 const key=master && master.length>=32 ? crypto.createHash('sha256').update(master).digest():null;
 const file=p=>path.join(dir,'.pixgo-'+p+'.enc');
 function save(p,value){
  const iv=crypto.randomBytes(12), c=crypto.createCipheriv('aes-256-gcm',key,iv);
  c.setAAD(Buffer.from(p));
  const body=Buffer.concat([c.update(value,'utf8'),c.final()]);
  const tmp=file(p)+'.'+crypto.randomUUID();
  fs.writeFileSync(tmp,Buffer.concat([iv,c.getAuthTag(),body]),{mode:0o600,flag:'wx'});
  fs.renameSync(tmp,file(p));
 }
 function read(p){
  if(env[providers[p].env])return env[providers[p].env];
  const b=fs.readFileSync(file(p)),d=crypto.createDecipheriv('aes-256-gcm',key,b.subarray(0,12));
  d.setAAD(Buffer.from(p));d.setAuthTag(b.subarray(12,28));
  return Buffer.concat([d.update(b.subarray(28)),d.final()]).toString();
 }
 async function call(p,value,restart=false){
  const res=await request(providers[p].url+(restart?'/restart':''),{
   method:restart?'POST':'GET',headers:{Authorization:'Bearer '+value,'User-Agent':'PixGo-Admin'},
   redirect:'error',signal:AbortSignal.timeout(12000)});
  if(!res.ok)throw Error('api');
  if(restart)return;
  const data=await res.json();
  if(p==='render' ? data.id!==id || data.name!=='Pixgonovo' : !/^[a-f0-9]{40}$/.test(data.sha))throw Error('api');
 }
 const csrf=crypto.randomBytes(32).toString('hex');
 let last=-Infinity;
 function view(res,msg=''){
  const form=(p,op,label,fields='')=>`<form method="post" action="${base}" autocomplete="off">
  <input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="provider" value="${p}">
  <input type="hidden" name="op" value="${op}">${fields}<button>${label}</button></form>`;
  const cards=Object.entries(providers).map(([p,v])=>{
   const external=!!env[v.env],stored=fs.existsSync(file(p)),ready=external||stored;
   return `<section><h2>${v.name}</h2><p>${external?'Configurado no Render':stored?'Chave salva':'Sem chave'}</p>
   ${!external&&key?form(p,'save','Validar e salvar','<label>Nova chave de '+v.name+'<input type="password" name="value" required maxlength="512" autocomplete="new-password"></label>'):''}
   ${ready?form(p,'test','Testar conexão'):''}
   ${p==='render'&&ready?form(p,'restart','Reiniciar Pixgonovo','<label>O atendimento pode parar por alguns instantes. Digite REINICIAR para confirmar.<input name="confirm" required pattern="REINICIAR"></label>'):''}</section>`;
  }).join('');
  res.set({'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",'Referrer-Policy':'no-referrer'});
  res.send(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PixGo · Servidor</title>
  <style>body{background:#081923;color:#eef8fa;font:16px/1.5 system-ui;margin:5vh auto;padding:16px;max-width:680px}section{background:#12303c;padding:20px;border-radius:16px;margin:16px 0}a,strong{color:#6fe6ca}input,button{box-sizing:border-box;padding:12px;border:0;border-radius:8px;font:inherit;margin:8px 0}input{width:100%}button{cursor:pointer;background:#71e5c8;color:#06202b}form{margin:10px 0}</style>
  <a href="/admin/config">← Configurações</a><h1>Gerenciamento do servidor</h1><p>Pixgonovo · GitHub na branch main</p><strong role="status">${msg}</strong>
  ${key?'':'<p>Para salvar chaves pelo painel, configure PIXGO_VAULT_KEY no Render com pelo menos 32 caracteres aleatórios. Também é possível usar PIXGO_RENDER_API_KEY e PIXGO_GITHUB_TOKEN diretamente no ambiente.</p>'}
  ${cards}</html>`);
 }
 app.get(base,(req,res)=>view(res,req.query.solicitado==='1'?'Reinício solicitado. Confira o andamento no Render.':''));
 app.post(base,async(req,res)=>{
  const {csrf:token,provider:p,op,value,confirm}=req.body||{};
  if(token!==csrf||typeof p!=='string'||!Object.hasOwn(providers,p)||!['save','test','restart'].includes(op))return res.sendStatus(403);
  if(op==='restart'&&(p!=='render'||confirm!=='REINICIAR'))return res.sendStatus(400);
  if(op==='save'&&(!key||env[providers[p].env]||typeof value!=='string'||!/^\S{12,512}$/.test(value)))return view(res,'Confira a chave e a configuração do ambiente.');
  let secret;
  try{secret=op==='save'?value:read(p)}catch{return view(res,'Não foi possível ler a chave. Confira PIXGO_VAULT_KEY.')}
  try{await call(p,secret)}catch{return view(res,'Falha na consulta ao '+providers[p].name+'. Confira a chave, as permissões e a rede.')}
  if(op==='save'){
   try{save(p,secret)}catch{return view(res,'Conexão validada, mas a gravação em /data falhou.')}
   return view(res,'Conexão validada e chave salva.');
  }
  if(op==='test')return view(res,providers[p].name+' respondeu à consulta de leitura.');
  if(now()-last<120000)return view(res,'Aguarde dois minutos antes de solicitar outro reinício.');
  last=now();
  try{await call(p,secret,true)}catch{return view(res,'Reinício sem confirmação. Consulte os eventos do Render antes de repetir.')}
  return res.redirect(303,base+'?solicitado=1');
 });
};
