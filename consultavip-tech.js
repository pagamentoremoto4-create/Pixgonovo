'use strict';
const radar=require('./consultavip-radar');
const crypto=require('crypto');
const fs=require('fs');
const path=require('path');
const back={inline_keyboard:[[{text:'⬅️ Menu principal',callback_data:'cv_menu'}]]};
function privateOwner(q){return q?.message?.chat?.type==='private'&&String(q.message.chat.id)===String(q.from?.id);}
function chunks(text,max=3500){const out=[];let rest=String(text||'');while(rest.length){let n=Math.min(max,rest.length);if(n<rest.length){const k=rest.lastIndexOf('\n',n-1);if(k>max/2)n=k+1;if(/[\uD800-\uDBFF]/.test(rest[n-1]))n--;}out.push(rest.slice(0,n));rest=rest.slice(n);}return out;}
function create(d){
 let initPromise;const prompts=new Map(),locks=new Set();
 const bot=()=>d.bot();
 const send=(id,text,markup=back)=>bot().sendMessage(id,text,{reply_markup:markup});
 function init(){return initPromise||(initPromise=(async()=>{
 await d.run(`CREATE TABLE IF NOT EXISTS consultavip47_product_snapshots(id INTEGER PRIMARY KEY,uuid TEXT NOT NULL)`);
 await d.run(`CREATE TABLE IF NOT EXISTS consultavip44_results(id INTEGER PRIMARY KEY,body TEXT NOT NULL)`);
 await d.run(`CREATE TABLE IF NOT EXISTS consultavip44_links(telegram_id TEXT PRIMARY KEY,phone TEXT NOT NULL UNIQUE,verified_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
 await d.run(`CREATE TABLE IF NOT EXISTS consultavip44_codes(hash TEXT PRIMARY KEY,telegram_id TEXT NOT NULL UNIQUE,expires INTEGER NOT NULL,created INTEGER NOT NULL)`);
 await d.run(`CREATE TABLE IF NOT EXISTS consultavip44_deliveries(exec_id INTEGER PRIMARY KEY,state TEXT NOT NULL DEFAULT 'pending',updated TEXT DEFAULT CURRENT_TIMESTAMP)`);
 })().catch(e=>{initPromise=null;throw e;}));}
 async function linked(uid){await init();return d.get('SELECT * FROM consultavip44_links WHERE telegram_id=?',[String(uid)]);}
 async function license(uid,chat,fallback){if(chat?.type!=='private')return fallback();const link=await linked(uid);if(!link)return fallback();const a=await d.waLicense(link.phone+'@s.whatsapp.net');return a?{...a,cv44_phone:link.phone}:null;}
 async function usage(l,cmd){if(l?.cv44_phone)return d.waUsage(l.cv44_phone+'@s.whatsapp.net',cmd);return d.run('UPDATE consultavip_licencas SET total_consultas=COALESCE(total_consultas,0)+1,ultima_consulta_em=CURRENT_TIMESTAMP WHERE id=?',[l.id]);}
 async function linkCode(q){if(!privateOwner(q))return send(q.message.chat.id,'Abra o bot no privado para vincular sua assinatura.');await init();const uid=String(q.from.id),now=Date.now();const old=await d.get('SELECT created FROM consultavip44_codes WHERE telegram_id=?',[uid]);if(old&&now-Number(old.created)<60000)return send(uid,'Aguarde um minuto antes de gerar outro código.');const code='CV-'+crypto.randomBytes(5).toString('hex').toUpperCase();const hash=crypto.createHash('sha256').update(code).digest('hex');await d.run('DELETE FROM consultavip44_codes WHERE expires<? OR telegram_id=?',[now,uid]);await d.run('INSERT INTO consultavip44_codes(hash,telegram_id,expires,created) VALUES(?,?,?,?)',[hash,uid,now+300000,now]);return send(uid,'🔗 VINCULAR WHATSAPP\n\nEnvie este código no privado do nosso bot pelo WhatsApp que possui sua assinatura:\n\n'+code+'\n\nVálido por 5 minutos. O vínculo compartilha somente o acesso às consultas; seus saldos continuam separados.');}
 async function confirm(code,phone){if(!/^CV-[A-F0-9]{10}$/i.test(code))return false;await init();const hash=crypto.createHash('sha256').update(code.toUpperCase()).digest('hex');const r=await d.get('SELECT * FROM consultavip44_codes WHERE hash=? AND expires>?',[hash,Date.now()]);if(!r)return {text:'Código inválido ou expirado. Gere outro no Telegram.'};const a=await d.waLicense(phone+'@s.whatsapp.net');if(d.status(a)!=='ATIVA')return {text:'Este WhatsApp não possui assinatura ativa. Ative seu plano e tente novamente.'};const taken=await d.get('SELECT telegram_id FROM consultavip44_links WHERE phone=?',[phone]);if(taken&&taken.telegram_id!==r.telegram_id)return {text:'Este WhatsApp já possui vínculo. Solicite ao administrador a conferência antes de trocar a conta.'};const existing=await linked(r.telegram_id);if(existing&&existing.phone!==phone)return {text:'Esta conta Telegram já possui outro WhatsApp vinculado. Solicite conferência ao suporte.'};await d.run('INSERT OR IGNORE INTO consultavip44_links(telegram_id,phone) VALUES(?,?)',[r.telegram_id,phone]);const verified=await linked(r.telegram_id);if(verified?.phone!==phone)return {text:'Não foi possível confirmar o vínculo. Solicite conferência ao suporte.'};await d.run('DELETE FROM consultavip44_codes WHERE hash=?',[hash]);await send(r.telegram_id,'✅ Assinatura vinculada! Sua validade e seu uso são os mesmos nos dois canais.').catch(()=>{});return {text:'✅ Assinatura de consultas vinculada ao Telegram. Nenhum saldo foi alterado.'};}
 async function commands(){return d.all(`SELECT c.* FROM consulta_dhru_comandos c JOIN servicos_catalogo s ON s.id=c.servico_id AND s.api_provider='DHRU' JOIN dhru_products p ON p.catalogo_id=s.id WHERE c.ativo=1 AND c.servico_id>0 ORDER BY c.id`);}
 async function devices(uid,page=0){
  prompts.delete(uid)
  if(d.ui)await d.ui().cancel(uid)
  return radar.list(bot(),d,uid,await commands(),page)
 }
 async function review(uid,p){
  p.ticket=crypto.randomBytes(10).toString('hex')
  const values=Object.entries(p.values).map(([k,v])=>(d.fieldLabel?d.fieldLabel(k):k)+' · '+v).join('\n')
  if(values.length>3200){prompts.delete(uid);return send(uid,'Dados muito longos para revisão. Recomece a consulta.')}
  const text='Confira antes de enviar\n\n'+values+'\n\nA consulta só será enviada após a confirmação.'
  const markup={inline_keyboard:[
   [{text:'✅ Confirmar consulta',style:'success',callback_data:'cv44_confirm_'+p.ticket}],
   [{text:'✏️ Corrigir',callback_data:'cv44_edit_'+p.ticket},{text:'❌ Cancelar',callback_data:'cv44_cancel'}]
  ]}
  const title='📡 RADAR · '+radar.details(p.c).title
  if(d.ui)return d.ui().prompt(uid,title,text,markup)
  return send(uid,title+'\n'+text,markup)
 }
 async function decide(uid,q,action,ticket){
  const p=prompts.get(uid)
  if(!p||!p.ticket||p.ticket!==ticket||p.expires<=Date.now())return send(uid,'Esta confirmação não está mais disponível. Confira o histórico antes de iniciar outra consulta.')
  delete p.ticket
  if(action==='edit'){
   p.index=0;p.values={};return ask(uid)
  }
  prompts.delete(uid)
  const product=await d.product(p.c.servico_id)
  if(!product||product.product_uuid!==p.p.product_uuid||JSON.stringify(d.fields(product))!==JSON.stringify(p.fields))return send(uid,'Serviço alterado. Escolha a consulta novamente.')
  return execute({from:q.from,chat:q.message.chat},p)
 }
 async function begin(q,id){const uid=String(q.from.id),l=await d.license(uid,q.message.chat);if(d.status(l)!=='ATIVA')return send(uid,'⚠️ Plano inativo. Vincule seu WhatsApp ou escolha um plano.');const c=(await commands()).find(x=>Number(x.id)===Number(id));if(!c)return send(uid,'Consulta indisponível. Escolha novamente.');
 if(radar.details(c).mismatch){prompts.delete(uid);return send(uid,'⚠️ T-mobile STATUS está vinculado ao iCloud. Selecione T_MOBILE para consultar a operadora.',{inline_keyboard:[[{text:'⬅️ Aparelhos',callback_data:'cv44_devices_0'}]]})}
 const p=await d.product(c.servico_id);if(!p)return send(uid,'Serviço indisponível.');const fields=d.fields(p);if(!fields.length)return send(uid,'Este serviço precisa de configuração pelo administrador.');if(prompts.size>1000)for(const[k,v]of prompts)if(v.expires<Date.now())prompts.delete(k);if(prompts.size>1000)return send(uid,'Tente novamente em instantes.');d.cancel(uid);prompts.set(uid,{c,p,fields,values:{},index:0,expires:Date.now()+300000});if(d.ui)await d.ui().retire(q.message);return ask(uid);}
 async function ask(uid,error=''){const p=prompts.get(uid),markup={inline_keyboard:[...(p.fields[p.index].required===false?[[{text:'Pular campo opcional',callback_data:'cv44_skip'}]]:[]),[{text:'❌ Cancelar',callback_data:'cv44_cancel'},{text:'⬅️ Voltar',callback_data:'cv44_devices_0'}]]};const value=(radar.details(p.c).description||'')+'\n\n'+(error?'❌ '+error+'\n\n':'')+d.prompt(p.fields[p.index],p.index,p.fields.length).replace(/\*/g,'');if(d.ui)return d.ui().prompt(uid,'📡 RADAR · '+radar.details(p.c).title,value,markup);return send(uid,value,markup);}
 async function message(msg){const uid=String(msg.from?.id);if(msg.chat?.type!=='private'||String(msg.chat.id)!==uid)return false;const p=prompts.get(uid);if(!p)return false;if(/^\//.test(String(msg.text||''))){prompts.delete(uid);return false;}if(p.expires<Date.now()){prompts.delete(uid);await send(uid,'Solicitação expirada. Escolha novamente.');return true;}if(p.ticket){await send(uid,'Use Confirmar consulta, Corrigir ou Cancelar na mensagem de revisão.');return true;}const text=String(msg.text||'').trim();if(!text||text.length>2000){if(d.ui)await ask(uid,'Envie somente o dado solicitado, com até 2.000 caracteres.');else await send(uid,'Envie somente o dado solicitado, com até 2.000 caracteres.');return true;}try{const f=p.fields[p.index];if(!(f.required===false&&text==='__skip_optional__'))p.values[f.name]=d.validate(f,text);p.index++;if(p.index<p.fields.length){await ask(uid);return true;}}catch(e){if(d.ui)await ask(uid,String(e.message||'Dado inválido.'));else await send(uid,'❌ '+String(e.message||'Dado inválido.'));return true;}await review(uid,p);return true;}
 async function execute(msg,p,onCreated){const uid=String(msg.from.id);if(locks.has(uid))return send(uid,'⏳ Aguarde a consulta anterior.');locks.add(uid);let id;try{const l=await d.license(uid,msg.chat);if(d.status(l)!=='ATIVA')return send(uid,'Assinatura inativa.');if(d.rate&&!d.rate(l.cv44_phone?l.cv44_phone+'@s.whatsapp.net':'cvtg:'+uid,p.c.comando))return send(uid,'Aguarde um instante antes de consultar novamente.');if(!(await commands()).some(c=>Number(c.id)===Number(p.c.id)&&Number(c.servico_id)===Number(p.c.servico_id)))return send(uid,'Consulta desativada. Escolha novamente.');const pending=await d.get(`SELECT id FROM consulta_dhru_execucoes WHERE cliente_jid=? AND status IN ('ENVIANDO','PENDENTE','PROCESSANDO','AGUARDANDO_FEEDBACK','INCERTA') LIMIT 1`,['cvtg:'+uid]);if(pending)return send(uid,'⏳ Consulta #'+pending.id+' em andamento. Confira Meu histórico.');const r=await d.run(`INSERT INTO consulta_dhru_execucoes(comando_id,servico_id,cliente_jid,cliente_nome,grupo_whatsapp,entrada,status) VALUES(?,?,?,?,?,?,'ENVIANDO')`,[p.c.id,p.c.servico_id,'cvtg:'+uid,msg.from.first_name||'Cliente','',JSON.stringify(p.values)]);id=r.lastID;await d.run('INSERT INTO consultavip47_product_snapshots(id,uuid) VALUES(?,?)',[id,p.p.product_uuid]);if(onCreated)await onCreated(id);if(d.ui)await d.ui().open('d',id,uid,radar.details(p.c).title,Object.fromEntries(Object.entries(p.values).map(([k,v])=>[d.fieldLabel?d.fieldLabel(k):k,v]))).catch(()=>{});const result=await d.submit(p.p.product_uuid,p.values,'cvprivate-'+id);await d.run(`UPDATE consulta_dhru_execucoes SET order_uuid=COALESCE(NULLIF(?,''),order_uuid),status=CASE WHEN status='ENVIANDO' THEN 'PENDENTE' ELSE status END,atualizado_em=CURRENT_TIMESTAMP WHERE id=?`,[result.orderUuid||'',id]);await usage(l,p.c.comando);if(d.ui){await d.ui().update('d',id,'pending');return {id};}await send(uid,'⏳ Consulta #'+id+' recebida. O resultado será enviado neste privado.');return {id};}catch(e){if(id)await d.run(`UPDATE consulta_dhru_execucoes SET status=CASE WHEN ? THEN 'ERRO' ELSE 'INCERTA' END,erro=CASE WHEN ? THEN 'O fornecedor recusou a solicitação. Confira os dados ou fale com o suporte.' ELSE 'Envio sem confirmação; conferir no provedor antes de reenviar' END,atualizado_em=CURRENT_TIMESTAMP WHERE id=? AND status='ENVIANDO'`,[e.dhruRejected?1:0,e.dhruRejected?1:0,id]);if(id&&d.ui){await d.ui().update('d',id,e.dhruRejected?'failed':'uncertain');return {id};}return send(uid,id?'Consulta #'+id+' em conferência. Não envie novamente; consulte o suporte.':'Não foi possível iniciar a consulta. Tente novamente.');}finally{locks.delete(uid);}}
 async function feedback(body){const m=String(body?.reference_id||'').match(/^cvprivate-(\d+)$/);if(!m)return false;await init();const id=Number(m[1]),row=await d.get('SELECT * FROM consulta_dhru_execucoes WHERE id=?',[id]);if(!row||!/^cvtg:\d+$/.test(row.cliente_jid))throw Error('Consulta privada não encontrada');const phase=require('./consulta-status').normalize(d.extractStatus(body)),value=d.extractResult(body);if(!phase)return true;const ok=phase==='done',fail=phase==='failed';if(['CONCLUIDA','ERRO'].includes(row.status)){const ledger=await d.get('SELECT state FROM consultavip44_deliveries WHERE exec_id=?',[id]);if(ledger&&ledger.state!=='pending')return true;if((row.status==='CONCLUIDA'&&!ok)||(row.status==='ERRO'&&!fail))return true;}if(row.status==='PROCESSANDO'&&phase==='pending')return true;
 await d.run(`UPDATE consulta_dhru_execucoes SET order_uuid=COALESCE(NULLIF(?,''),order_uuid),status=?,resultado=CASE WHEN ?<>'' THEN ? ELSE resultado END,erro=?,finalizado_em=CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE finalizado_em END,atualizado_em=CURRENT_TIMESTAMP WHERE id=?`,[String(body.order_id||body.order_uuid||''),ok?'CONCLUIDA':fail?'ERRO':phase==='pending'?'PENDENTE':'PROCESSANDO',value,value,fail?value:'',ok||fail,id]);
 if(d.ui)await d.ui().update('d',id,phase);if(!ok&&!fail)return true;
 await d.run('INSERT OR IGNORE INTO consultavip44_deliveries(exec_id) VALUES(?)',[id]);const claim=await d.run(`UPDATE consultavip44_deliveries SET state='sending',updated=CURRENT_TIMESTAMP WHERE exec_id=? AND state='pending'`,[id]);if(!claim.changes)return true;
 try{const uid=row.cliente_jid.slice(5);const result=d.format(value)||'O serviço não retornou resultado.';if(d.ui)await d.ui().result('d',id,uid,result,phase);else {await send(uid,(ok?'✅':'⚠️')+' Consulta #'+id);await require('./dhru-telegram').send(bot(),uid,result,{reply_markup:back});}await d.run("UPDATE consultavip44_deliveries SET state='sent',updated=CURRENT_TIMESTAMP WHERE exec_id=?",[id]);await d.run('UPDATE consulta_dhru_execucoes SET resultado_entregue=1 WHERE id=?',[id]);}
 catch(e){await d.run("UPDATE consultavip44_deliveries SET state='uncertain',updated=CURRENT_TIMESTAMP WHERE exec_id=?",[id]);if(d.ui)await d.ui().update('d',id,'delivery_uncertain');}return true;
 }
 async function retry(row,uid,onCreated){const c=(await commands()).find(x=>Number(x.id)===Number(row.comando_id)&&Number(x.servico_id)===Number(row.servico_id));if(!c)return send(uid,'Serviço alterado ou desativado. Escolha a consulta novamente.');const p=await d.product(c.servico_id);if(!p)return;const original=await d.get('SELECT uuid FROM consultavip47_product_snapshots WHERE id=?',[row.id]);if(original&&original.uuid!==p.product_uuid)return send(uid,'Serviço alterado. Escolha a consulta novamente.');let values;try{values=JSON.parse(row.entrada);for(const f of d.fields(p)){if(f.required!==false&&!String(values[f.name]||'').trim())throw Error('Dados incompletos');if(values[f.name]!=null)values[f.name]=d.validate(f,values[f.name]);}}catch(_){return send(uid,'Confira os dados e escolha a consulta novamente.');}return execute({from:{id:uid,first_name:row.cliente_nome},chat:{type:'private',id:uid}},{c,p,values},onCreated);}
 async function history(uid,page=0){const link=await linked(uid),wa=link?link.phone+'@s.whatsapp.net':'';const rows=await d.all(`SELECT 'd' kind,id,status,criado_em,entrada title FROM consulta_dhru_execucoes WHERE cliente_jid IN (?,?) UNION ALL SELECT 'y' kind,id,status,criado_em,comando title FROM consultas_assinatura WHERE cliente_jid IN (?,?,?) ORDER BY criado_em DESC LIMIT 9 OFFSET ?`,['cvtg:'+uid,wa,'tg:'+uid,wa,link?'wa:'+link.phone:'',Math.max(0,page)*8]);const kb=rows.slice(0,8).map(r=>[{text:'#'+r.id+' • '+String(r.status).slice(0,20)+' • '+String(r.criado_em).slice(0,16),callback_data:'cv44_result_'+r.kind+'_'+r.id}]);const nav=[];if(page)nav.push({text:'⬅️ Anterior',callback_data:'cv44_history_'+(page-1)});if(rows.length>8)nav.push({text:'Próxima ➡️',callback_data:'cv44_history_'+(page+1)});if(nav.length)kb.push(nav);kb.push(back.inline_keyboard[0]);return send(uid,'📚 MEU HISTÓRICO\n'+(rows.length?'Escolha uma consulta:':'Nenhuma consulta registrada.'),{inline_keyboard:kb});}
 async function result(uid,kind,id){const link=await linked(uid),row=await d.get(`SELECT * FROM ${kind==='d'?'consulta_dhru_execucoes':'consultas_assinatura'} WHERE id=?`,[id]);const owns=row&&['cvtg:'+uid,'tg:'+uid,...(link?[link.phone+'@s.whatsapp.net','wa:'+link.phone]:[])].includes(row.cliente_jid);if(!owns)return send(uid,'Consulta não encontrada.');if(kind==='y')return d.historyResult(uid,row);if(d.ui&&['CONCLUIDA','ERRO'].includes(row.status))return d.ui().result('d',row.id,uid,d.format(row.resultado||row.erro||'O serviço não retornou resultado.'));if(d.ui&&row.cliente_jid==='cvtg:'+uid)return send(uid,'Consulta #'+id+' • '+row.status,d.ui().actions('d',id,'uncertain'));await send(uid,'Consulta #'+id+' • '+row.status);await require('./dhru-telegram').send(bot(),uid,d.format(row.resultado||row.erro||'Resultado ainda não disponível.'),{reply_markup:back});}
 async function lastCard(uid){
  if(!d.get)return null;
  try{
   const row=await d.get('SELECT kind,request_id,phase FROM consultavip47_cards WHERE uid=? ORDER BY rowid DESC LIMIT 1',[String(uid)]);
   if(!row)return null;
   const phases={sending:'Enviando',pending:'Aguardando',processing:'Em processamento',rendering:'Preparando resultado',done:'Concluída',failed:'Falha',uncertain:'Em conferência',delivery_uncertain:'Entrega em conferência'};
   return (row.kind==='d'?'Aparelho':'Consulta geral')+' #'+row.request_id+' · '+(phases[row.phase]||'Em conferência');
  }catch(_){return null;}
 }
 async function track(uid){
  const summary=await lastCard(uid);
  return send(uid,summary?'🕘 Última consulta no Telegram\n\n'+summary:'Nenhuma consulta recente disponível. Confira o histórico.',{inline_keyboard:[
   [{text:'🔄 Atualizar',callback_data:'cv44_track'},{text:'📚 Histórico',callback_data:'cv44_history_0'}],
   [{text:'💬 Suporte',callback_data:'cv_suporte'},{text:'🏠 Menu principal',callback_data:'cv_menu'}]
  ]});
 }
 async function callback(q){const key=String(q.data||'');if(!key.startsWith('cv44_'))return false;const ack=bot().answerCallbackQuery(q.id).catch(()=>{});if(!key.startsWith('cv44_devices_'))await ack;if(!privateOwner(q)){await send(q.message.chat.id,'Abra o bot no privado para continuar.');return true;}const uid=String(q.from.id);let m;if((m=key.match(/^cv44_(confirm|edit)_([a-f0-9]{20})$/)))await decide(uid,q,m[1],m[2]);else if(key==='cv44_track')await track(uid);else if(key==='cv44_skip')await message({from:q.from,chat:q.message.chat,text:'__skip_optional__'});else if(key==='cv44_link')await linkCode(q);else if(key==='cv44_cancel'){if(!prompts.has(uid)){await send(uid,'A solicitação já foi enviada ou encerrada. Confira o andamento.');return true;}prompts.delete(uid);d.cancel(uid);if(d.ui)await d.ui().cancel(uid);await send(uid,'Consulta cancelada antes do envio.');}else if(key==='cv44_how')await send(uid,'🔎 COMO USAR\n\n1. Ative um plano ou vincule seu WhatsApp.\n2. Escolha a categoria e a consulta pelos botões.\n3. Envie o dado solicitado e confirme a consulta de aparelho.\n4. Receba o resultado neste privado.\n\nAparelhos e consultas gerais usam as opções habilitadas pelo administrador.');else if((m=key.match(/^cv44_devices_(\d+)$/)))await devices(uid,Number(m[1]));else if((m=key.match(/^cv44_device_(\d+)$/)))await begin(q,Number(m[1]));else if((m=key.match(/^cv44_history_(\d+)$/)))await history(uid,Math.min(10000,Number(m[1])));else if((m=key.match(/^cv44_result_([dy])_(\d+)$/)))await result(uid,m[1],Number(m[2]));return true;}
 const homeJobs=new Map()
 async function menu(chatId,markup,options={}){
  if(!markup?.inline_keyboard?.flat().some(b=>b.callback_data==='cv44_devices_0'))return renderMenu(chatId,markup,options)
  const key=String(chatId)
  if(!homeJobs.has(key))homeJobs.set(key,radar.withLimitRetry(()=>renderMenu(chatId,markup,options)).finally(()=>homeJobs.delete(key)))
  return homeJobs.get(key)
 }
 async function renderMenu(chatId,markup,options={}){
  const rows=markup?.inline_keyboard||[];
  const buttons=rows.flat();
  const find=key=>buttons.find(b=>b.callback_data===key);
  const home=/^[1-9]\d*$/.test(String(chatId)) && find('cv44_devices_0') && find('cv_consultar');
  if(home && typeof bot().sendAnimation==='function'){
   const full=options.text||'💎 CONSULTAVIP';
   const lines=full.split('\n');
   const greeting=lines.find(line=>line.startsWith('👋 Olá, '));
   const states={'🟢 Plano: ativo':'💎 VIP ativo','🟠 Plano: vencido':'🟠 VIP vencido','⏸️ Plano: suspenso':'⏸️ VIP suspenso','💎 Nenhum plano ativo':'💎 Sem plano ativo'};
   const state=lines.find(line=>Object.hasOwn(states,line));
   const date=lines.find(line=>/^📅 Vencimento: \d{2}\/\d{2}\/\d{4}$/.test(line))?.slice(-10);
   const until=state==='🟢 Plano: ativo'&&date?' até '+date:'';
   const text=greeting&&state?[greeting,'🆔 ID: '+chatId,states[state]+until].join('\n'):full;
   // Telegram offsets and JS string lengths both count UTF-16 code units.
   const entity=greeting&&state?{caption_entities:JSON.stringify([{
    type:'code',offset:greeting.length+'\n🆔 ID: '.length,length:String(chatId).length
   }])}:{};
   options={...options,text,...entity};
   const animation=path.join(__dirname,'consulta-diamante.mp4');
   const labels={cv44_devices_0:'📱 Consultar aparelho',cv_consultar:'🔎 Consultas gerais',cv44_history_0:'📚 Histórico',cv44_link:'🔗 WhatsApp',cv_suporte:'💬 Ajuda e suporte'};
   const used=new Set();
   function row(...keys){
    return keys.map(find).filter(Boolean).map(b=>{
     used.add(b.callback_data);
     return {...b,text:labels[b.callback_data]||b.text};
    });
   }
   const keyboard=[
    row('cv44_devices_0','cv_consultar').map(b=>({...b,style:'primary'})),
    [{text:'🕘 Acompanhar consulta',callback_data:'cv44_track',style:'success'}],
    row('cv44_history_0','cv_status'),
    row('cv44_link','cv_suporte'),
    row('cv_planos_grupo'),
    row('cv_planos_individual'),
    row('cv44_how','cva_home')
   ].filter(r=>r.length);
   for(const r of rows){
    const extra=r.filter(b=>!used.has(b.callback_data));
    if(extra.length)keyboard.push(extra);
   }
   if(bot()?.token&&process.env.RENDER_EXTERNAL_URL?.startsWith('https://')){
    keyboard.unshift([{text:'📡 Radar 1 · Consultar aparelho',web_app:{url:new URL(require('./consultavip-mini').route,process.env.RENDER_EXTERNAL_URL).href},style:'primary'}])
   }
   const slots={
    cv44_devices_0:['ESIM','WHATSAPP_SMS'],cv_consultar:['SERVICOS'],
    cv44_track:['PEDIDOS','SERVICOS'],cv44_history_0:['PEDIDOS'],cv_status:['PREMIUM'],cv44_link:['WHATSAPP'],
    cv_planos_individual:['PAGAR','PREMIUM'],cv44_how:['SERVICOS'],
    cv_suporte:['SUPORTE'],cv_planos_grupo:['PREMIUM'],cva_home:['ADMIN']
   };
   let icons=new Map();
   try{
    const rows=await d.all("SELECT chave,valor FROM configs WHERE chave GLOB 'TG_ICON_*'");
    for(const row of rows){
     const id=String(row.valor||'').trim();
     if(/^[1-9][0-9]{0,19}$/.test(id))icons.set(row.chave,id);
    }
   }catch(_){console.warn('CV_DIAMANTE_ICON_CONFIG_UNAVAILABLE');}
   let count=0;
   const decorated=keyboard.map(row=>row.map(b=>{
    const keys=slots[b.callback_data]||[];
    const id=keys.map(key=>icons.get('TG_ICON_'+key)).find(Boolean);
    if(!id)return b;
    count++;
    return {...b,text:b.text.replace(/^\S+\s+/u,''),icon_custom_emoji_id:id};
   }));
   if(fs.existsSync(animation)){
    const sendHome=keys=>bot().sendAnimation(chatId,animation,
     {width:1392,height:696,caption:text,...entity,reply_markup:{inline_keyboard:keys}},
     {filename:'consulta-diamante.mp4',contentType:'video/mp4'});
    if(count){
     try{
      await sendHome(decorated);
      console.info('CV_DIAMANTE_ICONS_ACCEPTED',count);
      return;
     }catch(error){
      if(error?.response?.statusCode!==400)throw error;
      console.warn('CV_DIAMANTE_ICONS_REJECTED');
     }
    }else console.info('CV_DIAMANTE_ICONS_UNCONFIGURED');
    try{
     await sendHome(keyboard);
     return;
    }catch(error){
     // Avoid repeating a message when Telegram did not confirm delivery.
     if(error?.response?.statusCode!==400)throw error;
     console.warn('CONSULTAVIP_DIAMANTE_FALLBACK');
    }
   }
  }
  return classicMenu(chatId,markup,options);
 }
 async function classicMenu(chatId,markup,options={}){const text=options.text||'💎 CONSULTAVIP\n\nSua central de consultas no privado.\nEscolha uma opção abaixo:';const asset=options.imagePath||path.join(d.dataDir,'consultavip44-banner-1.jpg');try{if(fs.existsSync(asset))return await bot().sendPhoto(chatId,asset,{caption:text,...(options.caption_entities?{caption_entities:options.caption_entities}:{}),reply_markup:markup});}catch(_){}return send(chatId,text,markup);}
 function clear(uid){prompts.delete(String(uid));}
 const mini=require('./consultavip-mini').bind(d,commands,execute)
 return {init,license,usage,confirm,callback,message,menu,clear,feedback,commands,retry,mini};
}
module.exports={create,chunks,privateOwner};
