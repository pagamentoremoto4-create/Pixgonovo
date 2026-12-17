'use strict';
const cards=require('./telegram-sale-cards');
const {tx}=require('./esim-fulfillment');
const DEFAULTS=[
'📦 CHEGOU MAIS eSIM!\n\n📱 {plano}\n📶 {internet}\n➕ Reposição: {adicionados} unidade(s)\n📊 Disponíveis agora: {disponiveis}\n\n⚡ Entrega automática após o pagamento.',
'✨ ESTOQUE RENOVADO!\n\n📱 {plano}\n📶 {internet}\n➕ Entraram: {adicionados} unidade(s)\n📦 Disponíveis: {disponiveis}\n\n🛒 Escolha a quantidade e faça seu pedido!',
'🚀 NOVIDADE NO ESTOQUE!\n\n📱 {plano}\n📶 {internet}\n➕ Mais {adicionados} unidade(s)!\n📊 Estoque disponível: {disponiveis}\n\n⚡ Pague e receba seu eSIM automaticamente.',
'🔔 AVISO DE REPOSIÇÃO\n\n📱 {plano}\n📶 {internet}\n➕ Chegaram: {adicionados}\n📦 Disponíveis para compra: {disponiveis}\n\n🛒 Garanta o seu eSIM!',
'📦 SEU PRÓXIMO eSIM ESTÁ AQUI!\n\n📱 {plano}\n📶 {internet}\n➕ Novas unidades: {adicionados}\n📊 Disponíveis agora: {disponiveis}\n\n🛒 Compre uma ou mais unidades!'
];
function models(value){if(!Array.isArray(value)||value.length!==5)throw Error('Mantenha os cinco modelos.');return value.map((m,i)=>{const text=String(m.text||'').trim();if(!text||text.length>1200||/R\$\s*\d|\{(?:preco|price|valor)\}/i.test(text)||[...text.matchAll(/\{([^}]+)\}/g)].some(x=>!['plano','internet','adicionados','disponiveis'].includes(x[1])))throw Error('Modelo '+(i+1)+' inválido. Use apenas os campos permitidos e não inclua preço.');return {enabled:m.enabled!==false,text};});}
function publicStock(c,e,p,stock){
 const values={plano:p.nome_plano,internet:p.internet||'Conforme o plano',adicionados:e.added,disponiveis:stock};
 const headings={plano:'📱 Plano',internet:'📶 Internet',adicionados:'➕ Adicionados',disponiveis:'📊 Disponíveis'};
 const model=String(c.models[e.model_index]?.text||'').trim();
 const lines=model.split(/\r?\n/);
 // Keep custom copy and field order. Replace only the standard headline.
 if(DEFAULTS.includes(model)||/^([^\p{L}\d]*)(estoque renovado|aviso de reposição|chegou mais esim)[!. ]*$/iu.test(lines[0]))lines.shift();
 const body=lines.join('\n').trim();
 const result=['📦 Estoque Renovado',''];
 if(body)result.push(body.replace(/\{(plano|internet|adicionados|disponiveis)\}/g,(_,key)=>String(values[key])));
 for(const key of Object.keys(values))if(!body.includes('{'+key+'}'))result.push(headings[key]+': '+values[key]);
 return result.join('\n');
}
function createEsimRestock(d){let ready,busy=false;
 async function init(){if(!ready)ready=(async()=>{
  await d.run("CREATE TABLE IF NOT EXISTS esim38_restock(id INTEGER PRIMARY KEY AUTOINCREMENT,event_key TEXT NOT NULL UNIQUE,plan_id INTEGER NOT NULL,added INTEGER NOT NULL,model_index INTEGER,state TEXT NOT NULL DEFAULT 'pending',created_at TEXT DEFAULT CURRENT_TIMESTAMP)");
  await d.run("CREATE TABLE IF NOT EXISTS esim38_restock_outbox(id INTEGER PRIMARY KEY AUTOINCREMENT,event_id INTEGER NOT NULL,destination TEXT NOT NULL,kind TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'pending',attempts INTEGER DEFAULT 0,retry_at INTEGER DEFAULT 0,message_id TEXT,error TEXT,UNIQUE(event_id,destination))");
  await d.run("CREATE TABLE IF NOT EXISTS esim38_public_text(event_id INTEGER PRIMARY KEY,body TEXT NOT NULL)");
  await d.run("CREATE TABLE IF NOT EXISTS esim38_restock_blocked(destination TEXT PRIMARY KEY,created_at TEXT DEFAULT CURRENT_TIMESTAMP)");
  await d.run("UPDATE esim38_restock_outbox SET state='uncertain',error='Envio interrompido. Conferir destino antes de reenviar.' WHERE state='sending'");
 })().catch(e=>{ready=null;throw e});return ready;}
 async function config(){let c={};try{c=JSON.parse(await d.getConfig('esim38_restock_config','{}'))}catch{}const defaults=DEFAULTS.map(text=>({enabled:true,text}));return {enabled:c.enabled!==false,followSales:c.followSales!==false,group:String(c.followSales!==false?(await d.defaultGroup?.()||''):(c.group||'')),models:Array.isArray(c.models)&&c.models.length===5?c.models:defaults};}
 async function save(value){const ms=models(value.models);if(!ms.some(m=>m.enabled))throw Error('Deixe pelo menos um modelo ativo.');const followSales=value.followSales!==false,group=String(followSales?await d.defaultGroup?.()||'':value.group||'').trim();if(group&&!/^(-\d{5,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/.test(group))throw Error('Informe o ID negativo ou @ do grupo de avisos.');if(group&&d.validateGroup)await d.validateGroup(group);await d.setConfig('esim38_restock_config',JSON.stringify({enabled:!!value.enabled,followSales,group,models:ms}));return config();}
 async function record(key,planId,added){await init();if(!key||!Number.isInteger(Number(added))||Number(added)<=0)return false;await d.run('INSERT OR IGNORE INTO esim38_restock(event_key,plan_id,added) VALUES(?,?,?)',[String(key).slice(0,160),Number(planId),Number(added)]);return true;}
 async function publicGroups(c){
  const center=String(await d.defaultGroup?.()||'').trim();
  const groups=new Set([d.officialChannel,center,c.group].filter(Boolean));
  for(const id of groups)if(id.startsWith('@')&&d.resolveChat){
   groups.delete(id);
   groups.add(await d.resolveChat(id));
  }
  return groups;
 }
 async function materialize(){await init();const c=await config();if(!c.enabled)return;const events=await d.all("SELECT * FROM esim38_restock WHERE state='pending' ORDER BY id LIMIT 10");
  for(const e of events){const p=await d.get('SELECT * FROM esim_planos WHERE id=? AND ativo=1',[e.plan_id]);const stock=await available(e.plan_id);if(!p||stock<1){await d.run("UPDATE esim38_restock SET state='skipped' WHERE id=? AND state='pending'",[e.id]);continue;}
   const active=c.models.map((m,i)=>m.enabled?i:null).filter(x=>x!==null);if(!active.length)continue;
   const users=await d.customers();const dest=[...new Map([...[...await publicGroups(c)].map(id=>({id,kind:'group'})),...users.map(id=>({id:String(id),kind:'customer'})).filter(x=>/^\d+$/.test(x.id)&&Number.isSafeInteger(Number(x.id))&&Number(x.id)>0&&Number(x.id)<2**52)].map(x=>[x.id,x])).values()];
   const settings=await d.publicCards?.();
   const rows=await d.stockRows?.(p)||[];
   await tx(d.filename,async({get,run})=>{const event=await get("SELECT id FROM esim38_restock WHERE id=? AND state='pending'",[e.id]);if(!event)return;
    const last=await get('SELECT model_index FROM esim38_restock WHERE model_index IS NOT NULL ORDER BY id DESC LIMIT 1');const pos=active.indexOf(last?.model_index),index=active[(pos+1)%active.length];
    await run('INSERT OR IGNORE INTO esim38_public_text VALUES(?,?)',[e.id,require("./esim-publicidade").legenda(cards.stockCard(settings,{...e,model_index:index},p,stock).text,rows)]);
    for(const target of dest)await run("INSERT OR IGNORE INTO esim38_restock_outbox(event_id,destination,kind) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM esim38_restock_blocked WHERE destination=? AND ?='customer')",[e.id,target.id,target.kind,target.id,target.kind]);
    await run("UPDATE esim38_restock SET state='queued',model_index=? WHERE id=? AND state='pending'",[index,e.id]);
   });
  }
 }
 async function available(planId){return Number((await d.get("SELECT COUNT(*) n FROM esim_estoque WHERE plano_id=? AND status='DISPONIVEL'",[planId]))?.n||0);}
 function render(c,e,p,stock){const values={plano:p.nome_plano,internet:p.internet||'Conforme o plano',adicionados:e.added,disponiveis:stock};return String(c.models[e.model_index]?.text||DEFAULTS[0]).replace(/\{(plano|internet|adicionados|disponiveis)\}/g,(_,key)=>String(values[key]));}
 async function flush(){await init();if(busy)return;busy=true;try{const c=await config();if(!c.enabled||!d.connected())return;
  const rows=await d.all("SELECT o.*,e.plan_id,e.added,e.model_index,b.body AS public_text FROM esim38_restock_outbox o JOIN esim38_restock e ON e.id=o.event_id LEFT JOIN esim38_public_text b ON b.event_id=e.id WHERE o.state='pending' AND o.retry_at<=? ORDER BY o.id LIMIT 8",[Date.now()]);
  const allowed=rows.some(r=>r.kind==="group")?await publicGroups(c):null;
  for(const row of rows){if(row.kind==='group'&&!allowed.has(row.destination)){await d.run("UPDATE esim38_restock_outbox SET state='destination_changed',error='Destino alterado; aviso antigo não reenviado.' WHERE id=? AND state='pending'",[row.id]);continue;}const p=await d.get('SELECT * FROM esim_planos WHERE id=? AND ativo=1',[row.plan_id]),stock=await available(row.plan_id);if(!p||!stock){await d.run("UPDATE esim38_restock_outbox SET state='sold_out' WHERE id=? AND state='pending'",[row.id]);continue;}
   const claim=await d.run("UPDATE esim38_restock_outbox SET state='sending',attempts=attempts+1 WHERE id=? AND state='pending'",[row.id]);if(!claim.changes)continue;
   try{const button=row.kind==='group'?{text:'🛒 Comprar agora',url:await d.purchaseUrl(p.id)}:{text:'🛒 Comprar agora',callback_data:'comprar_esim_'+p.id};if(row.kind==='group'&&!/^https:\/\/t\.me\//.test(button.url||''))throw Error('Link de compra indisponível.');
    const group=row.kind==='group';
    const card=group&&cards.stockCard(await d.publicCards?.(),row,p,stock);
    const result=group
      ?await d.send(row.destination,row.public_text?.startsWith('<b>')?row.public_text:card.text,cards.keyboard(card,button.url,button.url.split('?')[0]+'?start=estoque'),p)
      :await d.send(row.destination,render(c,row,p,stock),{reply_markup:{inline_keyboard:[[button]]}},p);
    if(!result?.message_id)throw Error('Envio não confirmado.');await d.run("UPDATE esim38_restock_outbox SET state='sent',message_id=?,error=NULL WHERE id=?",[String(result.message_id),row.id]);}
   catch(error){const body=error.response?.body||{},status=Number(body.error_code||error.response?.statusCode),wait=Number(body.parameters?.retry_after||0);if(status===429){await d.run("UPDATE esim38_restock_outbox SET state='pending',retry_at=?,error='Limite do Telegram' WHERE state='pending' OR id=?",[Date.now()+Math.max(1000,wait*1000),row.id]);break;}
    const state=status===403?'blocked':status>=400&&status<500?'failed':'uncertain';await d.run('UPDATE esim38_restock_outbox SET state=?,error=? WHERE id=?',[state,status?'Telegram HTTP '+status:'Envio sem confirmação; conferir antes de repetir.',row.id]);if(state==='blocked'&&row.kind==='customer')await d.run('INSERT OR IGNORE INTO esim38_restock_blocked(destination) VALUES(?)',[row.destination]);
   }
   await (d.wait?d.wait(150):new Promise(r=>setTimeout(r,150)));
  }
 }finally{busy=false;}}
 return {init,config,save,record,materialize,flush,available,render};
}
module.exports={publicStock,createEsimRestock,DEFAULTS,models};
