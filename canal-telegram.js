'use strict';
const fx=require('./telegram-alerts');
async function announcementConfig(get){
 try{
   const row=await get('SELECT valor FROM configs WHERE chave=?',['central_nitro_emojis_v1']);
   const cfg=JSON.parse(row?.valor||'null');
   if(cfg?.enabled && Array.isArray(cfg.off) && !cfg.off.includes('anuncio') &&
      Object.keys(fx.keys).every(k=>/^\d{1,24}$/.test(cfg.ids?.[k])))return cfg;
 }catch{console.warn('CANAL_TG_NITRO_UNAVAILABLE')}
}
const crypto=require('node:crypto');
const GROUP='-5573148599',DAY=86400000;
const route='/admin/anuncios/canal-oficial';
const captions=[
`📢 <b>CENTRAL UNLOCKER OFICIAL</b>

🚀 <b>Você já faz parte do nosso canal oficial?</b>

Entre agora e fique por dentro de todas as novidades da Central Unlocker!

🔥 Promoções e descontos especiais
📱 Novos serviços e ferramentas
🔓 Novidades em desbloqueios
🔎 Atualizações do Consulta VIP
🌍 Ofertas de eSIM nacional e internacional
⚡ Avisos de disponibilidade dos serviços

🔔 <b>Ative as notificações e não perca nenhuma novidade!</b>

👇 Clique no botão abaixo e participe gratuitamente.

━━━━━━━━━━━━━━━━━━
🛡️ <b>CENTRAL UNLOCKER</b>
<i>Unlock Everything</i>`,
`🏷️ <b>De olho nas promoções?</b>

Quando sair uma oferta, confira no canal o que está em promoção, as condições e até quando ela vale. Toque abaixo para acompanhar.`,
`🔎 <b>Você usa o Consulta VIP?</b>

Quer saber quando chegam novas consultas ou muda a forma de receber os resultados? Acompanhe as atualizações do Consulta VIP no nosso canal oficial.`,
`🔔 <b>O serviço que você procura está disponível?</b>

Acompanhe os avisos de disponibilidade e as novidades do catálogo da Central Unlocker. Entre no canal e ative as notificações.`,
`🌎 <b>Está pensando em usar um eSIM?</b>

Acompanhe os avisos sobre novos planos, destinos e ofertas de eSIM. Entre no CentralUnlocker Oficial para conferir as próximas novidades.`
];
function create(d){
 const {run,get,all,now=Date.now}=d;
 let ready,busy=false,reason='';
 const csrf=crypto.randomBytes(24).toString('hex');
 async function init(){
   if(!ready)ready=(async()=>{
    await run('CREATE TABLE IF NOT EXISTS canal_tg_control (id INTEGER PRIMARY KEY,active INTEGER DEFAULT 0,start INTEGER,url TEXT)');
    await run('INSERT OR IGNORE INTO canal_tg_control(id) VALUES(1)');
    await run('CREATE TABLE IF NOT EXISTS canal_tg_send (cycle INTEGER, target TEXT, via TEXT, state TEXT, message TEXT, PRIMARY KEY(cycle,target))');
    await run('CREATE TABLE IF NOT EXISTS canal_tg_stop (target TEXT PRIMARY KEY)');
   })().catch(e=>{ready=null;throw e});
   return ready;
 }
 async function state(){await init();return get('SELECT * FROM canal_tg_control WHERE id=1')}
 async function setup(){
   const bots=await d.bots();
   const [one,two]=await Promise.all(bots.map(b=>b.getMe()));
   if(one.username.toLowerCase()!=='centralunlocker_bot'||two.username.toLowerCase()!=='esimqrcode_bot')throw Error('bots');
   let groupBot;
   for(const bot of bots){
    const chat=await bot.getChat(GROUP).catch(()=>null);
    if(String(chat?.id)===GROUP&&['group','supergroup'].includes(chat.type)&&chat.title.trim().toLowerCase()==='centralunlocker avisos'){groupBot=bot;break}
   }
   if(!groupBot)throw Error('group');
   const lists=await d.lists();
   const targets=new Map([[GROUP,{bot:groupBot,via:'grupo'}]]);
   for(const i of [0,1])for(const x of lists[i]){
     const id=String(x).trim();
     if(!/^[1-9]\d{0,15}$/.test(id)||BigInt(id)>=4503599627370496n||id===String(one.id)||id===String(two.id))continue;
     if(!targets.has(id))targets.set(id,{bot:bots[i],via:i?'esim':'central'});
     else if(i&&targets.get(id).via==='central')targets.get(id).alternate=bots[1];
   }
   return targets;
 }
 async function activate(url){
   const c=await state();
   if(!c.start){
     if(!/^https:\/\/t\.me\/\+[A-Za-z0-9_-]{12,64}$/.test(url))throw Error('url');
     await setup();
     await run('UPDATE canal_tg_control SET active=1,start=?,url=? WHERE id=1 AND start IS NULL',[now(),url]);
   }else await run('UPDATE canal_tg_control SET active=1 WHERE id=1');
 }
 async function pause(){await init();await run('UPDATE canal_tg_control SET active=0 WHERE id=1')}
 async function stop(q,bot){
   if(q?.data!=='canal_tg_stop')return false;
   if(q.message?.chat?.type==='private'&&String(q.from.id)===String(q.message.chat.id)){
     await init();await run('INSERT OR IGNORE INTO canal_tg_stop VALUES(?)',[d.realId?.(q.from.id)||String(q.from.id)]);
     await bot.answerCallbackQuery(q.id,{text:'Convites privados desativados nos dois bots.'}).catch(()=>{});
   }
   return true;
 }
 async function tick(){
   if(busy)return;
   busy=true;
   try{
     const c=await state();if(!c.active||!c.start)return;
     const cycle=Math.floor((now()-c.start)/DAY);if(cycle<0)return;
     if(await get("SELECT 1 FROM canal_tg_send WHERE cycle=? AND target='done'",[cycle]))return;
     const targets=await setup(),n=cycle%5,buffer=Buffer.from(d.art[n],'base64');
     const cfg=await announcementConfig(get);
     const sent=new Set((await all('SELECT target FROM canal_tg_send WHERE cycle=?',[cycle])).map(r=>r.target));
     reason='';
     for(const [id,item] of targets){
       if(sent.has(id))continue;
       if(!(await state()).active||now()>=c.start+(cycle+1)*DAY)return;
       if(await get('SELECT 1 FROM canal_tg_stop WHERE target=?',[id]))continue;
       const claimed=await run("INSERT OR IGNORE INTO canal_tg_send VALUES(?,?,?,'pending',NULL)",[cycle,id,item.via]);
       if(!claimed.changes)continue;
       const buttons=[[{text:'📢 ENTRAR NO CANAL OFICIAL',url:c.url}]];
       if(id!==GROUP)buttons.push([{text:'Parar convites',callback_data:'canal_tg_stop'}]);
       const send=async bot=>{
         const plain={caption:captions[n],parse_mode:'HTML',reply_markup:{inline_keyboard:buttons}};
         if(cfg){
           const caption=plain.caption.replace(/^(📢|🏷️|🔎|🔔|🌎)/u,'📣');
           const opts=fx.decorate('sendPhoto',[id,buffer,{...plain,caption}],cfg,'anuncio')?.[2];
           if(opts){
             opts.reply_markup.inline_keyboard[0][0]={text:'ENTRAR NO CANAL OFICIAL',url:c.url,icon_custom_emoji_id:cfg.ids.rocket};
             try{return await d.photo(bot,id,buffer,opts)}catch(e){
               const err=e.response?.body;
               if(err?.error_code!==400||!/emoji|entit|premium|sticker|BUTTON_ICON/i.test(err.description))throw e;
               console.warn('CANAL_TG_NITRO_FALLBACK');
             }
           }
         }
         return d.photo(bot,id,buffer,plain);
       };
       let via=item.via,status='sent',msg;
       try{
         try{msg=await send(item.bot)}catch(e){
           if(!item.alternate||![400,403].includes(e.response?.body?.error_code))throw e;
           via='esim';msg=await send(item.alternate);
         }
         if(!msg?.message_id)status='unknown';
       }catch(e){
         const code=e.response?.body?.error_code;
         if(code===429){
           await run("DELETE FROM canal_tg_send WHERE cycle=? AND target=? AND state='pending'",[cycle,id]);
           await d.wait(Math.max(1,Number(e.response.body.parameters?.retry_after)||30)*1000);return;
         }
         status=code>=400&&code<500?'failed':'unknown';
       }
       await run('UPDATE canal_tg_send SET state=?,via=?,message=? WHERE cycle=? AND target=?',[status,via,String(msg?.message_id||''),cycle,id]);
       await d.wait(160);
     }
     await run("INSERT OR IGNORE INTO canal_tg_send VALUES(?,'done','system','done',NULL)",[cycle]);
     console.log('CANAL_TG_RODADA',cycle+1,await stats(cycle));
   }catch(e){reason=['group','bots'].includes(e.message)?e.message:'indisponível';console.warn('CANAL_TG_PAUSA_TEMPORARIA',reason)}
   finally{busy=false}
 }
 const stats=cycle=>all("SELECT via,state,count(*) AS total FROM canal_tg_send WHERE cycle=? AND target!='done' GROUP BY via,state",[cycle]);
 function mount(app,page){
   app.get(route,async(req,res)=>{
     try{
       const c=await state(),cycle=c.start?Math.floor((now()-c.start)/DAY):0;
       const rows=await stats(cycle),finished=await get("SELECT 1 FROM canal_tg_send WHERE cycle=? AND target='done'",[cycle]);
       const names={grupo:'Centralunlocker Avisos',central:'@CentralUnlocker_bot',esim:'@ESIMQRCODE_bot',sent:'Enviado',failed:'Recusado',pending:'Em processamento',unknown:'Sem confirmação'};
       const next=c.start?new Date(c.start+(cycle+1)*DAY).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):'Após ativação';
       res.send(page('Convites Telegram',`<h1>Convites ao CentralUnlocker Oficial</h1><div class="card">Somente Telegram · Centralunlocker Avisos, @CentralUnlocker_bot e @ESIMQRCODE_bot. Um convite privado por cliente a cada 24 horas.<p>Estado: <b>${c.active?'Ativa':'Pausada'}</b> · Rodada ${cycle+1} · Modelo ${cycle%5+1} de 5 · ${finished?'Concluída':busy?'Enviando':reason||'Aguardando'}</p><p>Próximo ciclo (Brasília): ${next}</p>${rows.map(r=>'<p>'+names[r.via]+' · '+names[r.state]+' · '+r.total+'</p>').join('')}<form method="post"><input type="hidden" name="csrf" value="${csrf}">${c.start?'':'<label>Link do canal oficial<input required name="url" type="url"></label>'}<button name="action" value="${c.active?'pause':'activate'}">${c.active?'Pausar':c.start?'Retomar':'Ativar e enviar agora'}</button></form></div><a href="/admin/anuncios">Voltar aos anúncios</a>`));
     }catch{res.status(503).send('Campanha indisponível')}
   });
   app.post(route,async(req,res)=>{
     if(req.body?.csrf!==csrf)return res.sendStatus(403);
     try{
       if(req.body.action==='pause')await pause();
       else if(req.body.action==='activate'){await activate(String(req.body.url||'').trim());void tick()}
       else return res.sendStatus(400);
       res.redirect(route);
     }catch(e){res.status(400).send('Ativação não concluída. Verifique '+(['bots','url','group'].includes(e.message)?e.message:'conexões dos bots')+'.')}
   });
   setInterval(tick,15000).unref();
 }
 return {tick,activate,state,pause,stop,mount,stats};
}
module.exports={create,captions,GROUP};
