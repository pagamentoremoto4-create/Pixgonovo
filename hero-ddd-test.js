'use strict';
const crypto = require('crypto');
const {tx} = require('./esim-fulfillment');
const protocol = require('./hero-sms-protocol');
const DDDS = [11,12,13,14,15,16,17,18,19,21,22,24,27,28,31,32,33,34,35,37,38,41,42,43,44,45,46,47,48,49,51,53,54,55,61,62,63,64,65,66,67,68,69,71,73,74,75,77,79,81,82,83,84,85,86,87,88,89,91,92,93,94,95,96,97,98,99];
const INTERVAL = 120000, DURATION = 600000;
function validDDD(v) { return DDDS.includes(Number(v)) && /^\d{2}$/.test(String(v)); }
function phoneDDD(v) { const p=String(v||'').replace(/^\+/, '');return /^55\d{11}$/.test(p)?p.slice(2,4):null; }
function exclusions(ddd,lane) {
 if(!validDDD(ddd)||!Number.isInteger(lane)||lane<0||lane>2)throw Error('DDD ou faixa inválida.');
 const other=DDDS.filter(x=>String(x)!==String(ddd));return other.slice(lane*20,lane*20+20).map(x=>'55'+x).join(',');
}
function safeError(e) { return String(e?.message||'Falha no fornecedor').replace(/api[_-]?key[=:]\s*[^\s&]+/gi,'api_key=[oculta]').replace(/https?:\/\/\S+/g,'[URL omitida]').slice(0,220); }
function createDDDTest(d) {
 const now=d.now||Date.now;let schema,running=false;
 async function init() {
  if(!schema)schema=(async()=>{
   await d.run(`CREATE TABLE IF NOT EXISTS hero_ddd_quotes(id TEXT PRIMARY KEY,ddd TEXT NOT NULL,slots INTEGER NOT NULL,max_cost REAL NOT NULL,fx REAL NOT NULL,expires_ms INTEGER NOT NULL)`);
   await d.run(`CREATE TABLE IF NOT EXISTS hero_ddd_jobs(id INTEGER PRIMARY KEY AUTOINCREMENT,quote_id TEXT UNIQUE NOT NULL,ddd TEXT NOT NULL,slot_count INTEGER NOT NULL,max_cost REAL NOT NULL,fx REAL NOT NULL,state TEXT NOT NULL,winner INTEGER,created_ms INTEGER NOT NULL,deadline_ms INTEGER NOT NULL,last_error TEXT)`);
   await d.run(`CREATE TABLE IF NOT EXISTS hero_ddd_slots(id INTEGER PRIMARY KEY AUTOINCREMENT,job_id INTEGER NOT NULL,lane INTEGER NOT NULL,state TEXT NOT NULL,activation_id TEXT,phone TEXT,excluded TEXT NOT NULL,rounds INTEGER NOT NULL DEFAULT 0,next_ms INTEGER NOT NULL DEFAULT 0,sms_code TEXT,last_error TEXT,UNIQUE(job_id,lane))`);
   await d.run(`CREATE TABLE IF NOT EXISTS hero_ddd_events(id INTEGER PRIMARY KEY AUTOINCREMENT,job_id INTEGER NOT NULL,slot_id INTEGER,action TEXT NOT NULL,activation_id TEXT,phone TEXT,note TEXT,at_ms INTEGER NOT NULL)`);
   // No blind repeat of a provider mutation after a process interruption.
   const interrupted=await d.all("SELECT * FROM hero_ddd_slots WHERE state IN ('buying','replacing','canceling','finishing')");
   for(const s of interrupted){await d.run("UPDATE hero_ddd_slots SET state='uncertain',last_error='Operação interrompida. Confira a ativação no fornecedor.' WHERE id=?",[s.id]);await d.run("UPDATE hero_ddd_jobs SET state='review',last_error='Operação sem resposta definitiva; conferir no fornecedor.' WHERE id=?",[s.job_id]);}
  })().catch(e=>{schema=null;throw e;});return schema;
 }
 async function event(job,slot,action,activation,phone,note='') { await d.run('INSERT INTO hero_ddd_events(job_id,slot_id,action,activation_id,phone,note,at_ms) VALUES(?,?,?,?,?,?,?)',[job,slot,action,activation||null,phone||null,String(note).slice(0,220),now()]); }
 async function quote(ddd,slots=3) {
  await init();slots=Number(slots);ddd=String(ddd);
  if(!validDDD(ddd)||!Number.isInteger(slots)||slots<1||slots>3)throw Error('Escolha um DDD brasileiro válido e de uma a três ativações.');
  const offer=await d.offer();const cost=Number(offer.cost),fx=Number(offer.quote?.fx);
  if(!Number.isFinite(cost)||cost<0.0067||!Number.isFinite(fx)||fx<=0||Number(offer.stock)<slots)throw Error('Oferta Brasil indisponível para essa quantidade. Sincronize estoque e cotação.');
  const id=crypto.randomBytes(20).toString('hex');await d.run('INSERT INTO hero_ddd_quotes VALUES(?,?,?,?,?,?)',[id,ddd,slots,cost,fx,now()+120000]);return d.get('SELECT * FROM hero_ddd_quotes WHERE id=?',[id]);
 }
 async function start(id) {
  await init();const previous=await d.get('SELECT * FROM hero_ddd_jobs WHERE quote_id=?',[id]);if(previous)return previous;
  const q=await d.get('SELECT * FROM hero_ddd_quotes WHERE id=?',[String(id)]);
  if(!q||q.expires_ms<now())throw Error('Cotação expirada. Consulte o custo novamente.');
  const fresh=await d.offer();if(Number(fresh.cost)>q.max_cost||Number(fresh.stock)<q.slots)throw Error('Preço ou estoque mudou. Consulte e confirme novamente.');
  const job=await tx(d.filename,async({run,get})=>{
   const old=await get('SELECT * FROM hero_ddd_jobs WHERE quote_id=?',[q.id]);if(old)return old;
   if(await get("SELECT id FROM hero_ddd_jobs WHERE state NOT IN ('closed','closed_reviewed') LIMIT 1"))throw Error('Encerre e confira a busca anterior antes de iniciar outra.');
   const at=now(),r=await run("INSERT INTO hero_ddd_jobs(quote_id,ddd,slot_count,max_cost,fx,state,created_ms,deadline_ms) VALUES(?,?,?,?,?,'searching',?,?)",[q.id,q.ddd,q.slots,q.max_cost,q.fx,at,at+DURATION]);
   for(let lane=0;lane<q.slots;lane++)await run("INSERT INTO hero_ddd_slots(job_id,lane,state,excluded) VALUES(?,?,'ready',?)",[r.lastID,lane,exclusions(q.ddd,lane)]);
   return get('SELECT * FROM hero_ddd_jobs WHERE id=?',[r.lastID]);
  });
  return job;
 }
 async function uncertain(job,s,error) {
  await d.run("UPDATE hero_ddd_slots SET state='uncertain',last_error=? WHERE id=?",[safeError(error),s.id]);
  await d.run("UPDATE hero_ddd_jobs SET state='review',last_error=? WHERE id=?",['Resposta incerta; confira todas as ativações na Hero antes de continuar.',job.id]);
 }
 async function accept(job,s,row,isReplacement=false) {
  const p=isReplacement?protocol.parseReplacement(row,s.activation_id,{allowMissingPhone:true}):protocol.parsePurchasedActivation(row);
  const id=p.activationId,phone=p.phone??p.phoneNumber;
  // Save incomplete IDs before raising an uncertainty; never buy again to replace them.
  await d.run('UPDATE hero_ddd_slots SET activation_id=?,phone=? WHERE id=?',[id,phone||null,s.id]);
  await event(job.id,s.id,isReplacement?'replace_result':'buy_result',id,phone);
  if(!phone||!phoneDDD(phone))throw Error('Número brasileiro não confirmado na resposta. Confira na Hero.');
  const match=phoneDDD(phone)===job.ddd;
  await d.run("UPDATE hero_ddd_slots SET state=?,rounds=rounds+1,next_ms=?,last_error=NULL WHERE id=?",[match?'candidate':'waiting',now()+INTERVAL,s.id]);
  if(match)await d.run("UPDATE hero_ddd_jobs SET state='found',winner=COALESCE(winner,?) WHERE id=? AND state IN ('searching','found')",[s.id,job.id]);
 }
 async function purchase(job,s) {
  if(job.state!=='searching'||now()>=job.deadline_ms)return;
  const claim=await d.run("UPDATE hero_ddd_slots SET state='buying' WHERE id=? AND state='ready'",[s.id]);if(!claim.changes)return;
  await event(job.id,s.id,'buy_requested',null,null);
  try {const r=await d.api('POST','/activations',{service:'wa',country:73,amount:1,verificationType:'sms',maxPrice:job.max_cost,phoneException:s.excluded,resellerUserId:'ddd_'+job.id+'_'+s.lane});await accept(job,s,r);}
  catch(e){await uncertain(job,s,e);}
 }
 async function status(job,s) {
  const raw=protocol.compatibilityText(await d.compat('getStatus',{id:s.activation_id}));
  if(raw.startsWith('STATUS_OK:')) {await d.run("UPDATE hero_ddd_slots SET state='sms',sms_code=?,last_error=NULL WHERE id=?",[raw.slice(10),s.id]);return 'sms';}
  if(raw==='STATUS_CANCEL'){await d.run("UPDATE hero_ddd_slots SET state='canceled',last_error=NULL WHERE id=?",[s.id]);return 'canceled';}
  if(raw==='STATUS_FINISH'){await d.run("UPDATE hero_ddd_slots SET state='finished',last_error=NULL WHERE id=?",[s.id]);return 'finished';}
  if(!/^STATUS_WAIT_(CODE|RETRY|RESEND)(:.*)?$/.test(raw))throw Error('Estado da ativação não confirmado: '+raw.slice(0,80));
  if(s.sms_code||s.state==='sms')return 'sms';
  const otps=await d.api('GET','/activations/'+encodeURIComponent(s.activation_id)+'/otp?size=25&page=1');
  if(!Array.isArray(otps?.data))throw Error('Lista de SMS não confirmada; nenhuma troca ou cancelamento foi enviada.');
  const received=otps.data.find(x=>x&&(!x.type||x.type==='sms'));
  if(received){await d.run("UPDATE hero_ddd_slots SET state='sms',sms_code=?,last_error=NULL WHERE id=?",[protocol.smsCode({data:received})||null,s.id]);return 'sms';}
  if(Number(otps.meta?.total)>0)throw Error('Histórico de SMS incompleto; conferir na Hero.');
  return 'waiting';
 }
 async function cancel(job,s) {
  if(!s.activation_id)return;
  const state=await status(job,s);if(state!=='waiting')return;
  const claim=await d.run("UPDATE hero_ddd_slots SET state='canceling' WHERE id=? AND state IN ('waiting','candidate','cancel_pending')",[s.id]);if(!claim.changes)return;
  await event(job.id,s.id,'cancel_requested',s.activation_id,s.phone);
  try {
   // The supplier still decides eligibility, including a newly arrived SMS.
   const raw=protocol.compatibilityText(await d.compat('setStatus',{id:s.activation_id,status:8}));
   await d.run("UPDATE hero_ddd_slots SET state=?,last_error=? WHERE id=?",[raw==='ACCESS_CANCEL'?'canceled':'cancel_pending',raw==='ACCESS_CANCEL'?null:'Cancelamento não confirmado: '+raw.slice(0,120),s.id]);
  }catch(e){await d.run("UPDATE hero_ddd_slots SET state='cancel_pending',last_error=? WHERE id=?",[safeError(e),s.id]);}
 }
 async function replace(job,s) {
  if(s.rounds>=5||now()<s.next_ms||job.state!=='searching'||now()>=job.deadline_ms)return;
  const claim=await d.run("UPDATE hero_ddd_slots SET state='replacing' WHERE id=? AND state='waiting'",[s.id]);if(!claim.changes)return;
  await event(job.id,s.id,'replace_requested',s.activation_id,s.phone);
  try {await accept(job,s,await d.api('POST','/activations/'+encodeURIComponent(s.activation_id)+'/replace'),true);}
  catch(e){await uncertain(job,s,e);}
 }
 async function inspect(jobId) {
  await init();const job=await d.get('SELECT * FROM hero_ddd_jobs WHERE id=?',[jobId]);if(!job)throw Error('Busca não encontrada.');
  const slots=await d.all('SELECT * FROM hero_ddd_slots WHERE job_id=? ORDER BY lane',[job.id]);return {job,slots};
 }
 async function stop(id) {
  await init();await d.run("UPDATE hero_ddd_jobs SET state='stopping' WHERE id=? AND state IN ('searching','found','review')",[id]);
 }
 async function finish(jobId,slotId) {
  const {job,slots}=await inspect(jobId),s=slots.find(x=>x.id===Number(slotId));
  if(!s||!s.activation_id||!['waiting','candidate','sms','finished'].includes(s.state)||['closed','closed_reviewed'].includes(job.state))throw Error('Ativação indisponível.');
  const st=await status(job,s);if(st==='finished')return;if(st!=='sms')throw Error('Sem SMS: solicite cancelamento, quando permitido.');
  const claim=await d.run("UPDATE hero_ddd_slots SET state='finishing' WHERE id=? AND state='sms'",[s.id]);if(!claim.changes)return;
  await event(job.id,s.id,'finish_requested',s.activation_id,s.phone);
  try{await d.api('POST','/activations/'+encodeURIComponent(s.activation_id)+'/finish');await d.run("UPDATE hero_ddd_slots SET state='finished',last_error=NULL WHERE id=?",[s.id]);}
  catch(e){await uncertain(job,s,e);}
 }
 async function closeReviewed(id) {
  const {job,slots}=await inspect(id);
  if(slots.some(s=>['buying','replacing','canceling','finishing'].includes(s.state)))throw Error('Aguarde a operação em andamento.');
  if(job.state==='searching')throw Error('Pare a busca antes de encerrar a conferência.');
  await event(job.id,null,'admin_review_closed',null,null,'Administrador conferiu e tratou todas as ativações no fornecedor.');
  await d.run("UPDATE hero_ddd_jobs SET state='closed_reviewed' WHERE id=?",[id]);
 }
 async function tick() {
  await init();if(running)return;running=true;
  try {
   const jobs=await d.all("SELECT * FROM hero_ddd_jobs WHERE state NOT IN ('closed','closed_reviewed') ORDER BY id");
   for(let job of jobs) {
    if(job.state==='searching'&&now()>=job.deadline_ms){await stop(job.id);job=(await inspect(job.id)).job;}
    // Only initial requests are parallel. Each slot is claimed persistently once.
    if(job.state==='searching')await Promise.all((await inspect(job.id)).slots.filter(s=>s.state==='ready').map(s=>purchase(job,s)));
    let snapshot=await inspect(job.id);job=snapshot.job;
    for(let s of snapshot.slots) {
     if(s.state==='ready'&&job.state!=='searching'){await d.run("UPDATE hero_ddd_slots SET state='unused' WHERE id=? AND state='ready'",[s.id]);continue;}
     if(!s.activation_id||['uncertain','canceled','finished','unused','buying','replacing','canceling','finishing'].includes(s.state))continue;
     try {
      if(s.state==='cancel_pending') {await status(job,s);continue;} // no repeated mutation after an ambiguous cancellation
      const st=await status(job,s);if(st!=='waiting')continue;
      if(job.state==='found'&&job.winner===s.id)continue;
      if(job.state==='stopping'||job.state==='found'){await cancel(job,s);continue;}
      if(job.state==='searching')await replace(job,s);
     }catch(e){await d.run('UPDATE hero_ddd_slots SET last_error=? WHERE id=?',[safeError(e),s.id]);}
     job=(await inspect(job.id)).job;
    }
    snapshot=await inspect(job.id);
    if(['stopping','found'].includes(snapshot.job.state)&&snapshot.slots.every(s=>['canceled','finished','unused'].includes(s.state)))await d.run("UPDATE hero_ddd_jobs SET state='closed' WHERE id=?",[job.id]);
   }
  }finally{running=false;}
 }
 return {init,quote,start,inspect,stop,finish,closeReviewed,tick};
}
module.exports={DDDS,validDDD,phoneDDD,exclusions,createDDDTest};
