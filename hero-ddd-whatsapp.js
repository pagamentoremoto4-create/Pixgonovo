'use strict';
const crypto=require('crypto');
const DEFAULT_PHONE='557597079909';
const digits=v=>String(v||'').replace(/\D/g,'');
function createDDDWhatsApp(d){let schema,notifying=false;
 async function init(){if(!schema)schema=d.run('CREATE TABLE IF NOT EXISTS hero_ddd_wa(phone TEXT PRIMARY KEY,quote_id TEXT,job_id INTEGER,fingerprint TEXT)').catch(e=>{schema=null;throw e;});return schema;}
 async function settings(){return {enabled:(await d.config('hero_ddd_whatsapp_enabled','1'))==='1',phone:digits(await d.config('hero_ddd_whatsapp_phone',DEFAULT_PHONE))};}
 async function allowed(phone){const c=await settings();return c.enabled&&digits(phone)===c.phone&&/^55\d{10,11}$/.test(c.phone);}
 function render({job,slots}){const slotState={ready:'Aguardando compra',buying:'Comprando',waiting:'Aguardando próxima rodada',candidate:'DDD encontrado',replacing:'Trocando número',sms:'SMS recebido',canceling:'Cancelando',canceled:'Cancelamento confirmado',cancel_pending:'Cancelamento em conferência',finishing:'Finalizando',finished:'Finalizado',unused:'Não comprado',uncertain:'Conferência necessária'};const state={searching:'Buscando',found:'DDD encontrado',stopping:'Encerrando / conferindo',review:'Conferir no site da Hero',closed:'Encerrado',closed_reviewed:'Conferência encerrada'};return `🧪 TESTE DDD #${job.id}\n🎯 DDD: ${job.ddd}\n📌 ${state[job.state]||job.state}\n\n`+slots.map(s=>`${s.lane+1}. ${s.phone?'+'+String(s.phone).replace(/^\+/,''):'Número ainda não confirmado'}${job.winner===s.id?' ⭐':''}\nID Hero: ${s.activation_id||'—'}\nEstado: ${slotState[s.state]||s.state} • rodada ${s.rounds}/5${s.sms_code?'\n📩 SMS: '+s.sms_code:''}${s.last_error?'\n⚠️ '+s.last_error:''}`).join('\n\n')+'\n\n/ddd status — acompanhar\n/ddd parar — parar e cancelar os elegíveis\n/ddd finalizar 1 — finalizar a faixa 1 após SMS\n/ddd conferido — somente após tratar todas as ativações na Hero';}
 async function send(phone,text){const ok=await d.send('wa:'+phone,text);if(!ok)throw Error('Envio WhatsApp não confirmado. Confira o teste no painel.');}
 async function show(phone,jobId){const value=await d.test.inspect(jobId);await send(phone,render(value));await d.run('UPDATE hero_ddd_wa SET fingerprint=? WHERE phone=?',[fingerprint(value),phone]);}
 function fingerprint(v){return crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');}
 async function handle(phone,input){
  const text=String(input||'').trim();if(!/^\/(?:ddd|testedd)(?:\s|$)/i.test(text))return false;
  if(!await allowed(phone))return true;phone=digits(phone);await init();
  const command=text.replace(/^\/(?:ddd|testedd)\s*/i,'').toLowerCase();
  try{
   if(/^\d{2}$/.test(command)){
    const q=await d.test.quote(command,3);
    await d.run('INSERT INTO hero_ddd_wa(phone,quote_id) VALUES(?,?) ON CONFLICT(phone) DO UPDATE SET quote_id=excluded.quote_id',[phone,q.id]);
    await send(phone,`🧪 BUSCA EXPERIMENTAL — DDD ${q.ddd}\n\nAté ${q.slots} ativações com saldo REAL da Hero.\nTeto unitário: US$ ${Number(q.max_cost).toFixed(4)}\nCompras iniciais: até US$ ${(q.slots*q.max_cost).toFixed(4)} (aprox. ${d.brl(q.slots*q.max_cost*q.fx)}).\n\nAté 10 minutos e 5 rodadas por faixa (compra + até 4 trocas). Sem garantia de encontrar o DDD. Cancelamento/devolução dependem da Hero; SMS impede cancelamento. Nenhum cliente será cobrado.\n\nPara autorizar as compras e tentativas reais, envie:\n/ddd confirmar\n\nCotação válida por 2 minutos. Para desistir desta cotação: /ddd sair`);return true;
   }
   const s=await d.get('SELECT * FROM hero_ddd_wa WHERE phone=?',[phone]);
   if(command==='sair'){await d.run('UPDATE hero_ddd_wa SET quote_id=NULL WHERE phone=?',[phone]);await send(phone,'Cotação descartada. Uma busca já iniciada só para com /ddd parar.');return true;}
   if(command==='confirmar'){
    if(!s?.quote_id)throw Error('Envie /ddd 75 para consultar e confirmar uma nova cotação.');
    const job=await d.test.start(s.quote_id);await d.run('UPDATE hero_ddd_wa SET job_id=?,fingerprint=NULL WHERE phone=?',[job.id,phone]);
    await send(phone,'🧪 Busca #'+job.id+' iniciada. Acompanhe com /ddd status ou pelo painel.');
    d.test.tick().then(notify).catch(()=>{});return true;
   }
   if(!s?.job_id){await send(phone,'Envie /ddd 75 para consultar o custo da busca pelo DDD 75.');return true;}
   if(command==='parar')await d.test.stop(s.job_id);
   else if(/^finalizar [1-3]$/.test(command)){const v=await d.test.inspect(s.job_id),slot=v.slots.find(x=>x.lane===Number(command.split(' ')[1])-1);if(!slot)throw Error('Faixa não encontrada.');await d.test.finish(s.job_id,slot.id);}
   else if(command==='conferido')await d.test.closeReviewed(s.job_id);
   else if(command!=='status'){await send(phone,'Comandos de teste: /ddd 75, /ddd confirmar, /ddd status, /ddd parar e /ddd finalizar 1.');return true;}
   await show(phone,s.job_id);
  }catch(e){await send(phone,'⚠️ '+String(e.message).slice(0,220));}
  return true;
 }
 async function notify(){if(notifying)return;notifying=true;try{await init();const rows=await d.all('SELECT * FROM hero_ddd_wa WHERE job_id IS NOT NULL');for(const row of rows){if(!await allowed(row.phone))continue;const v=await d.test.inspect(row.job_id);if(fingerprint(v)!==row.fingerprint)await show(row.phone,row.job_id);}}finally{notifying=false;}}
 return {init,settings,allowed,handle,notify};
}
module.exports={createDDDWhatsApp,DEFAULT_PHONE};
