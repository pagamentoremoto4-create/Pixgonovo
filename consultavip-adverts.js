'use strict';
const fs=require('fs'),path=require('path');
const LINK='https://t.me/co1nsulta_bot';
// Grupos recebem os links dinâmicos em textoCampanhaPorCanal. O Status usa a mensagem completa.
const bodies=[
  "💎 CONSULTA VIP • NOVAS CONSULTAS PREMIUM\n\n📱 Consulte aparelhos e IMEI\n🚘 Pesquise veículos pela placa\n🔎 Escolha entre consultas gerais e Premium\n\nReceba o resultado no privado e baixe o PDF quando disponível.\n\nConfira os planos e escolha seu acesso.",
  "⚡ CONSULTE PELOS BOTÕES\n\nNo Consulta VIP, você escolhe a opção no menu, confere o exemplo e envia o dado solicitado. Sem precisar decorar comandos.\n\n📩 O resultado chega no privado.\n\nAbra o bot e conheça os planos.",
  "📱 CONSULTA VIP • APARELHOS E VEÍCULOS\n\nVai conferir um aparelho ou veículo antes da compra?\n\n🔎 Escolha a consulta por IMEI ou placa e siga o exemplo na tela.\n📄 Salve o PDF nas consultas compatíveis.\n\nVeja os serviços disponíveis no seu plano.",
  "🔗 UMA ASSINATURA, DOIS CANAIS\n\nJá usa o Consulta VIP no WhatsApp? Abra o bot no Telegram e toque em «Vincular WhatsApp» para usar a mesma assinatura até o vencimento.\n\n💎 Ainda não é assinante? Confira os planos disponíveis.",
  "📄 CONSULTA VIP • RELATÓRIO NO CELULAR\n\nNas Consultas Premium, você recebe um link privado para abrir o resultado e pode baixar o PDF direto no Telegram.\n\n⏳ O link vale por 15 minutos. Não compartilhe.\n\nConheça os planos e consulte apenas dados autorizados."
];
const texts=bodies.map(body=>body+'\n\n🤖 Telegram: '+LINK+'?start=planos');
const button={inline_keyboard:[[{text:'🔎 Acessar ConsultaVIP',url:LINK}]]};
function create(d){
 let ready;const locks=new Set();
 const cfgKey='consultavip57_destinations';
 const defaults={status:false,clients:false,central:false,groups:false,selected:[]};
 async function settings(){let x={};try{x=JSON.parse(await d.getConfig(cfgKey,'{}'));}catch(_){}return {...defaults,...x,selected:Array.isArray(x.selected)?x.selected.filter(x=>/^\d+-?\d*@g\.us$/.test(x)):[]};}
 async function campaign(){const id=Number(await d.getConfig('consultavip44_campaign_id','0'));const c=await d.get('SELECT * FROM campanhas_anuncios WHERE id=?',[id]);if(!c)throw Error('Campanha ConsultaVIP não encontrada.');return c;}
 const files=()=>Array.from({length:5},(_,i)=>path.join(d.DATA_DIR,'consultavip57-'+(i+1)+'.jpg'));
 async function init(){if(!ready)ready=(async()=>{
  await d.run(`CREATE TABLE IF NOT EXISTS consultavip57_outbox(campaign_id INTEGER NOT NULL,round INTEGER NOT NULL,destination TEXT NOT NULL,state TEXT NOT NULL,error TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(campaign_id,round,destination))`);
  for(let i=0;i<5;i++){const f=files()[i];if(!fs.existsSync(f))fs.writeFileSync(f,Buffer.from(d.assets[i],'base64'),{mode:0o600});}
  if(await d.getConfig('consultavip57_installed','0')!=='1'){
   const c=await campaign();
   await d.run("UPDATE campanhas_anuncios SET ativo=0,proximo_envio=NULL,grupo_indice_atual=0,rodada_extras_enviados=0,rodada_enviadas=0,rodada_falhas=0,modo_envio='RECORRENTE',imagem=?,imagem_2=?,imagem_3=?,imagem_4=?,imagem_5=?,atualizado_em=CURRENT_TIMESTAMP WHERE id=?",[...files(),c.id]);
   await d.setConfig(cfgKey,JSON.stringify(defaults));await d.setConfig('consultavip57_installed','1');
  }
 })().catch(e=>{ready=null;throw e;});return ready;}
 async function applies(c){return await d.getConfig('consultavip57_installed','0')==='1'&&Number(c.id)===Number(await d.getConfig('consultavip44_campaign_id','0'));}
 async function decorate(c){if(!await applies(c))return false;const x=await settings(),n=Math.max(0,Number(c.ciclos_enviados)||0)%5;c.cv57=true;c.mensagem=texts[n];c.cv44text=bodies[n];c.foto_indice_atual=n;c.grupos_json=JSON.stringify(x.selected);c.destino_grupos_whatsapp=x.groups?1:0;c.destino_status_whatsapp=x.status?1:0;c.destino_telegram_central=x.clients?1:0;return true;}
 async function save(x){const c=await campaign();if(d.busy(c))throw Error('Aguarde a rodada em andamento terminar antes de alterar destinos.');await d.setConfig(cfgKey,JSON.stringify(x));await d.run('UPDATE campanhas_anuncios SET destino_status_whatsapp=?,destino_telegram_central=?,destino_grupos_whatsapp=?,community_tg_ads=0,community_wa_ads=0,grupos_json=?,atualizado_em=CURRENT_TIMESTAMP WHERE id=?',[+x.status,+x.clients,+x.groups,JSON.stringify(x.selected),c.id]);}
 const btn=(text,key)=>({text,callback_data:'cv57_'+key});
 async function panel(uid,bot=d.bot()){
  await init();const c=await campaign(),x=await settings();const rows=[['status','WhatsApp Status'],['clients','Clientes Telegram • bots 1 e 2'],['central','Central de avisos de compras'],['groups','Grupos WhatsApp selecionados']].map(([key,label])=>[btn((x[key]?'✅ ':'⬜ ')+label,'toggle_'+key)]);
  rows.push([btn('👥 Selecionar grupos ('+x.selected.length+')','groups_0')],[btn('🖼️ Ver fotos e textos','art_0')],[btn('⏱ 1h','hours_1'),btn('4h','hours_4'),btn('12h','hours_12'),btn('24h','hours_24')],[btn(c.ativo?'⏸ Pausar':'▶️ Ativar campanha',c.ativo?'pause':'activate')]);
  return bot.sendMessage(uid,`📣 ANÚNCIOS AUTOMÁTICOS • CONSULTAVIP\n\n🖼️ 5 fotos e 5 textos prontos\n🔄 Intervalo: ${c.recorrencia_horas||24}h após concluir a rodada\n📊 ${c.ativo?'Ativa':'Pausada'} • ciclos: ${c.ciclos_enviados||0}\n🕒 Próximo envio (UTC): ${c.proximo_envio||'não agendado'}\nA primeira rodada é agendada para um minuto depois de ativar; o início depende da próxima verificação do agendador.\n📨 Última rodada: ${c.ultima_enviadas||0} enviados • ${c.ultima_falhas||0} falhas\n\nOrdem: Status → clientes Telegram → central de avisos → grupos selecionados.\nClientes presentes nos dois bots recebem uma única vez por rodada.\n\nÚltima rodada: ${String(c.ultima_detalhes||'Nenhuma').slice(0,500)}\n\n${LINK}`,{reply_markup:{inline_keyboard:rows}});
 }
 async function groupPanel(uid,bot,page=0){const groups=(await d.groups()).filter(g=>/^\d+-?\d*@g\.us$/.test(g.id));const x=await settings();page=Math.max(0,Math.min(page,Math.max(0,Math.ceil(groups.length/8)-1)));const rows=groups.slice(page*8,page*8+8).map((g,i)=>[btn((x.selected.includes(g.id)?'✅ ':'⬜ ')+g.nome.slice(0,45),'group_'+g.id+'_'+page)]);const nav=[];if(page)nav.push(btn('Anterior','groups_'+(page-1)));if((page+1)*8<groups.length)nav.push(btn('Próxima','groups_'+(page+1)));if(nav.length)rows.push(nav);rows.push([btn('Voltar à campanha','home')]);return bot.sendMessage(uid,'👥 GRUPOS DO WHATSAPP\nSelecione os grupos para esta campanha. Nenhum grupo é selecionado automaticamente.'+(groups.length?'':'\nConecte uma sessão de anúncios para listar os grupos.'),{reply_markup:{inline_keyboard:rows}});}
 async function callback(q,bot=d.bot()){
  if(!String(q.data||'').startsWith('cv57_'))return false;
  if(q.message?.chat?.type!=='private'||String(q.message.chat.id)!==String(q.from.id)||!await d.isAdmin(q.from.id)){await bot.answerCallbackQuery(q.id,{text:'Apenas o administrador.',show_alert:true});return true;}
  await bot.answerCallbackQuery(q.id);const uid=q.from.id,key=q.data.slice(5),lock=String(uid);if(locks.has(lock))return true;locks.add(lock);
  try{await init();let m;const c=await campaign(),x=await settings();
   if(key==='home')await panel(uid,bot);
   else if((m=key.match(/^toggle_(status|clients|central|groups)$/))){x[m[1]]=!x[m[1]];await save(x);await panel(uid,bot);}
   else if((m=key.match(/^groups_(\d+)$/)))await groupPanel(uid,bot,Number(m[1]));
   else if((m=key.match(/^group_(\d+-?\d*@g\.us)_(\d+)$/))){const g=(await d.groups()).find(g=>g.id===m[1]);if(!g)throw Error('Reabra a lista de grupos.');x.selected=x.selected.includes(g.id)?x.selected.filter(id=>id!==g.id):[...x.selected,g.id];await save(x);await groupPanel(uid,bot,Number(m[2]));}
   else if((m=key.match(/^art_([0-4])$/))){const n=Number(m[1]);await bot.sendPhoto(uid,fs.createReadStream(files()[n]),{caption:'Modelo '+(n+1)+' de 5\n\n'+texts[n],reply_markup:{inline_keyboard:[[{text:'🔎 Acessar ConsultaVIP',url:LINK}],[btn('Próximo modelo','art_'+((n+1)%5)),btn('Voltar','home')]]}});}
   else if((m=key.match(/^hours_(1|4|12|24)$/))){if(d.busy(c))throw Error('Aguarde terminar a rodada.');await d.run('UPDATE campanhas_anuncios SET recorrencia_horas=?,intervalo_horas=? WHERE id=?',[+m[1],+m[1],c.id]);await panel(uid,bot);}
   else if(key==='pause'){await d.run('UPDATE campanhas_anuncios SET ativo=0 WHERE id=?',[c.id]);await panel(uid,bot);}
   else if(key==='activate'){
    if(d.inFlight?.(c))throw Error('Aguarde terminar o envio em processamento.');
    if(!x.status&&!x.clients&&!x.central&&!x.groups)throw Error('Selecione pelo menos um destino.');
    if(x.groups&&!x.selected.length)throw Error('Selecione os grupos do WhatsApp.');
    if(x.central&&!(await d.centers()).length)throw Error('Configure a central de avisos de compras antes de ativar esse destino.');
    await d.run("UPDATE campanhas_anuncios SET ativo=1,modo_envio='RECORRENTE',proximo_envio=datetime('now','+1 minute') WHERE id=?",[c.id]);await panel(uid,bot);
   }
  }catch(e){await bot.sendMessage(q.from.id,'⚠️ '+String(e.message).slice(0,220));}finally{locks.delete(lock);}return true;
 }
 async function claim(c,target,send){const round=Math.max(0,Number(c.ciclos_enviados)||0);const row=await d.run("INSERT OR IGNORE INTO consultavip57_outbox(campaign_id,round,destination,state) VALUES(?,?,?,'sending')",[c.id,round,target]);if(!row.changes)return {duplicate:1};try{const r=await send();await d.run("UPDATE consultavip57_outbox SET state='sent' WHERE campaign_id=? AND round=? AND destination=?",[c.id,round,target]);return r&&r.total!==undefined?r:{enviadas:1,total:1};}catch(e){await d.run("UPDATE consultavip57_outbox SET state='uncertain',error=? WHERE campaign_id=? AND round=? AND destination=?",['Falha sem confirmação',c.id,round,target]);return {falhas:1,total:1};}}
 async function extras(c,text,image){
  const x=await settings();let total=0,enviadas=0,falhas=0;const detalhes=[];
  const add=(r,label)=>{total+=Number(r.total||0);enviadas+=Number(r.enviadas||0);falhas+=Number(r.falhas||0);detalhes.push(label+': '+(r.duplicate?'já processado':`${r.enviadas||0} enviado(s), ${r.falhas||0} falha(s)`));};
  if(x.status)add(await claim(c,'status',async()=>{const r=await d.status(text,image);return {total:r.enviados+r.falhas,enviadas:r.enviados,falhas:r.falhas};}),'Status');
  const send=(bot,id)=>image?d.sendPhoto(bot,id,image,{caption:text,reply_markup:button}):bot.sendMessage(id,text,{reply_markup:button});
  if(x.clients){let recipients=[];try{recipients=await d.recipients();}catch(e){falhas++;total++;}const seen=new Set();for(const r of recipients){const id=String(r.id);if(!/^[1-9]\d*$/.test(id)||seen.has(id))continue;seen.add(id);add(await claim(c,'client:'+id,()=>send(r.bot,id)),'Telegram');await d.wait(250);}}
  const routed=new Set();
  if(d.publicAds){
   add(await d.publicAds(c,text,image),'Central e Canal Oficial');
   const conf=await d.publicConfig();
   routed.add(require('./official-channel').id);
   if(conf.tg_sales)routed.add(String(conf.tg_sales));
   if(Number(c.community_tg_ads)&&conf.tg_ads)routed.add(String(conf.tg_ads));
  }
  if(x.central){let centers=[];try{centers=await d.centers();}catch(e){falhas++;total++;}const seen=new Set();for(const r of centers){const id=String(r.id);if(!id||routed.has(id)||seen.has(id))continue;seen.add(id);add(await claim(c,'central:'+id,()=>send(r.bot,id)),'Central de avisos');}}
  return {total,enviadas,falhas,detalhes:[`Status → clientes Telegram → central de avisos. ${enviadas} enviados; ${falhas} falhas.`]};
 }
 function mount(app,page,html){
  const base='/admin/consultavip/anuncios',csrf=require('crypto').randomBytes(24).toString('hex');
  app.get(base,async(req,res)=>{try{
   await init();const c=await campaign(),x=await settings();let groups=[],warning='';try{groups=await d.groups();}catch(_){warning='Não foi possível listar os grupos agora. Confira a sessão WhatsApp de anúncios.';}
   const known=new Set(groups.map(g=>g.id));for(const id of x.selected)if(!known.has(id))groups.push({id,nome:id+' (seleção anterior; confira a conexão)'});
   const check=(name,label,on)=>`<label style="display:block;padding:12px"><input type="checkbox" name="${name}" value="1" ${on?'checked':''}> ${label}</label>`;
   const groupChecks=groups.map(g=>`<label style="display:block;padding:10px;border-bottom:1px solid #334"><input type="checkbox" name="selected" value="${html(g.id)}" ${x.selected.includes(g.id)?'checked':''}> ${html(g.nome)}</label>`).join('')||'<p>Nenhum grupo disponível. Conecte o WhatsApp habilitado para anúncios.</p>';
   const gallery=texts.map((text,i)=>`<article class="card"><h3>Modelo ${i+1}</h3><a href="${base}/art/${i+1}" target="_blank" rel="noopener"><img style="width:100%;max-width:500px;border-radius:12px" src="${base}/art/${i+1}" alt="Arte ConsultaVIP ${i+1}"></a><pre style="white-space:pre-wrap">${html(text)}</pre><a class="btn" href="${LINK}" target="_blank" rel="noopener">🔎 Acessar ConsultaVIP</a></article>`).join('');
   res.send(page('Anúncios ConsultaVIP',`<h1>🔎 Anúncios automáticos • ConsultaVIP</h1><p><a href="/admin/anuncios">Voltar aos anúncios</a></p><div class="card"><h2>5 fotos e 5 textos prontos</h2><p>Estado: <b>${c.ativo?'Ativa':'Pausada'}</b> • Ciclos: ${c.ciclos_enviados||0}</p><p>Ordem: <b>WhatsApp Status → clientes Telegram dos bots 1 e 2 → central de avisos de compras → grupos selecionados</b>.</p><p>Clientes presentes nos dois bots recebem uma vez por rodada. O botão do anúncio abre ${LINK}.</p><p>Próximo envio (UTC): <b>${html(c.proximo_envio||'não agendado')}</b>.</p><p>A primeira rodada é agendada para um minuto depois de ativar. O início ocorre na próxima verificação do agendador; os grupos seguem o intervalo escolhido.</p><p>Última rodada: ${c.ultima_enviadas||0} enviados • ${c.ultima_falhas||0} falhas.</p><p>${html(c.ultima_detalhes||'Nenhuma rodada concluída.')}</p></div>${warning?`<p>${warning}</p>`:''}<form method="post" action="${base}"><input type="hidden" name="_csrf" value="${csrf}"><div class="card"><h2>Escolher destinos</h2>${check('status','WhatsApp Status',x.status)}${check('clients','Clientes Telegram • bots 1 e 2',x.clients)}${check('central','Central de avisos onde chegam os avisos de compra',x.central)}${check('groups','Grupos WhatsApp selecionados abaixo',x.groups)}<h3>Grupos disponíveis na sessão de anúncios</h3><div style="max-height:350px;overflow:auto">${groupChecks}</div><p>Nenhum grupo é incluído automaticamente.</p><label>Horas entre rodadas completas</label><input type="number" name="hours" min="1" max="8760" value="${Number(c.recorrencia_horas)||24}" required><label>Minutos entre grupos</label><input type="number" name="minutes" min="1" max="1440" value="${Number(c.intervalo_grupos_minutos)||5}" required><p>Fotos e textos alternam ao concluir cada rodada.</p><button class="btn" name="action" value="save">Salvar configuração</button> <button class="btn green" name="action" value="activate">Salvar e ativar</button> ${!c.ativo&&d.busy(c)?'<button class="btn green" name="action" value="resume">Retomar rodada pausada</button>':''} <button class="btn red" name="action" value="pause">Pausar</button></div></form><h2>Fotos e textos de venda</h2><div class="grid">${gallery}</div>`));
  }catch(_){res.status(503).send('A campanha está sendo preparada. Atualize esta página em alguns segundos.');}});
  app.get(base+'/art/:n',async(req,res)=>{const n=Number(req.params.n);if(!Number.isInteger(n)||n<1||n>5)return res.sendStatus(404);await init();res.type('jpg').sendFile(files()[n-1]);});
  app.post(base,async(req,res)=>{
   if(req.body?._csrf!==csrf)return res.status(403).send('Atualize a página e tente novamente.');
   if(locks.has('web'))return res.status(409).send('Uma alteração já está em processamento.');locks.add('web');
   try{await init();const c=await campaign(),action=String(req.body.action||'');
    if(action==='pause'){await d.run('UPDATE campanhas_anuncios SET ativo=0 WHERE id=?',[c.id]);return res.redirect(base);}
    if(action==='resume'){if(c.ativo||!d.busy(c))throw Error('Não há rodada pausada para retomar.');if(d.inFlight?.(c))throw Error('Aguarde o envio em processamento.');await d.run("UPDATE campanhas_anuncios SET ativo=1,proximo_envio=datetime('now','+1 minute') WHERE id=?",[c.id]);return res.redirect(base);}
    if(!['save','activate'].includes(action))throw Error('Ação inválida.');
    const hours=Number(req.body.hours),minutes=Number(req.body.minutes);if(!Number.isInteger(hours)||hours<1||hours>8760||!Number.isInteger(minutes)||minutes<1||minutes>1440)throw Error('Confira o intervalo em horas e minutos.');
    const raw=req.body.selected==null?[]:Array.isArray(req.body.selected)?req.body.selected:[req.body.selected];if(raw.length>1000||raw.some(id=>typeof id!=='string'||!/^\d+-?\d*@g\.us$/.test(id)))throw Error('Seleção de grupos inválida.');
    const previous=await settings();let groups=[];try{groups=await d.groups();}catch(_){}const allowed=new Set([...groups.map(g=>g.id),...previous.selected]);if(raw.some(id=>!allowed.has(id)))throw Error('Reabra a lista e selecione somente os grupos disponíveis.');
    const x={status:req.body.status==='1',clients:req.body.clients==='1',central:req.body.central==='1',groups:req.body.groups==='1',selected:[...new Set(raw)]};
    if(action==='activate'){if(!x.status&&!x.clients&&!x.central&&!x.groups)throw Error('Selecione pelo menos um destino.');if(x.groups&&!x.selected.length)throw Error('Selecione os grupos do WhatsApp.');if(x.central&&!(await d.centers()).length)throw Error('Configure a central de avisos antes de ativar esse destino.');}
    await save(x);await d.run('UPDATE campanhas_anuncios SET recorrencia_horas=?,intervalo_horas=?,intervalo_grupos_minutos=? WHERE id=?',[hours,hours,minutes,c.id]);
    if(action==='activate')await d.run("UPDATE campanhas_anuncios SET ativo=1,modo_envio='RECORRENTE',proximo_envio=datetime('now','+1 minute') WHERE id=?",[c.id]);res.redirect(base);
   }catch(e){res.status(400).send(html(String(e.message).slice(0,240))+`<p><a href="${base}">Voltar à configuração</a></p>`);}finally{locks.delete('web');}
  });
 }
 return {init,settings,applies,decorate,callback,panel,extras,files,mount};
}
module.exports={create,texts,LINK,button};
