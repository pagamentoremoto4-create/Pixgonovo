'use strict';
const crypto=require('node:crypto');
const cache=new Map(),ttl=15*60*1000;
const base='/consulta/premium/resultado',origin='https://vip.consultavip.workers.dev';
const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const title=x=>String(x).replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_-]+/g,' ').trim().replace(/^./,c=>c.toUpperCase());
function content(data){
 const fields=[],groups=[];
 function visit(x,path,depth){
  if(depth>25)throw Error('depth');
  if(!x||typeof x!=='object'){
   const name=path.at(-1)||'Resultado',group=path.slice(0,-1).join(' › ');
   if(group!==groups.at(-1)?.name)groups.push({name:group,rows:[]});
   const value=x===null||x===''?'Não informado':typeof x==='boolean'?(x?'Sim':'Não'):String(x);
   groups.at(-1).rows.push('<div><dt>'+esc(name)+'</dt><dd>'+esc(value)+'</dd></div>');
   return;
  }
  for(const [k,v] of Object.entries(x))visit(v,[...path,Array.isArray(x)?'Registro '+(Number(k)+1):title(k)],depth+1);
 }
 visit(data,[],0);
 for(const g of groups)fields.push('<section><h2>'+esc(g.name||'Dados gerais')+'</h2><dl>'+g.rows.join('')+'</dl></section>');
 return fields.join('')||'<p>Nenhum campo preenchido.</p>';
}
function page(label,body){
 return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Consulta VIP</title>
<style>*{box-sizing:border-box}body{margin:0;background:#101318;color:#f3f5fa;font:16px/1.45 system-ui}main{max-width:850px;margin:auto;padding:32px 18px}header{font-weight:750;letter-spacing:2px;font-size:13px;color:#efcb86;border-top:3px solid;padding-top:16px}h1{font-size:30px;margin:14px 0}section{border:1px solid #393e49;background:#1a1f29;border-radius:16px;padding:18px;margin:16px 0;overflow-wrap:anywhere}h2{font-size:17px;color:#efcb86;margin:0 0 10px;break-after:avoid}dl{margin:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(265px,100%),1fr));gap:12px 22px}dl div{border-top:1px solid #383e49;padding-top:10px;break-inside:avoid}dt,footer{font-size:13px;color:#b8c0d1}dd{margin:3px 0;white-space:pre-wrap}button,input{font:inherit;padding:12px;border:0;border-radius:9px;width:100%;margin:6px 0}button{font-weight:700;background:#efcb86;cursor:pointer}footer{margin-top:20px}@media print{body,section{background:white;color:#101318}main{padding:0}header,h2,dt,footer{color:#544024}section,dl div{border-color:#ccc}button{display:none}body{font-size:12px}section{padding:10px}h1{font-size:23px}}</style>
<main><header>CONSULTA VIP</header><h1>${esc(label)}</h1>${body}<footer>Uso restrito ao destinatário autorizado. Não compartilhe este relatório.</footer></main></html>`;
}
function get(key){
 const item=cache.get(key);
 if(item&&Date.now()<item.until)return item;
 cache.delete(key);
}
async function deliver(bot,id,key,label,result,active){
 const code=crypto.randomBytes(24).toString('hex');
 const html=page(label,content(JSON.parse(result)));
 if(html.length>3000000)throw Error('size');
 while(cache.size>=100)cache.delete(cache.keys().next().value);
 cache.set(code,{id,key,label,html,until:Date.now()+ttl,active});
 setTimeout(()=>cache.delete(code),ttl).unref();
 await bot.sendMessage(id,'✅ Consulta concluída • '+label+'\n\nLink válido por 15 minutos. Não compartilhe o link.',{protect_content:true,reply_markup:{inline_keyboard:[
 [{text:'🌐 Visualizar resultado',url:link(code),style:'success'}],
 [{text:'📄 Baixar PDF',callback_data:'ypdf:'+code,style:'primary'}],
 [{text:'🔄 Nova consulta',callback_data:'yvip:menu'},{text:'🏠 Menu principal',callback_data:'cv_menu'}]
 ]}});
}
function link(code){const url=new URL(base,origin);url.hash=code;return url.href;}
function recent(id,allowed){
 const list=[];
 for(const [code,item] of [...cache].reverse()){
  if(item.id!==String(id)||!allowed(item.key)||!get(code))continue;
  const time=new Date(item.until-ttl).toLocaleTimeString('pt-BR',{timeZone:'America/Bahia',hour:'2-digit',minute:'2-digit'});
  list.push([{text:time+' • '+item.label,url:link(code)},{text:'📄 PDF',callback_data:'ypdf:'+code}]);
  if(list.length===10)break;
 }
 return list;
}
function mount(app){
 if(process.env.RENDER_SERVICE_ID)setTimeout(async()=>{
  if(printing)return;
  printing=true;
  try{
   const sample=page('Teste',content({veiculo:{modelo:'Exemplo'},registros:[{cidade:'Salvador'}]}));
   const pdf=await render(sample,true);
   console.log('VIP_REPORT_CHECK',pdf.subarray(0,5).toString()==='%PDF-'&&pdf.length>1000);
  }catch(e){console.warn('VIP_REPORT_CHECK false',e.name);}
  finally{printing=false;}
 },35000).unref();
 app.get([base,'/vip/resultado'],(req,res)=>{
  res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src https://pixgonovo.onrender.com; frame-ancestors 'none'; base-uri 'none'"});
  res.send(page('Abrindo resultado…',`<section id="info">Aguarde um instante.</section>
<script>
(async()=>{
 const ticket=location.hash.slice(1);
 const main=document.querySelector('main');
 const fail=()=>{main.innerHTML='<h1>Link indisponível</h1><p>Abra o link original enviado pelo bot. O acesso expira em 15 minutos.</p>'};
 if(!/^[a-f0-9]{48}$/.test(ticket))return fail();
 try{
  const response=await fetch('https://pixgonovo.onrender.com/vip/resultado',{method:'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',body:new URLSearchParams({ticket})});
  if(!response.ok)return fail();
  const result=new DOMParser().parseFromString(await response.text(),'text/html').querySelector('main');
  if(!result)return fail();
  main.replaceWith(result);
 }catch{document.querySelector('#info').textContent='Falha de conexão. Reabra o link no Telegram.'}
})();
</script>`));
 });
 app.post('/vip/resultado',async(req,res)=>{
  res.set({'Access-Control-Allow-Origin':origin,'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"});
  const {ticket}=req.body||{},item=get(ticket);
  try{
   if(item&&await item.active(item.id,{type:'private',id:Number(item.id)})&&get(ticket))return res.send(item.html);
  }catch{}
  res.status(403).send(page('Link indisponível','O acesso expira em 15 minutos.'));
 });
}
let printing=false;
async function render(html,check=false){
 const p=require('puppeteer'),exe=require('./yan-pdf').executable(p);
 const browser=await p.launch({executablePath:exe,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']});
 try{
  const tab=await browser.newPage();
  await tab.setJavaScriptEnabled(false);
  await tab.setOfflineMode(true);
  if(check)await tab.setViewport({width:360,height:780});
  await tab.setContent(html);
  if(check&&await tab.evaluate(()=>document.documentElement.scrollWidth>360))throw Error('layout');
  return Buffer.from(await tab.pdf({format:'A4',margin:{top:'16mm',bottom:'16mm',left:'14mm',right:'14mm'}}));
 }finally{await browser.close();}
}
async function pdf(bot,q,make=render){
 const id=String(q.from.id),ticket=q.data.slice(5),item=get(ticket);
 if(q.message?.chat.type!=='private'||String(q.message.chat.id)!==id||!item||item.id!==id||!await item.active(id,q.message.chat))return bot.answerCallbackQuery(q.id,{text:'Acesso indisponível ou expirado.'});
 if(printing)return bot.answerCallbackQuery(q.id,{text:'Outro PDF em preparo. Tente em instantes.'});
 printing=true;
 try{
  await bot.answerCallbackQuery(q.id,{text:'Preparando PDF…'}).catch(()=>{});
  const file=await make(item.html);
  if(!get(ticket))throw Error('expired');
  await bot.sendDocument(id,file,{protect_content:true},{filename:'Consulta-VIP-'+item.key+'.pdf',contentType:'application/pdf'});
 }catch{await bot.sendMessage(id,'Não foi possível gerar o PDF. Abra a página e use Imprimir → Salvar como PDF.');}
 finally{printing=false;}
}
module.exports={recent,mount,deliver,pdf,content,page};
