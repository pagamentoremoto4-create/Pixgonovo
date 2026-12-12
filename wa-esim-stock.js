'use strict';
const crypto=require('crypto');
const {breakdown,valid:validDdd}=require('./esim-ddd-reader');
const PREFIX='📦 ESTOQUE ADMIN';
const jid=x=>String(x||'').replace(/:\d+(?=@)/,'');
function content(message){let m=message||{};for(let i=0;i<6;i++){const inner=m.ephemeralMessage?.message||m.viewOnceMessage?.message||m.viewOnceMessageV2?.message||m.viewOnceMessageV2Extension?.message||m.deviceSentMessage?.message||m.documentWithCaptionMessage?.message;if(!inner)break;m=inner;}return m;}
function media(message){const m=content(message);return m.imageMessage?{node:m.imageMessage,type:'image'}:m.documentMessage?{node:m.documentMessage,type:'document'}:null;}
function selfContext(socket,session,msg,now=Date.now()){
 if(!msg?.key?.fromMe||!msg.key.id||!socket?.user?.id||session?.socket&&session.socket!==socket)return null;
 const remote=jid(msg.key.remoteJid);if(!/@(?:s\.whatsapp\.net|lid)$/.test(remote))return null;
 const mine=[socket.user.id,socket.user.lid,socket.authState?.creds?.me?.id,socket.authState?.creds?.me?.lid].map(jid).filter(Boolean);
 const alt=jid(msg.key.remoteJidAlt);if(!mine.includes(remote)&&!(remote.endsWith('@lid')&&mine.includes(alt)))return null;
 const timestamp=Number(msg.messageTimestamp?.toNumber?.()??msg.messageTimestamp);if(!Number.isFinite(timestamp)||timestamp*1000<now-180000||timestamp*1000>now+60000)return null;
 const owner=mine.find(x=>x.endsWith('@s.whatsapp.net'))||mine[0];
 return {key:crypto.createHash('sha256').update(String(session?.id||'legacy')+'|'+owner).digest('hex'),owner,remote};
}
function createWaEsimStock(d){let schema;const queues=new Map();
 async function init(){if(!schema)schema=(async()=>{
  await d.run('CREATE TABLE IF NOT EXISTS wa_esim_stock_sessions(session_key TEXT PRIMARY KEY,data_json TEXT NOT NULL,expires_at INTEGER NOT NULL)');
  await d.run("CREATE TABLE IF NOT EXISTS wa_esim_stock_events(session_key TEXT NOT NULL,message_id TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'processing',created_at INTEGER NOT NULL,PRIMARY KEY(session_key,message_id))");
 })().catch(e=>{schema=null;throw e});return schema;}
 const read=async key=>{const row=await d.get('SELECT * FROM wa_esim_stock_sessions WHERE session_key=?',[key]);return row?{...JSON.parse(row.data_json),expires:row.expires_at}:null;};
 const save=(key,s)=>d.run('INSERT OR REPLACE INTO wa_esim_stock_sessions(session_key,data_json,expires_at) VALUES(?,?,?)',[key,JSON.stringify(s),Date.now()+2*3600000]);
 const reply=(socket,remote,text)=>d.send(socket,remote,PREFIX+'\n\n'+text);
 async function cleanup(items){for(const i of items||[])await d.cleanup(i.file).catch(()=>{});}
 async function close(key,s){if(s?.draftToken)await d.cancelDraft(s.draftToken);await cleanup(s?.items);await d.run('DELETE FROM wa_esim_stock_sessions WHERE session_key=?',[key]);}
 async function list(ctx,s,socket,kind){const rows=kind==='category'?await d.categories():await d.plans(s.categoryId);s.phase=kind;s.page=Math.max(0,Math.min(Number(s.page)||0,Math.max(0,Math.ceil(rows.length/10)-1)));s.options=rows.slice(s.page*10,s.page*10+10).map(x=>Number(x.id));s.names=rows.slice(s.page*10,s.page*10+10).map(x=>String(x.label));await save(ctx.key,s);
  return reply(socket,ctx.remote,(kind==='category'?'Escolha a categoria:':'Escolha o plano:')+'\n\n'+s.names.map((x,i)=>(i+1)+' — '+x).join('\n')+(rows.length?'':'Nenhuma opção ativa.')+'\n\nPágina '+(s.page+1)+'/'+Math.max(1,Math.ceil(rows.length/10))+'\nDigite próximo ou anterior para mudar de página.\nDigite cancelar para sair.');
 }
 async function refreshDraft(ctx,s,socket){
  const items=[];for(const item of s.items){if(await d.exists(item.hash)){s.duplicates++;await d.cleanup(item.file).catch(()=>{});}else items.push(item);}s.items=items;
  if(s.draftToken)await d.cancelDraft(s.draftToken);s.draftToken=null;
  if(!items.length){s.phase='collect';await save(ctx.key,s);return reply(socket,ctx.remote,'Nenhum QR novo para adicionar. Envie novas imagens ou digite cancelar.');}
  const token='wa39-'+crypto.randomUUID();await d.draft(token,s.planId,s.ddd,items);s.phase='confirm';s.draftToken=token;await save(ctx.key,s);return summary(ctx,s,socket);
 }
 async function summary(ctx,s,socket){return reply(socket,ctx.remote,`📥 CONFERIR LOTE\n\n📱 ${s.planName}\n${s.autoDdd?breakdown(s.items):'📍 DDD: '+(s.ddd||'sem DDD definido')}\n\n📨 Recebidos: ${s.received} arquivo(s)\n✅ Prontos para adicionar: ${s.items.length}\n♻️ Repetidos: ${s.duplicates}\n⚠️ Inválidos: ${s.invalid}\n\n1️⃣ Confirmar os válidos\n2️⃣ Continuar enviando${s.autoDdd?'\n3️⃣ Corrigir DDD':''}\n0️⃣ Cancelar`);}
 async function success(ctx,s,socket,result){await d.run('DELETE FROM wa_esim_stock_sessions WHERE session_key=?',[ctx.key]);await reply(socket,ctx.remote,`✅ ${result.already?'Lote já confirmado':'Estoque adicionado'}: ${result.count} eSIM(s).\n📱 ${s.planName}\n${s.autoDdd?breakdown(s.items):'📍 DDD: '+(s.ddd||'sem DDD definido')}\n\nPedidos em espera têm prioridade. Os avisos seguem a configuração de reposição.\nDigite estoque para iniciar outro lote.`);try{await d.afterStock();}catch{d.log?.('WA_STOCK39_QUEUE_PENDING');}}
 async function process(ctx,socket,msg,text){await init();let s=await read(ctx.key);if(s&&s.expires<Date.now()){await close(ctx.key,s);s=null;}
  const isStart=/^\/?estoque(?:\s+esim)?$/i.test(text),m=media(msg.message);
  if(!isStart&&!s)return false;
  const claim=await d.run('INSERT OR IGNORE INTO wa_esim_stock_events(session_key,message_id,created_at) VALUES(?,?,?)',[ctx.key,String(msg.key.id),Date.now()]);if(!claim.changes)return true;
  try{
   if(s?.draftToken&&await d.draftStatus(s.draftToken)==='saved'){await success(ctx,s,socket,{already:true,count:s.items.length});return true;}
   if(isStart){if(s){await reply(socket,ctx.remote,'Há um lote em andamento. Digite finalizar para conferir ou cancelar para encerrar.');return true;}s={phase:'category',page:0,items:[],received:0,duplicates:0,invalid:0};await list(ctx,s,socket,'category');return true;}
   if(['cancelar','sair','0'].includes(text)&&!['ddd','correct_value'].includes(s.phase)){await close(ctx.key,s);await reply(socket,ctx.remote,'Inclusão cancelada. Nenhum QR deste lote foi adicionado.');return true;}
   if(s.phase==='category'||s.phase==='plan'){
    if(text==='proximo'||text==='próximo'||text==='anterior'){s.page+=(text==='anterior'?-1:1);await list(ctx,s,socket,s.phase);return true;}
    const n=Number(text),selected=/^\d+$/.test(text)?s.options?.[n-1]:null;if(!selected){await reply(socket,ctx.remote,'Escolha um número da lista ou digite cancelar.');return true;}
    if(s.phase==='category'){s.categoryId=selected;s.page=0;await list(ctx,s,socket,'plan');return true;}
    const plan=await d.plan(selected);if(!plan){await reply(socket,ctx.remote,'Plano indisponível. Digite cancelar e comece novamente.');return true;}
    s.planId=plan.id;s.planName=plan.nome_plano;s.phase='mode';await save(ctx.key,s);await reply(socket,ctx.remote,`📱 ${s.planName}\n\n1️⃣ Adicionar 1 QR Code — DDD manual\n2️⃣ Adicionar vários — reconhecer DDD das imagens\n0️⃣ Cancelar`);return true;
   }
   if(s.phase==='mode'){
    if(!['1','2'].includes(text)){await reply(socket,ctx.remote,'Escolha 1 para um QR com DDD manual, ou 2 para vários com DDD automático.');return true;}
    s.single=text==='1';s.autoDdd=!s.single;s.ddd='';s.phase=s.single?'ddd':'collect';await save(ctx.key,s);await reply(socket,ctx.remote,s.single?'Digite o DDD com 2 números, ou 0 para sem DDD definido.':'Envie os QR Codes, um por imagem. DDD anotado reconhecido com segurança será aplicado; sem identificação fica aleatório. Digite finalizar para conferir.');return true;
   }
   if(s.phase==='correct_item'){
    const n=Number(text);if(!/^\d+$/.test(text)||!s.items[n-1]){await reply(socket,ctx.remote,'Escolha o número da unidade da lista.');return true;}s.correctIndex=n-1;s.phase='correct_value';await save(ctx.key,s);await reply(socket,ctx.remote,'Digite o DDD com 2 números, ou 0 para DDD aleatório.');return true;
   }
   if(s.phase==='correct_value'){
    if(!(text==='0'||validDdd(text))){await reply(socket,ctx.remote,'Informe um DDD brasileiro válido ou 0 para aleatório.');return true;}s.items[s.correctIndex].ddd=text==='0'?'':text;delete s.correctIndex;await refreshDraft(ctx,s,socket);return true;
   }
   if(s.phase==='ddd'){
    if(text==='cancelar'||text==='sair'){await close(ctx.key,s);await reply(socket,ctx.remote,'Inclusão cancelada.');return true;}
    if(!/^(?:0|[1-9]\d)$/.test(text)){await reply(socket,ctx.remote,'Digite 2 números para o DDD, ou 0 para sem DDD.');return true;}
    s.ddd=text==='0'?'':text;s.phase='collect';await save(ctx.key,s);await reply(socket,ctx.remote,`📱 ${s.planName}\n${s.autoDdd?breakdown(s.items):'📍 DDD: '+(s.ddd||'sem DDD definido')}\n\nEnvie um ou vários QR Codes, um por imagem, como foto ou documento PNG/JPG/WEBP.\nMáximo: 100 arquivos por lote, 8 MB por arquivo.\n\nDigite finalizar quando terminar ou cancelar para sair.`);return true;
   }
   if(s.phase==='confirm'){
    if(s.autoDdd&&text==='3'){s.phase='correct_item';await save(ctx.key,s);await reply(socket,ctx.remote,s.items.map((i,n)=>(n+1)+' — '+(i.ddd?'DDD '+i.ddd:'DDD aleatório')).join('\n')+'\nEscolha a unidade para corrigir.');return true;}
    const status=await d.draftStatus(s.draftToken);if(status==='saved'){await success(ctx,s,socket,{already:true,count:s.items.length});return true;}
    if(text==='2'||text==='continuar'){await d.cancelDraft(s.draftToken);s.draftToken=null;s.phase='collect';await save(ctx.key,s);await reply(socket,ctx.remote,'Pode enviar mais QR Codes. Digite finalizar quando terminar.');return true;}
    if(text==='1'||text==='confirmar'){
     let changed=false;for(const item of s.items)if(await d.exists(item.hash)){changed=true;break;}
     if(changed){await reply(socket,ctx.remote,'O estoque mudou: um QR deste lote foi cadastrado por outro canal. Confira os válidos novamente.');await refreshDraft(ctx,s,socket);return true;}
     try{const result=await d.confirm(s.draftToken);await success(ctx,s,socket,result);}catch(e){if((await d.draftStatus(s.draftToken))==='saved')await success(ctx,s,socket,{already:true,count:s.items.length});else {await refreshDraft(ctx,s,socket);d.log?.('WA_STOCK39_CONFIRM_PENDING');}}return true;
    }
    if(m){await reply(socket,ctx.remote,'Lote em conferência. Digite 2 para continuar enviando ou 1 para confirmar os válidos.');return true;}
    await summary(ctx,s,socket);return true;
   }
   if(s.phase==='collect'){
    if(text==='finalizar'){await refreshDraft(ctx,s,socket);return true;}
    if(!m){await reply(socket,ctx.remote,'Envie os QR Codes como imagens. Depois digite finalizar.');return true;}
    if(s.single&&s.items.length){await reply(socket,ctx.remote,'Cadastro individual: digite finalizar para conferir este QR.');return true;}
    if(s.received>=100){await reply(socket,ctx.remote,'Limite de 100 arquivos neste lote. Digite finalizar para conferir.');return true;}
    s.received++;let file;
    try{const result=await d.download(socket,msg);file=result.file;const data=await d.decode(result.path);if(!data?.hash||!data.smdp||!data.codigoAtivacao)throw Error('INVALID_QR');if(s.items.some(x=>x.hash===data.hash)||await d.exists(data.hash)){s.duplicates++;await d.cleanup(file);}else {const ddd=s.autoDdd?await d.readDdd(result.path):undefined;s.items.push({...data,file,...(s.autoDdd?{ddd}:{} )});}}
    catch(e){if(file)await d.cleanup(file).catch(()=>{});if(e.code==='ESIM_DUPLICADO')s.duplicates++;else s.invalid++;}
    await save(ctx.key,s);await reply(socket,ctx.remote,`📨 Arquivo ${s.received} conferido.\n✅ Válidos: ${s.items.length} • ♻️ Repetidos: ${s.duplicates} • ⚠️ Inválidos: ${s.invalid}\n\nPode enviar mais ou digitar finalizar.`);return true;
   }
   return false;
  }finally{await d.run("UPDATE wa_esim_stock_events SET state='done' WHERE session_key=? AND message_id=?",[ctx.key,String(msg.key.id)]);}
 }
 function receive({socket,session=null,msg,text=''}){
  const ctx=selfContext(socket,session,msg);text=String(text||'').trim().toLowerCase();if(!ctx||text.startsWith(PREFIX.toLowerCase()))return Promise.resolve(false);
  if(!media(msg.message)&&!/^\/?estoque(?:\s+esim)?$|^\d{1,3}$|^(?:finalizar|confirmar|continuar|cancelar|sair|próximo|proximo|anterior)$/.test(text))return Promise.resolve(false);
  const prev=queues.get(ctx.key)||Promise.resolve(),work=prev.catch(()=>{}).then(()=>process(ctx,socket,msg,text)).catch(async()=>{d.log?.('WA_STOCK39_INPUT_FAILED');await reply(socket,ctx.remote,'Não consegui concluir esta etapa. O lote foi preservado; digite finalizar para conferir ou cancelar para sair.').catch(()=>{});return true;});
  queues.set(ctx.key,work);work.finally(()=>{if(queues.get(ctx.key)===work)queues.delete(ctx.key);});return work;
 }
 async function batch({socket,session=null,messages=[],text}){const handled=new Set();await Promise.all(messages.map(async msg=>{if(await receive({socket,session,msg,text:text(msg.message)}))handled.add(msg);}));return handled;}
 async function prune(){await init();const rows=await d.all('SELECT * FROM wa_esim_stock_sessions WHERE expires_at<? LIMIT 20',[Date.now()]);for(const row of rows)if(!queues.has(row.session_key))await close(row.session_key,JSON.parse(row.data_json));await d.run('DELETE FROM wa_esim_stock_events WHERE created_at<?',[Date.now()-7*86400000]);}
 return {init,receive,batch,prune};
}
module.exports={createWaEsimStock,selfContext,content,media,PREFIX};
