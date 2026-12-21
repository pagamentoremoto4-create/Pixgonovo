'use strict';
const {chunks}=require('./consultavip-tech');
const none={inline_keyboard:[]};
function actions(kind,id,phase){const end=[{text:'🔎 Nova consulta',callback_data:kind==='d'?'cv44_devices_0':'cv_consultar'},{text:'🏠 Menu principal',callback_data:'cv_menu'}];if(phase==='done')return {inline_keyboard:[end]};const rows=[];if(phase==='failed')rows.push([{text:'🔄 Refazer consulta',callback_data:`cv47_again_${kind}_${id}`}]);if(phase==='uncertain')rows.push([{text:'🔄 Verificar andamento',callback_data:`cv47_check_${kind}_${id}`}]);if(phase==='delivery_uncertain')rows.push([{text:'📄 Reenviar resultado',callback_data:`cv47_resend_${kind}_${id}`}]);rows.push([{text:'🆘 Suporte',callback_data:'cv_suporte'},{text:'🏠 Menu principal',callback_data:'cv_menu'}]);return {inline_keyboard:rows};}
function radarProgress(phase){
 const received=['rendering','done','delivery_uncertain'].includes(phase);
 const waiting=['pending','processing'].includes(phase);
 const sent=received||waiting?'🟢 Solicitação enviada':phase==='sending'?'🟡 Enviando solicitação':phase==='failed'?'🔴 Solicitação não concluída':'🟡 Envio em conferência';
 return [
  '🟢 Dados validados',
  sent,
  received?'🟢 Resposta da API recebida':waiting?'🟡 Aguardando resposta da API':'⚪ Resposta da API',
  (received?'🟢':'⚪')+' Resultado disponível',
  ''
 ];
}
function text(card,phase){const titles={sending:'📨 Enviando solicitação',pending:'🕓 Aguardando processamento',processing:'⚙️ Em processamento',rendering:'📄 Preparando seu resultado',done:'✅ Concluída',failed:'❌ Não foi possível concluir',uncertain:'🟡 Solicitação em conferência',delivery_uncertain:'📄 Resultado disponível · entrega em conferência'};let fields={};try{fields=JSON.parse(card.fields_json||'{}');}catch(_){}const entries=Object.entries(fields).map(([k,v])=>`${String(k).slice(0,70)}: ${(card.kind==='d'?require('./consultavip-radar').mask(v):String(v)).slice(0,350)}`);const details={pending:'Solicitação recebida pelo serviço.',processing:card.kind==='d'?'O serviço está analisando sua consulta.':'Aguarde o retorno da consulta.',rendering:'O resultado foi recebido. Aguarde a entrega.',done:'Seu resultado está abaixo. 👇',failed:'Confira o retorno do serviço ou fale com o suporte.',uncertain:'Aguardando confirmação. Não envie a consulta novamente.',delivery_uncertain:'O resultado já existe. Confira as mensagens antes de reenviar.'};return [(card.kind==='d'?'📡 CONSULTA VIP — RADAR':'🔎 CONSULTA'),'━━━━━━━━━━━━━━━━━━',`📋 Consulta #${card.request_id}`,`🔎 Serviço: ${String(card.title||'Consulta').slice(0,180)}`,...entries,'',...(card.kind==='d'?radarProgress(phase):[]),card.kind==='d'&&['pending','processing'].includes(phase)?'⚙️ Processando consulta…':(phase==='processing'&&card.kind==='y'?'⏳ Consultando…':titles[phase]||titles.pending),details[phase]||''].join('\n').slice(0,3800);}
function create(d){let ready;const drafts=new Map(),locks=new Set(),edits=new Map();const bot=()=>d.bot();
 async function init(){return ready||(ready=(async()=>{await d.run(`CREATE TABLE IF NOT EXISTS consultavip47_cards(kind TEXT,request_id INTEGER,uid TEXT,title TEXT,fields_json TEXT,phase TEXT,message_id TEXT,shown_phase TEXT DEFAULT '',card_state TEXT DEFAULT 'new',updated_at TEXT DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(kind,request_id))`);await d.run(`CREATE TABLE IF NOT EXISTS consultavip47_retries(kind TEXT,source_id INTEGER,uid TEXT,child_id INTEGER,state TEXT DEFAULT 'claimed',created_at TEXT DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(kind,source_id))`);})().catch(e=>{ready=null;throw e;}));}
 async function retire(message){if(!message?.message_id)return;try{await bot().editMessageReplyMarkup(none,{chat_id:message.chat.id,message_id:message.message_id});}catch(_){}}
 async function prompt(uid,title,body,markup,message){if(message)await retire(message);const old=drafts.get(String(uid));const value=`${title}\n━━━━━━━━━━━━━━━━━━\n\n${body}`;if(old){try{await require('./consultavip-radar').withLimitRetry(()=>bot().editMessageText(value,{chat_id:uid,message_id:old,reply_markup:markup}));return;}catch(e){if(/message is not modified/i.test(String(e.message)))return;if(!/message to edit not found|message can't be edited/i.test(String(e.message)))throw e;}}
 const sent=await require('./consultavip-radar').withLimitRetry(()=>bot().sendMessage(uid,value,{reply_markup:markup}));if(sent?.message_id)drafts.set(String(uid),String(sent.message_id));}
 async function cancel(uid){const id=drafts.get(String(uid));drafts.delete(String(uid));if(id)try{await bot().editMessageReplyMarkup(none,{chat_id:uid,message_id:id});}catch(_){}}
 async function open(kind,id,uid,title,fields){await init();const draft=drafts.get(String(uid));drafts.delete(String(uid));await d.run(`INSERT OR IGNORE INTO consultavip47_cards(kind,request_id,uid,title,fields_json,phase,message_id,card_state) VALUES(?,?,?,?,?,'sending',?,?)`,[kind,id,String(uid),title,JSON.stringify(fields),draft||null,draft?'sent':'new']);await update(kind,id,'sending');}
 function update(kind,id,phase){const key=kind+':'+id;const task=(edits.get(key)||Promise.resolve()).catch(()=>{}).then(()=>updateNow(kind,id,phase));edits.set(key,task);task.finally(()=>{if(edits.get(key)===task)edits.delete(key);}).catch(()=>{});return task;}
 async function updateNow(kind,id,phase){await init();const key=kind+':'+id;if(locks.has(key))return;locks.add(key);try{let c=await d.get('SELECT * FROM consultavip47_cards WHERE kind=? AND request_id=?',[kind,id]);if(!c)return;if(c.phase==='done'&&!['done','delivery_uncertain'].includes(phase))return;if(['failed','delivery_uncertain'].includes(c.phase)&&['sending','pending','processing'].includes(phase))return;if(c.phase==='processing'&&['sending','pending'].includes(phase))return;if(c.phase===phase&&c.shown_phase===phase&&c.message_id)return;await d.run('UPDATE consultavip47_cards SET phase=?,updated_at=CURRENT_TIMESTAMP WHERE kind=? AND request_id=?',[phase,kind,id]);if(d.presentStatus&&await d.presentStatus(kind,id,phase,c)){await d.run('UPDATE consultavip47_cards SET shown_phase=? WHERE kind=? AND request_id=?',[phase,kind,id]);return;}const markup=kind==='d'&&['processing','pending'].includes(phase)?{inline_keyboard:[[{text:'🔄 Verificar andamento',callback_data:'cv47_check_d_'+id},{text:'📚 Histórico',callback_data:'cv44_history_0'}]]}:['failed','uncertain','delivery_uncertain'].includes(phase)?actions(kind,id,phase):none;
 if(c.message_id){let missing=false;try{await bot().editMessageText(text(c,phase),{chat_id:c.uid,message_id:c.message_id,reply_markup:markup});await d.run('UPDATE consultavip47_cards SET shown_phase=? WHERE kind=? AND request_id=?',[phase,kind,id]);}catch(e){if(/message is not modified/i.test(String(e.message)))await d.run('UPDATE consultavip47_cards SET shown_phase=? WHERE kind=? AND request_id=?',[phase,kind,id]);else if(/message to edit not found/i.test(String(e.message)))missing=true;else console.log('CV47_CARD_EDIT',kind,id,'UNAVAILABLE');}if(!missing)return;await d.run("UPDATE consultavip47_cards SET message_id=NULL,card_state='new' WHERE kind=? AND request_id=?",[kind,id]);}
 const claim=await d.run("UPDATE consultavip47_cards SET card_state='sending' WHERE kind=? AND request_id=? AND card_state='new'",[kind,id]);if(!claim.changes)return;try{const sent=await bot().sendMessage(c.uid,text(c,phase),{reply_markup:markup});if(!sent?.message_id)throw Error('NO_MESSAGE_ID');await d.run("UPDATE consultavip47_cards SET message_id=?,shown_phase=?,card_state='sent' WHERE kind=? AND request_id=?",[String(sent.message_id),phase,kind,id]);}catch(_){await d.run("UPDATE consultavip47_cards SET card_state='uncertain' WHERE kind=? AND request_id=?",[kind,id]);}
 }finally{locks.delete(key);}}
 async function result(kind,id,uid,value,phase='done'){if(d.presentResult)return d.presentResult(kind,id,uid,value,phase);const parts=chunks(value);for(let i=0;i<parts.length;i++)await bot().sendMessage(uid,parts[i],{reply_markup:i===parts.length-1&&phase==='done'?actions(kind,id,'done'):none});}
 async function callback(q){const m=String(q?.data||'').match(/^cv47_(again|check|resend)_([dy])_(\d+)$/);if(!m)return false;await bot().answerCallbackQuery(q.id).catch(()=>{});if(q.message?.chat?.type!=='private'||String(q.message.chat.id)!==String(q.from?.id))return true;await init();const uid=String(q.from.id),kind=m[2],id=Number(m[3]);const row=await d.source(kind,id);if(!row||row.cliente_jid!==(kind==='d'?'cvtg:':'tg:')+uid)return true;
 const key='retry:'+kind+':'+id;if(locks.has(key))return true;locks.add(key);try{const phase=await d.phase(kind,row);if(m[1]==='check'){await d.refresh(kind,row);return true;}if(['done','delivery_uncertain','rendering'].includes(phase)||m[1]==='resend'){if(['done','delivery_uncertain'].includes(phase))await d.resend(kind,row,uid);else await update(kind,id,phase);return true;}if(phase!=='failed'){await d.refresh(kind,row);return true;}
 const l=await d.license(uid);if(d.licenseStatus(l)!=='ATIVA'){await bot().sendMessage(uid,'⚠️ Sua assinatura não está ativa.',{reply_markup:{inline_keyboard:[[{text:'💳 Planos',callback_data:'cv_planos_individual'}]]}});return true;}
 const claim=await d.run('INSERT OR IGNORE INTO consultavip47_retries(kind,source_id,uid) VALUES(?,?,?)',[kind,id,uid]);if(!claim.changes){const existing=await d.get('SELECT child_id FROM consultavip47_retries WHERE kind=? AND source_id=?',[kind,id]);await bot().sendMessage(uid,existing?.child_id?'A nova tentativa já foi criada: #'+existing.child_id+'. Confira o andamento.':'A tentativa está em conferência. Não envie novamente.',{reply_markup:none});return true;}
 try{await d.retry(kind,row,uid,async child=>{await d.run("UPDATE consultavip47_retries SET child_id=?,state='created' WHERE kind=? AND source_id=?",[child,kind,id]);await retire(q.message);});}finally{await d.run("DELETE FROM consultavip47_retries WHERE kind=? AND source_id=? AND child_id IS NULL",[kind,id]);}
 return true;}finally{locks.delete(key);}}
 let refreshing
 function refresh(activeId){
  if(!refreshing)refreshing=refreshOnce(activeId).catch(async e=>{
   if(e.code!=='SQLITE_BUSY')throw e
   await new Promise(resolve=>setTimeout(resolve,350))
   return refreshOnce(activeId)
  }).finally(()=>{refreshing=null})
  return refreshing
 }
 async function refreshOnce(activeId){await init();
 if(Number.isInteger(activeId)){
  // Um pedido sem sessão após reinício exige conferência. Nunca reenviar aqui.
  await d.run(`UPDATE consultavip47_cards SET phase='uncertain',updated_at=CURRENT_TIMESTAMP
    WHERE kind='y' AND phase IN ('sending','processing') AND request_id<>?
    AND updated_at <= datetime('now','-3 minutes')
    AND NOT EXISTS (SELECT 1 FROM consultavip47_deliveries WHERE id=request_id)
    AND EXISTS (SELECT 1 FROM consultas_assinatura WHERE id=request_id
      AND cliente_jid='tg:' || consultavip47_cards.uid
      AND status IN ('ENVIANDO_TELEGRAM','AGUARDANDO_RESULTADO','RESULTADO_RECEBIDO','ERRO'))`,[activeId]);
 }
 const rows=await d.all("SELECT kind,request_id,phase FROM consultavip47_cards WHERE COALESCE(message_id,'')<>'' AND shown_phase<>phase ORDER BY updated_at LIMIT 10");for(const row of rows)await update(row.kind,row.request_id,row.phase);}
 return {init,retire,prompt,cancel,open,update,result,callback,actions,none,refresh};
}
module.exports={create,actions,text,none};
