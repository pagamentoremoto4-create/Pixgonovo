'use strict';
const crypto=require('node:crypto');
const fs=require('node:fs');
const {subject,title}=require('./official-welcome');
const channel=require('./official-channel').id;
const root='/admin/grupo-oficial';
const invite='https://chat.whatsapp.com/FCun6JK5IhBDWocZF6CB5x';
const money=n=>(n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const cents=n=>Math.round(Number(n)*100);
const date=n=>new Date(n).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});
const uuid=()=>crypto.randomBytes(10).toString('hex');
const parse=s=>JSON.parse(s||'{}');
const fail=m=>{throw Error(m)};
const flags={welcome:'Boas-vindas com menção',mirror:'Anúncios do canal oficial → grupo',restock:'Reposições de estoque',fresh:'Novos produtos',drop:'Quedas de preço',esim:'eSIM',premium:'Premium',telegram:'Enviar novidades automáticas também ao canal oficial',sales:'Resumo diário de vendas sem dados pessoais',daily:'Agenda diária de destaques'};
function create(d){
 const {get,run,all}=d,now=d.now||Date.now;
 let ready,timer,busy=false;
 function init(){return ready??=(async()=>{
  for(const sql of [
   'CREATE TABLE IF NOT EXISTS go_settings(id INTEGER PRIMARY KEY,body TEXT)',
   'CREATE TABLE IF NOT EXISTS go_events(kind TEXT,n INTEGER,at INTEGER)',
   'CREATE TABLE IF NOT EXISTS go_jobs(id TEXT PRIMARY KEY,sku TEXT,body TEXT,due INTEGER,until_at INTEGER,price INTEGER,cap INTEGER,wa TEXT,tg TEXT,kind TEXT,stopped INTEGER DEFAULT 0,sent_at INTEGER)',
   'CREATE TABLE IF NOT EXISTS go_visits(customer INTEGER PRIMARY KEY,job TEXT,at INTEGER)',
   'CREATE TABLE IF NOT EXISTS go_quotes(token TEXT PRIMARY KEY,job TEXT,customer INTEGER,sku TEXT,price INTEGER,qty INTEGER,cost INTEGER,promo INTEGER,claimed INTEGER DEFAULT 0)',
   'CREATE INDEX IF NOT EXISTS go_job_claims ON go_quotes(job,claimed)',
   'CREATE TABLE IF NOT EXISTS go_snap(id INTEGER PRIMARY KEY,body TEXT)',
   "UPDATE go_jobs SET wa='incerto' WHERE wa='enviando'",
   "UPDATE go_jobs SET tg='incerto' WHERE tg='enviando'"
  ])await run(sql);
  await run('INSERT OR IGNORE INTO go_settings VALUES(1,?)',[JSON.stringify({welcome:true,mirror:true,restock:true,fresh:true,drop:true,esim:true,premium:true,threshold:10,limit:4,gap:90})]);
 })().catch(e=>{ready=null;throw e})}
 async function config(){await init();return parse((await get('SELECT body FROM go_settings WHERE id=1')).body)}
 async function target(){
  const r=await all("SELECT id,grupos_json,mensagem FROM campanhas_anuncios WHERE nome=? AND ativo=0 AND modo_envio='RASCUNHO' AND destino_grupos_whatsapp=1 LIMIT 2",[title]);
  const ids=r.length===1?parse(r[0].grupos_json):[];
  if(ids.length!==1||!/^\d+(?:-\d+)?@g\.us$/.test(ids[0]))fail('Confira o rascunho de boas-vindas.');
  return {...r[0],jid:ids[0]};
 }
 async function group(){
  const t=await target(),sock=(await d.session())?.socket;
  if(!sock)fail('WhatsApp desconectado.');
  const meta=await sock.groupMetadata(t.jid);
  if(meta.id!==t.jid||meta.subject?.trim().toLowerCase()!==subject.toLowerCase())fail('Nome do grupo divergente.');
  return {...t,sock,count:meta.participants.length};
 }
 async function event(kind,n){await init();await run('INSERT INTO go_events VALUES(?,?,?)',[kind,n,now()]);return (await config()).welcome}
 async function catalog(){
  const items=new Map();
  const plans=await all("SELECT p.id,p.nome_plano,p.preco_revenda,count(*) n,group_concat(DISTINCT nullif(e.ddd,'')) ddds FROM esim_planos p JOIN esim_estoque e ON e.plano_id=p.id WHERE p.ativo=1 AND p.revisar_categoria=0 AND e.status='DISPONIVEL' GROUP BY p.id");
  for(const p of plans)if(p.preco_revenda>0)items.set('esim_'+p.id,{name:p.nome_plano,n:p.n,price:cents(p.preco_revenda),ddds:p.ddds});
  const enabled={};for(const key of ['ggsoma','renqis'])enabled[key]=await d.getConfig(key+'_enabled','0')==='1';
  const fx=parse(await d.getConfig('renqis_fx','{}'));
  for(const p of await d.products()){
   if(!enabled[p.api_provider.toLowerCase()]||!(d.stock(p)>0)||!(p.preco_padrao>0))continue;
   const cost=parse(p.json).yourPrice;
   items.set('premium_'+p.id,{name:d.name(p),price:cents(p.preco_padrao),n:d.stock(p),image:d.image(p),
    cost:fx.rate>0&&now()-fx.at<6*3600000&&cost!=null&&Number(cost)>=0?Math.ceil(cost*fx.rate*100-1e-8):null});
  }
  return items;
 }
 async function enqueue({sku='',body={},due=now(),until=0,price=0,cap=0,wa=true,tg=false,kind='manual',id=uuid()}){
  if(!wa&&!tg)fail('Escolha um destino.');
  await run('INSERT OR IGNORE INTO go_jobs(id,sku,body,due,until_at,price,cap,wa,tg,kind) VALUES(?,?,?,?,?,?,?,?,?,?)',[id,sku,JSON.stringify(body),due,until,price,cap,wa?'fila':'-',tg?'fila':'-',kind]);return id;
 }
 async function remaining(j){return j.cap-(await get('SELECT coalesce(sum(qty),0) n FROM go_quotes WHERE job=? AND claimed=1 AND promo=1',[j.id])).n}
 function floor(p){return p.cost==null?Infinity:p.cost+2600}
 async function valid(j,p,q=1){
  return !!p&&!j.stopped&&j.due<=now()&&p.n>=q&&(!j.price||(j.until_at>now()&&j.price<p.price&&(!j.sku.startsWith('premium_')||j.price>=floor(p))&&await remaining(j)>=q));
 }
 async function visit(id,client){
  await init();const j=await get("SELECT * FROM go_jobs WHERE id=? AND (wa='enviado' OR tg='enviado')",[id]);
  if(!j?.sku||!await valid(j,(await catalog()).get(j.sku)))fail('Oferta encerrada ou indisponível. Consulte o catálogo atualizado.');
  await run('INSERT OR REPLACE INTO go_visits VALUES(?,?,?)',[client,id,now()]);return j.sku;
 }
 async function quote(client,sku,token,regular,qty=1,liveCost){
  await init();
  const j=await get('SELECT j.* FROM go_visits v JOIN go_jobs j ON j.id=v.job WHERE v.customer=? AND v.at>? AND j.sku=?',[client,now()-1800000,sku]);
  if(!j)return regular;
  const p=(await catalog()).get(sku);
  if(!p)return regular;
  if(liveCost!=null)p.cost=liveCost;
  const promo=j.price>0&&j.price<cents(regular)&&await valid(j,p,qty);
  const price=promo?j.price:cents(regular);
  if(token)await run('INSERT OR REPLACE INTO go_quotes(token,job,customer,sku,price,qty,cost,promo) SELECT ?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM go_quotes WHERE token=? AND claimed=1)',[token,j.id,client,sku,price,qty,p.cost??null,+promo,token]);
  return price/100;
 }
 async function claim(token,customer,sku,regular,qty=1){
  await init();const q=await get('SELECT * FROM go_quotes WHERE token=?',[token]);
  if(!q)return regular;
  if(q.customer!==customer||q.sku!==sku||q.qty!==qty)fail('Confira o produto e a quantidade.');
  if(q.promo&&!q.claimed){
   const j=await get('SELECT * FROM go_jobs WHERE id=?',[q.job]);
   if(!j||!await valid(j,(await catalog()).get(sku),qty))fail('Promoção encerrada. Abra o produto novamente.');
   const res=await run('UPDATE go_quotes SET claimed=1 WHERE token=? AND claimed=0 AND EXISTS(SELECT 1 FROM go_jobs j WHERE j.id=? AND stopped=0 AND until_at>? AND cap>=?+(SELECT coalesce(sum(qty),0) FROM go_quotes WHERE job=j.id AND promo=1 AND claimed=1))',[token,j.id,now(),qty]);
   if(!res.changes)fail('Limite da promoção atingido. Abra o produto novamente.');
  }
  return q.promo?q.price/100:regular;
 }
 const salesSQL=`SELECT DISTINCT p.id,p.valor,q.cost,p.finalizado_em FROM go_quotes q JOIN pedidos p ON p.renqis_checkout_token=q.token OR p.ggsoma_checkout_token=q.token
 WHERE p.revenda_id=q.customer AND p.status='FINALIZADO' AND coalesce(p.estornado,0)=0 AND q.sku='premium_'||p.servico_id
 UNION ALL SELECT p.id,p.valor,NULL,p.finalizado_em FROM go_quotes q JOIN esim38_units u ON u.checkout_key=q.token JOIN pedidos p ON p.id=u.order_id WHERE p.revenda_id=q.customer AND p.status='FINALIZADO' AND coalesce(p.estornado,0)=0`;
 async function stats(){
  const s=await get('SELECT count(*) n,coalesce(sum(valor),0) total,sum(CASE WHEN cost IS NOT NULL THEN valor-cost/100.0 END) margin,count(cost) known FROM ('+salesSQL+')');
  return {...s,...await get("SELECT sum(CASE WHEN kind='add' THEN n ELSE 0 END) joins,sum(CASE WHEN kind='remove' THEN n ELSE 0 END) exits FROM go_events"),...await get("SELECT count(*) posts FROM go_jobs WHERE wa='enviado'")};
 }
 async function mirror(row){
  if(row.slot!=='tg_public'||row.destination!==channel||!row.event_key.startsWith('ad:')||!(await config()).mirror)return;
  const c=await get('SELECT * FROM campanhas_anuncios WHERE id=?',[Number(row.event_key.split(':')[1])]);
  if(!c)return;
  const t=await target();
  if(c.destino_grupos_whatsapp&&parse(c.grupos_json||'[]').includes(t.jid))return;
  const data=parse(row.body),payload=d.payload(c);
  const sku=/^(premium|esim)_\d+$/.test(payload)?payload:'';
  const id=crypto.createHash('sha256').update(row.event_key).digest('hex').slice(0,20);
  await enqueue({id,sku,kind:'mirror',body:{text:data.text,image:data.image,payload,campaign:c.id,key:row.event_key},until:now()+4*3600000});
 }
 async function snapshot(items,c){
  const prev=await get('SELECT body FROM go_snap WHERE id=1');
  const old=prev?parse(prev.body):{},next={};
  for(const [sku,p] of items){
   const last=old[sku],kind=sku.split('_')[0];
   next[sku]={n:p.n,price:p.price};
   if(!prev||!c[kind])continue;
   const tag=!last?c.fresh&&'🆕 Novo no catálogo':(!last.n||p.n-last.n>=c.threshold)?c.restock&&'📦 Estoque renovado':p.price<last.price&&c.drop&&'📉 Preço reduzido';
   if(!tag)continue;
   if(await get("SELECT id FROM go_jobs WHERE sku=? AND kind='stock' AND due>? AND stopped=0",[sku,now()-86400000]))continue;
   await enqueue({sku,body:{text:tag,flag:!last?'fresh':(!last.n||p.n-last.n>=c.threshold)?'restock':'drop'},kind:'stock',tg:c.telegram,until:now()+86400000});
  }
  for(const sku of Object.keys(old))if(!next[sku])next[sku]={n:0,price:old[sku].price};
  await run('INSERT OR REPLACE INTO go_snap VALUES(1,?)',[JSON.stringify(next)]);
 }
 async function daily(items,c){
  const local=new Date(now()-10800000),day=local.toISOString().slice(0,10),hour=local.getUTCHours();
  if(local.getUTCMinutes()>=10)return;
  if(hour===20&&c.sales){
   const n=(await get("SELECT count(*) n FROM ("+salesSQL+") WHERE date(finalizado_em,'-3 hours')=?",[day])).n;
   if(n)await enqueue({kind:'sales',body:{text:'✅ Hoje já concluímos '+n+' unidades em pedidos pelas ofertas oficiais. Obrigado pela confiança!'},id:'sales-'+day,until:now()+3600000});
  }
  if(!c.daily||![8,10,12,15,18,20].includes(hour))return;
  const category=hour===10?'esim':hour===12?'premium':'';
  const rows=[...items].filter(([k])=>c[k.split('_')[0]]&&k.startsWith(category)).sort((a,b)=>b[1].n-a[1].n);
  if(!rows.length)return;
  const sku=rows[(local.getUTCDate()+hour)%Math.min(rows.length,10)][0];
  const text=({8:'☀️ Bom dia! Destaque de hoje',10:'📱 eSIM disponível',12:'⭐ Assinatura Premium',15:'⚡ Oferta da tarde',18:'📦 Confira o estoque',20:'🌙 Destaque da noite'})[hour];
  await enqueue({kind:'daily',sku,body:{text},id:crypto.createHash('sha256').update(day+'-'+hour).digest('hex').slice(0,20),until:now()+3600000,tg:c.telegram});
 }
 async function deliver(j,side,items){
  const b=parse(j.body),p=items.get(j.sku);
  const status=v=>run('UPDATE go_jobs SET '+side+'=? WHERE id=?',[v,j.id]);
  if(j.sku&&!await valid(j,p))return status('indisponível');
  if(b.key&&!await d.allowed(b.key))return status('indisponível');
  const wa=side==='wa';
  let groupInfo,bot;
  if(wa){
   groupInfo=await group();
   if(b.campaign){
    const c=await get('SELECT * FROM campanhas_anuncios WHERE id=?',[b.campaign]);
    if(!c||c.destino_grupos_whatsapp&&parse(c.grupos_json||'[]').includes(groupInfo.jid))return status('já incluído');
   }
  }else if(!(bot=d.bot()))return;
  const links=await d.links(j.sku||b.payload||'menu');
  let url=wa?links.whatsapp:links.telegram;
  if(!url)return;
  if(j.sku){
   const u=new URL(url);
   u.searchParams.set(wa?'text':'start',wa?'Oferta '+j.id:'go_'+j.id);
   url=u.href;
  }
  let text=b.text||'';
  if(p&&!b.campaign){
   text+='\n\n'+p.name+'\n💰 '+(j.price?'De '+money(p.price)+' por '+money(j.price):money(p.price))+'\n📦 '+(j.price?Math.min(p.n,await remaining(j)):p.n)+' disponíveis';
   if(p.ddds)text+='\nDDD '+p.ddds.split(',').join(', ');
   if(j.price)text+='\n⏰ Até '+date(j.until_at)+' (Brasília) ou até esgotar. Use o link desta oferta.';
  }
  if(b.catalog)text+='\n\n'+[...items.values()].slice(0,15).map(p=>p.name+' · '+money(p.price)).join('\n')+'\nConfira o catálogo completo no atendimento.';
  if(!b.campaign)text='📢 CentralUnlocker\n\n'+text;
  const img=b.image||p?.image;
  const image=img&&typeof img==='string'&&fs.existsSync(img)&&text.length+url.length<950?img:null;
  const lock=await run("UPDATE go_jobs SET "+side+"='enviando' WHERE id=? AND "+side+"='fila' AND stopped=0 AND (until_at=0 OR until_at>?)",[j.id,now()]);
  if(!lock.changes)return;
  try{
   if(wa){
    text+='\n\n🛒 '+(j.sku?'Comprar no privado':'Atendimento')+'\n'+url;
    const msg=await groupInfo.sock.sendMessage(groupInfo.jid,image?{image:fs.readFileSync(image),caption:text}:{text});
    if(!msg?.key)throw Error();
   }else{
    const opts={reply_markup:{inline_keyboard:[[{text:j.sku?'🛒 Comprar agora':'Atendimento',url}]]}};
    const msg=image?await bot.sendPhoto(channel,image,{caption:text,...opts}):await bot.sendMessage(channel,text,opts);
    if(!msg?.message_id)throw Error();
   }
   await status('enviado');
  }catch{await status('incerto')}
 }
 async function tick(){
  if(busy)return;busy=true;
  try{
   const c=await config(),items=await catalog();
   await snapshot(items,c);await daily(items,c);
   await run("UPDATE go_jobs SET stopped=1 WHERE stopped=0 AND until_at>0 AND until_at<=?",[now()]);
   await run("UPDATE go_jobs SET stopped=1 WHERE stopped=0 AND price>0 AND cap<=(SELECT coalesce(sum(qty),0) FROM go_quotes WHERE job=go_jobs.id AND promo=1 AND claimed=1)");
   const limits=await get("SELECT count(*) n,max(sent_at) last FROM go_jobs WHERE kind IN ('stock','daily','sales') AND sent_at>?",[now()-86400000]);
   const allow=limits.n<c.limit&&(!limits.last||now()-limits.last>=c.gap*60000);
   const jobs=await all("SELECT * FROM go_jobs WHERE stopped=0 AND due<=? AND (wa='fila' OR tg='fila') AND (kind IN ('manual','mirror','flash') OR sent_at IS NOT NULL OR ?) ORDER BY CASE kind WHEN 'flash' THEN 0 WHEN 'manual' THEN 1 WHEN 'mirror' THEN 2 ELSE 3 END,due LIMIT 10",[now(),+allow]);
   let one=false;
   for(const j of jobs){
    const auto=['stock','daily','sales'].includes(j.kind);
    if(auto&&one)continue;
    if(j.kind==='mirror'&&!c.mirror||auto&&((j.sku&&!c[j.sku.split('_')[0]])||j.kind==='daily'&&!c.daily||j.kind==='sales'&&!c.sales||j.kind==='stock'&&!c[parse(j.body).flag])){
     await run('UPDATE go_jobs SET stopped=1 WHERE id=?',[j.id]);continue;
    }
    for(const side of ['wa','tg'])if(j[side]==='fila'){
     if(auto&&side==='tg'&&!c.telegram){await run("UPDATE go_jobs SET tg='-' WHERE id=?",[j.id]);continue}
     try{await deliver(j,side,items)}catch{console.warn('Grupo oficial indisponível',side)}
    }
    await run("UPDATE go_jobs SET sent_at=? WHERE id=? AND sent_at IS NULL AND (wa='enviado' OR tg='enviado')",[now(),j.id]);
    if(auto)one=true;
   }
  }finally{busy=false}
 }
 const csrf=uuid();
 const integer=(s,a,b)=>Number.isSafeInteger(+s)&&+s>=a&&+s<=b?+s:fail('Número fora do intervalo.');
 async function change(f){
  if(f.csrf!==csrf)fail('Atualize a página antes de salvar.');
  if(f.action==='stop')return run("UPDATE go_jobs SET stopped=1 WHERE id=?",[f.id]);
  if(f.action==='settings'){
   const c=Object.fromEntries(Object.keys(flags).map(k=>[k,f[k]==='on']));
   c.threshold=integer(f.threshold,1,10000);c.limit=integer(f.limit,1,24);c.gap=integer(f.gap,5,1440);
   await run('UPDATE go_settings SET body=? WHERE id=1',[JSON.stringify(c)]);return;
  }
  if(f.action==='welcome'){
   const t=await target(),text=String(f.text||'').trim();
   if(!text||text.length>3000)fail('Revise a mensagem.');
   return run('UPDATE campanhas_anuncios SET mensagem=? WHERE id=? AND nome=?',[text,t.id,title]);
  }
  if(f.action!=='post')fail('Operação inválida.');
  const due=f.date?Date.parse(f.date+':00-03:00'):now();
  if(!Number.isFinite(due)||due<now()-60000)fail('Informe um horário futuro de Brasília.');
  const flash=f.mode==='flash',sku=f.mode==='catalog'?'':String(f.sku||''),p=sku?(await catalog()).get(sku):null;
  if((sku||flash)&&!p)fail('Selecione um produto disponível.');
  const text=String(f.text||'').trim();
  if(text.length>1500||(!sku&&!text&&f.mode!=='catalog'))fail('Informe um produto ou uma mensagem.');
  const price=flash?integer(cents(String(f.price).replace(',','.')),1,p.price-1):0;
  if(flash&&sku.startsWith('premium_')&&price<floor(p))fail('A margem Premium precisa cobrir R$ 26. Confira também o câmbio.');
  const cap=flash?integer(f.qty,1,p.n):0,until=flash?due+integer(f.duration,5,10080)*60000:due+86400000;
  if(flash&&await get("SELECT id FROM go_jobs WHERE sku=? AND price>0 AND stopped=0 AND due<? AND until_at>?",[sku,until,due]))fail('Já existe uma promoção neste período.');
  if(f.wa)await target();
  return enqueue({id:uuid(),kind:flash?'flash':'manual',sku,due,until,price,cap,wa:!!f.wa,tg:!!f.tg,body:{text:(flash?'⚡ Promoção relâmpago\n':'')+text,catalog:f.mode==='catalog'}});
 }
 function mount(app){
  const h=d.html;
  const form=action=>`<form method="post" action="${root}"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="action" value="${action}">`;
  const wrap=fn=>async(req,res)=>{try{await init();await fn(req,res)}catch(e){res.status(400).send(d.page('Grupo Oficial','<div class="card">'+h(e.message)+' <a href="'+root+'">Voltar</a></div>'))}};
  app.post(root,wrap(async(req,res)=>{await change(req.body);res.redirect(303,root+'?salvo=1')}));
  app.get(root,wrap(async(req,res)=>{
   const c=await config(),s=await stats(),items=await catalog(),t=await target().catch(()=>null);
   const groupState=await group().then(g=>g.count+' participantes · WhatsApp conectado').catch(()=> 'Confira a conexão e o grupo de anúncios');
   const jobs=await all('SELECT j.*,(SELECT coalesce(sum(qty),0) FROM go_quotes WHERE job=j.id AND claimed=1 AND promo=1) used FROM go_jobs j ORDER BY rowid DESC LIMIT 100');
   const opts=[...items].map(([sku,p])=>`<option value="${sku}">${h(p.name)} · ${money(p.price)} · ${p.n} un. ${sku.startsWith('premium')?' · mínimo '+(p.cost==null?'indisponível':money(floor(p))):''}</option>`).join('');
   const info=[['Entradas',s.joins||0],['Saídas',s.exits||0],['Publicações no grupo',s.posts],['Unidades concluídas',s.n],['Faturamento',money(cents(s.total))],['Margem bruta estimada',money(cents(s.margin||0))]];
   res.send(d.page('Grupo Oficial',`<style>.goGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(255px,100%),1fr));gap:12px}.goGrid .card{margin:0}.goGrid b{font-size:1.3rem;display:block}.goPanel input[type=checkbox]{width:auto}.goPanel label{display:block;margin:10px 0}.goPanel small{display:block;line-height:1.6}.goPanel form{margin:0}.goPanel select{max-width:100%}</style>
   <div class="goPanel"><h1>${subject}</h1><p>${groupState} · <a href="${invite}">Convite do grupo</a> · <a href="/admin/grupo-oficial/convites">📣 Divulgar grupo</a> · <a href="/admin/anuncios">Todas as campanhas</a></p>
   ${req.query.salvo?'<p role="status">Alteração salva. Confira a fila abaixo.</p>':''}
   <div class="goGrid">${info.map(([k,v])=>'<div class="card">'+k+'<b>'+v+'</b></div>').join('')}</div>
   <p>Desde a ativação. Vendas pelos links deste painel no WhatsApp e Telegram, para o mesmo produto em até 30 minutos. Margem em ${s.known} unidades Premium com custo disponível, antes de taxas. eSIM sem custo informado fica fora da margem.</p>
   <div class="goGrid"><div class="card"><h2>Nova publicação</h2>${form('post')}
   <label>Formato<select name="mode" onchange="document.getElementById('goFlash').hidden=this.value!=='flash'"><option value="ad">Anúncio ou estoque</option><option value="catalog">Catálogo · até 15 itens</option><option value="flash">Promoção relâmpago</option></select></label>
   <label>Produto<select name="sku"><option value="">Sem produto</option>${opts}</select></label>
   <label>Texto da publicação<textarea name="text" maxlength="1500" rows="3" placeholder="Preço, estoque e link entram automaticamente ao escolher um produto"></textarea></label>
   <div id="goFlash" hidden><label>Preço promocional em reais<input name="price" inputmode="decimal"></label><label>Limite de unidades<input name="qty" type="number" min="1" value="1"></label><label>Duração em minutos<input name="duration" type="number" min="5" max="10080" value="120"></label><small>Desconto exclusivo pelo link. A confirmação reserva a quantidade, inclusive para Pix. Confira o custo do eSIM. A regra de R$ 26 vale para Premium.</small></div>
   <label>Agendar em Brasília · vazio envia no próximo ciclo<input type="datetime-local" name="date"></label>
   <label><input type="checkbox" checked name="wa"> Grupo oficial WhatsApp</label><label><input type="checkbox" name="tg"> Canal oficial Telegram</label>
   <button>Publicar ou agendar</button></form></div>
   <div class="card"><h2>Automações</h2>${form('settings')}${Object.entries(flags).map(([k,label])=>`<label><input type="checkbox" name="${k}" ${c[k]?'checked':''}> ${label}</label>`).join('')}
   <small>Destaques às 8h, 10h, 12h, 15h, 18h e 20h de Brasília, conforme limite. Espelhamento de campanhas do sistema e anúncios manuais ficam fora do limite.</small>
   <label>Máximo em 24 horas<input type="number" name="limit" min="1" max="24" value="${c.limit}"></label>
   <label>Intervalo mínimo em minutos<input type="number" name="gap" min="5" max="1440" value="${c.gap}"></label>
   <label>Aumento mínimo do estoque (retorno do zero sempre conta)<input type="number" name="threshold" min="1" max="10000" value="${c.threshold}"></label>
   <button>Salvar automações</button></form></div></div>
   ${t?'<div class="card"><h2>Boas-vindas</h2>'+form('welcome')+'<p>O bot inclui a menção no início.</p><textarea name="text" rows="6" required maxlength="3000">'+h(t.mensagem)+'</textarea><button>Salvar mensagem</button></form></div>':'<p>Confira o rascunho de boas-vindas.</p>'}
   <div class="card"><h2>Fila e histórico</h2><p>Horário de Brasília. Incerto indica envio sem confirmação. Confira o canal antes de repetir.</p><div style="overflow:auto"><table><tr><th>Início</th><th>Conteúdo</th><th>WhatsApp</th><th>Telegram</th><th>Situação</th></tr>
   ${jobs.map(j=>`<tr><td>${date(j.due)}</td><td>${h(items.get(j.sku)?.name||j.sku||'')} ${h(String(parse(j.body).text||'').slice(0,90))}${j.price?'<br>'+money(j.price)+' até '+date(j.until_at)+' · '+j.used+'/'+j.cap:''}</td><td>${j.wa}</td><td>${j.tg}</td><td>${j.stopped?'Encerrado':j.price||[j.wa,j.tg].includes('fila')?form('stop')+'<input type="hidden" name="id" value="'+h(j.id)+'"><button>Encerrar</button></form>':'Processado'}</td></tr>`).join('')}</table></div></div></div>`));
  }));
 }
 function start(){if(timer)return;timer=setInterval(()=>tick().catch(e=>console.error('GRUPO_OFICIAL',e.code||'indisponível')),60000);timer.unref()}
 async function alignVivo(){
  if(await d.getConfig('go_vivo70_v1',''))return;
  const row=await get("SELECT nome,mensagem FROM campanhas_anuncios WHERE id=38");
  if(row&&/vivo\s*70\s*gb/i.test(row.nome)&&/vivo\s*60\s*gb/i.test(row.mensagem)){
   await run('UPDATE campanhas_anuncios SET mensagem=? WHERE id=38 AND nome=? AND mensagem=?',[row.mensagem.replace(/(vivo\s*)60\s*gb/ig,'$1'+'70 GB'),row.nome,row.mensagem]);
  }
  const check=await get("SELECT nome,mensagem FROM campanhas_anuncios WHERE id=38");
  if(check&&[check.nome,check.mensagem].every(t=>/vivo\s*70\s*gb/i.test(t))){
   console.log('GRUPO_OFICIAL VIVO 70 GB confirmado');
   await d.setConfig('go_vivo70_v1','1');
  }
 }
 return {target,alignVivo,mount,start,init,claim,quote,event,visit,mirror,tick,stats,change,config,catalog,enqueue};
}
module.exports={create};
