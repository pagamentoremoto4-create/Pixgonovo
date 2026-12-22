'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const url='https://chat.whatsapp.com/FCun6JK5IhBDWocZF6CB5x';
const cards=Array.from({length:5},(_,i)=>{
 const base=path.join(__dirname,'0'+(i+1));
 return {image:base+'.png',caption:fs.readFileSync(base+'.txt','utf8').trim()};
});
const markup={inline_keyboard:[[{text:'🟢 Entrar no grupo oficial',url}]]};
const route='/admin/grupo-oficial/convites';
const user=id=>/^[1-9]\d{0,15}$/.test(id)&&Number(id)<2**52;
async function outside(sock,jid,phone){
 if(!/^[1-9]\d{9,14}$/.test(phone))return false;
 const g=await sock.groupMetadata(jid);
 if(g.id!==jid||g.subject?.trim()!==require('../official-welcome').subject||!g.participants?.length||
 (g.size!=null&&Number(g.size)!==g.participants.length))return false;
 const pn=phone+'@s.whatsapp.net',map=sock.signalRepository?.lidMapping;
 const alt=phone.startsWith("55")?(phone.length===12?phone.slice(0,4)+"9"+phone.slice(4):phone.length===13&&phone[4]==="9"?phone.slice(0,4)+phone.slice(5):null):null;
 const lid=await map?.getLIDForPN?.(pn);
 for(const p of g.participants){
  const keys=(typeof p==='string'?[p]:[p.id,p.jid,p.phoneNumber,p.lid]).filter(Boolean).map(v=>String(v).replace(/:\d+@/,'@'));
  if(keys.includes(pn)||alt&&keys.includes(alt+"@s.whatsapp.net")||lid&&keys.includes(lid))return false;
  if(!keys.some(k=>/^\d+@s\.whatsapp\.net$/.test(k))&&!(lid&&keys.some(k=>/^\d+@lid$/.test(k))))return false;
 }
 return true;
}
function create(d){
 const {run,get,all}=d,csrf=crypto.randomUUID();
 let ready,busy=false;
 function init(){return ready??=(async()=>{
  await run("CREATE TABLE IF NOT EXISTS gi_queue(batch INTEGER,dest TEXT,bot INTEGER,card INTEGER,state TEXT DEFAULT 'fila',PRIMARY KEY(batch,dest))");
  await run("CREATE TABLE IF NOT EXISTS gi_sales(id INTEGER PRIMARY KEY,at INTEGER DEFAULT(unixepoch()),done INTEGER DEFAULT 0)");
  await run('CREATE TABLE IF NOT EXISTS gi_once(phone TEXT PRIMARY KEY)');
  for(const event of ['INSERT','UPDATE OF status']){
   await run("CREATE TRIGGER IF NOT EXISTS gi_"+event.split(' ')[0]+" AFTER "+event+" ON pedidos WHEN NEW.status='FINALIZADO' "+(event==='INSERT'?'':"AND OLD.status IS NOT 'FINALIZADO' ")+"BEGIN INSERT OR IGNORE INTO gi_sales(id) VALUES(NEW.id); END");
  }
 })().catch(e=>{ready=null;throw e})}
 async function destinations(privateToo){
  const out=new Map(),conf=await d.conf(),second=await d.second.config();
  const bots=[null,d.bot(),second.enabled?await d.second.getClient():null];
  async function add(channel,id,n){
   if(!id||!bots[n]){console.log('GI_ROUTE',channel,'ausente');return}
   try{
    const chat=await bots[n].getChat(String(id));
    if(!['channel','supergroup','group'].includes(chat.type)||!/^-[1-9]\d+$/.test(chat.id))throw Error();
    const key=String(chat.id);
    console.log('GI_ROUTE',channel,out.has(key)?'compartilhado':'ok');
    if(!out.has(key))out.set(key,n);
   }catch{console.log('GI_ROUTE',channel,'indisponivel')}
  }
  await add('oficial',require('../official-channel').id,1);
  await add('avisos1',conf.tg_sales,1);
  const legacy=second.enabled&&fs.existsSync(d.second.legacyDb);
  const read=sql=>require('../integrated-telegram').rowsFrom(d.second.legacyDb,sql);
  await add('avisos2',legacy?(await read("SELECT valor FROM configs WHERE chave='canal_vendas_id'"))[0]?.valor:null,2);
  if(privateToo){
   for(const r of await all("SELECT telegram_id FROM revendas WHERE status='ATIVA' AND telegram_id IS NOT NULL")){
    if(user(r.telegram_id))out.set(String(r.telegram_id),1);
   }
   if(second.enabled){
    const ids=new Set(legacy?(await read('SELECT user_id FROM usuarios')).map(r=>String(r.user_id)):[]);
    for(const r of await all('SELECT m.user_id,r.status FROM mirror_clients m LEFT JOIN revendas r ON r.id=m.revenda_id')){
     if(r.status==='ATIVA')ids.add(String(r.user_id));else ids.delete(String(r.user_id));
    }
    for(const id of ids)if(user(id)&&!out.has(id))out.set(id,2);
   }
  }
  return out;
 }
 async function queue(batch,out){
  if(batch===0&&await get("SELECT 1 FROM gi_queue WHERE batch=0"))return;
  if(!out.size)throw Error('Sem destinos disponíveis');
  const rows=Array.from(out,([id,bot],i)=>[id,bot,user(id)?(i%5):batch%5]);
  await run("INSERT OR IGNORE INTO gi_queue(batch,dest,bot,card) SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]') FROM json_each(?)",[batch,JSON.stringify(rows)]);
 }
 async function summary(){
  return all("SELECT batch,CASE WHEN bot=0 THEN 'WhatsApp' WHEN dest LIKE '-%' THEN 'Canais e centrais' ELSE 'Bot '||bot END AS canal,state,count(*) n FROM gi_queue GROUP BY batch,canal,state ORDER BY batch DESC LIMIT 30");
 }
 async function send(r){
  const card=cards[r.card],id=r.dest;
  if(r.bot){
   const bot=r.bot===1?d.bot():await d.second.getClient();
   const cache='gi_file_'+r.bot+'_'+r.card;
   const file=await d.getConfig(cache,'');
   const msg=await bot.sendPhoto(id,file||fs.createReadStream(card.image),{caption:card.caption,reply_markup:markup});
   const fid=msg.photo?.at(-1)?.file_id;
   if(!file&&fid)await d.setConfig(cache,fid).catch(()=>{});
  }else if(id==='status'){
   const result=await d.status({texto:card.caption,imagemBuffer:fs.readFileSync(card.image)});
   if(result.falhas||!result.enviados)throw Error();
  }else{
   if(!/^\d+(?:-\d+)?@g\.us$/.test(id)||id===(await d.target()).jid)throw Error();
   const s=await d.session();
   await s.socket.sendMessage(id,{image:fs.readFileSync(card.image),caption:card.caption});
  }
 }
 async function tick(){
  if(busy)return;busy=true;
  try{
   await init();
   const list=await all("SELECT * FROM gi_queue WHERE state='fila' ORDER BY rowid LIMIT 40");
   for(const r of list){
    const args=[r.batch,r.dest];
    if(!(await run("UPDATE gi_queue SET state='sem confirmação' WHERE batch=? AND dest=? AND state='fila'",args)).changes)continue;
    let state='enviado';
    try{await send(r)}catch(e){
     const code=e.response?.body?.error_code;
     state=code===429?'fila':code?'recusado':'sem confirmação';
     if(code===429)await d.wait(1000*(e.response.body.parameters?.retry_after||30));
    }
    await run('UPDATE gi_queue SET state=? WHERE batch=? AND dest=?',[state,...args]);
    await d.wait(r.bot?150:2500);
   }
   if(list.length)console.log('GI_REPORT',JSON.stringify(await summary()));
  }finally{busy=false}
 }
 async function sales(){
  const rows=await all("SELECT p.cliente_jid,p.id,r.jid,r.whatsapp,r.telegram_id FROM gi_sales s JOIN pedidos p ON p.id=s.id JOIN revendas r ON r.id=p.revenda_id WHERE s.done=0 AND s.at BETWEEN unixepoch()-1800 AND unixepoch()-25 AND r.status='ATIVA' AND p.status='FINALIZADO' AND coalesce(p.estornado,0)=0 LIMIT 20");
  for(const r of rows){
   const jid=String(r.cliente_jid||'');
   const wa=jid.match(/^(?:wa:(\d+)|(\d+)@s\.whatsapp\.net)$/);
   const tg=jid.match(/^tg:(\d+)$/);
   const phone=wa?(wa[1]||wa[2]):tg&&tg[1]===String(r.telegram_id)?String(r.whatsapp||'').replace(/[^0-9]/g,''):'';
   if(!phone||r.jid!=='wa:'+phone||String(r.whatsapp)!==phone||phone===String(r.telegram_id)||await get('SELECT phone FROM gi_once WHERE phone=?',[phone])||tg&&await get('SELECT dest FROM gi_queue WHERE dest=?',[d.second.realId(tg[1])||tg[1]])){
    await run('UPDATE gi_sales SET done=1 WHERE id=?',[r.id]);continue;
   }
   const session=await d.session();
   if(!session?.conectado)return;
   const canonical=await session.socket.onWhatsApp(phone);
   if(canonical?.[0]?.exists!==true||canonical[0].jid!==phone+'@s.whatsapp.net'){
    await run('UPDATE gi_sales SET done=1 WHERE id=?',[r.id]);continue;
   }
   const eligible=await outside(session.socket,(await d.target()).jid,phone);
   await run('UPDATE gi_sales SET done=1 WHERE id=?',[r.id]);
   if(!eligible||!(await run('INSERT OR IGNORE INTO gi_once VALUES(?)',[phone])).changes)continue;
   await d.text(jid,'🟢 Quer receber ofertas e avisos de reposição da CentralUnlocker? Entre no grupo oficial do WhatsApp 👇\n'+url,{telegramMarkup:markup});
  }
 }
 async function start(){
  await init();
  if(process.env.RENDER_SERVICE_ID==='srv-d89nsp0jo6nc73e1e3c0'&&!await get('SELECT 1 FROM gi_queue WHERE batch=0')&&Date.now()<Date.parse('2026-12-24T00:00:00Z')){
   await queue(0,await destinations(true));
   console.log('GI_READY',JSON.stringify(await summary()));
  }
  const work=()=>tick().catch(()=>console.error('GI_QUEUE_ERROR'));
  work();setInterval(work,5000).unref();
  let checking=false;
  setInterval(async()=>{if(checking)return;checking=true;try{await sales()}catch{console.error('GI_SALE_ERROR')}finally{checking=false}},20000).unref();
 }
 function mount(app){
  const h=d.html;
  app.get(route,async(req,res)=>{
   try{
    await init();
    const groups=await d.groups().catch(()=>[]),target=await d.target().catch(()=>null);
    const batch=(await get('SELECT coalesce(max(batch),0)+1 n FROM gi_queue')).n;
    const counts=(await summary()).map(r=>'<li>Rodada '+(r.batch+1)+' · '+r.canal+' · '+r.state+' · '+r.n+'</li>').join('');
    const checks=groups.filter(g=>target&&g.id!==target.jid).map(g=>'<label><input type="checkbox" name="groups" value="'+h(g.id)+'"> '+h(g.nome)+'</label><br>').join('');
    res.send(d.page('Convites',`<h1>Divulgar o grupo oficial</h1><a href="/admin/grupo-oficial">Voltar</a><div class="card"><h2>Histórico</h2><ul>${counts}</ul></div>
    <div class="card"><h2>Próximo banner · ${batch%5+1} de 5</h2><img style="width:100%;max-width:500px" src="${route}/banner/${batch%5}"><p style="white-space:pre-wrap">${h(cards[batch%5].caption)}</p>
    <form method="post"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="batch" value="${batch}">
    <label><input type="checkbox" name="tg"> Canal oficial e centrais de avisos do Telegram</label><br>
    <label><input type="checkbox" name="status"> Status das sessões de anúncios do WhatsApp</label>
    <h3>Grupos do WhatsApp</h3>${checks||'Sem grupos disponíveis.'}<p>Somente os destinos marcados. Esta ação não envia mensagens privadas.</p><button>Publicar nos destinos selecionados</button></form></div>`));
   }catch{res.status(503).send('Painel indisponível.')}
  });
  app.get(route+'/banner/:n',(req,res)=>/^[0-4]$/.test(req.params.n)?res.sendFile(cards[req.params.n].image):res.sendStatus(404));
  let posting=false;
  app.post(route,async(req,res)=>{
   const b=req.body;
   if(b.csrf!==csrf||posting)return res.sendStatus(409);
   posting=true;
   try{
    const batch=(await get('SELECT coalesce(max(batch),0)+1 n FROM gi_queue')).n;
    if(Number(b.batch)!==batch)return res.sendStatus(409);
    const out=b.tg?await destinations(false):new Map();
    if(b.status)out.set('status',0);
    if(b.groups){
     const groups=await d.groups(),target=await d.target();
     for(const id of [].concat(b.groups)){
      if(id===target.jid||!groups.some(g=>g.id===id)||!/^\d+(?:-\d+)?@g\.us$/.test(id))return res.sendStatus(400);
      out.set(id,0);
     }
    }
    if(!out.size)return res.status(400).send('Selecione um destino disponível.');
    await queue(batch,out);res.redirect(303,route);
   }catch{res.status(503).send('Verifique a fila antes de tentar novamente.')}finally{posting=false}
  });
 }
 return {mount,start,init,queue,tick,sales,destinations,summary};
}
module.exports={create,outside,cards};
