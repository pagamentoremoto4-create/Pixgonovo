'use strict';
const {tx}=require('./esim-fulfillment');
const {valid:validDdd}=require('./esim-ddd-reader');
function category(p){return String(p.categoria||'eSIM').trim()||'eSIM';}
function variant(p){const name=String(p.nome_plano||''),value=String(p.internet||'').trim(),match=name.match(/\b(\d+(?:[.,]\d+)?)\s*gb\b/i);if(/sem internet/i.test(value||name))return 'Sem internet';const data=value||(match?match[1]+' GB':'');return data?'Com internet • '+data:/com internet/i.test(name)?'Com internet':'Sem internet';}
function offerName(cat,name){const n=String(name||'').trim(),c=String(cat||'').trim();const key=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]/gi,'').toLowerCase();return c&&n&&!key(n).startsWith(key(c))?c+' • '+n:n;}
function icon(name){return /tim/i.test(name)?'🔵':/claro/i.test(name)?'🔴':/vivo/i.test(name)?'🟣':'📂';}
function createEsimMenu(d){let schema;
 async function init(){if(!schema)schema=(async()=>{
  await d.run('CREATE TABLE IF NOT EXISTS esim_menu_migrations(id TEXT PRIMARY KEY)');
  if(!await d.get("SELECT id FROM esim_menu_migrations WHERE id='v32'")){
   await d.run("UPDATE esim_planos SET categoria=CASE WHEN UPPER(nome_plano) LIKE '%TIM%' THEN 'TIM PRÉ' WHEN UPPER(nome_plano) LIKE '%CLARO%' THEN 'CLARO PRÉ-PAGO' WHEN UPPER(nome_plano) LIKE '%VIVO%' THEN 'VIVO' ELSE categoria END WHERE TRIM(UPPER(COALESCE(categoria,'ESIM'))) IN ('ESIM','ESIM PRÉ-PAGO','ESIM PRE-PAGO')");
   await d.run("INSERT OR IGNORE INTO esim_menu_migrations VALUES('v32')");
  }
  await d.run("INSERT OR IGNORE INTO categorias_produtos(nome) SELECT DISTINCT TRIM(categoria) FROM esim_planos WHERE TRIM(COALESCE(categoria,''))<>''");
  await d.run(`CREATE TABLE IF NOT EXISTS esim_stock_drafts(token TEXT PRIMARY KEY,plan_id INTEGER NOT NULL,ddd TEXT,items_json TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'waiting',created_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
 })().catch(e=>{schema=null;throw e;});return schema;}
 async function groups(plans){await init();const cats=await d.all('SELECT * FROM categorias_produtos WHERE ativo=1 ORDER BY nome COLLATE NOCASE,id');return cats.map(c=>({...c,plans:plans.filter(p=>category(p)===c.nome)})).filter(c=>c.plans.length);}
 async function draft(token,planId,ddd,items){await init();if(!items.length||items.some(i=>i.ddd!==undefined&&!validDdd(i.ddd))||new Set(items.map(x=>x.hash)).size!==items.length)throw Error('O lote contém QR Code repetido ou está vazio.');await d.run('INSERT INTO esim_stock_drafts(token,plan_id,ddd,items_json) VALUES(?,?,?,?)',[token,Number(planId),ddd||'',JSON.stringify(items)]);return token;}
 async function confirm(token){await init();return tx(d.filename,async({get,run})=>{
  const draft=await get('SELECT * FROM esim_stock_drafts WHERE token=?',[String(token)]);if(!draft)throw Error('Confirmação não encontrada.');if(draft.state==='saved')return {already:true,planId:draft.plan_id,count:JSON.parse(draft.items_json).length};if(draft.state!=='waiting')throw Error('Inclusão cancelada.');
  if(Date.now()-Date.parse(draft.created_at+'Z')>86400000)throw Error('Confirmação expirada. Envie o lote novamente.');
  const p=await get('SELECT * FROM esim_planos WHERE id=? AND ativo=1',[draft.plan_id]);if(!p)throw Error('Oferta indisponível.');const items=JSON.parse(draft.items_json);if(items.some(i=>i.ddd!==undefined&&!validDdd(i.ddd)))throw Error('DDD inválido no lote.');
  for(const item of items){if(await get('SELECT id FROM esim_estoque WHERE lpa_hash=?',[item.hash]))throw Error('QR já cadastrado. Nenhum item deste lote foi adicionado.');await run(`INSERT INTO esim_estoque(plano_id,nome_plano,preco_revenda,preco_cliente,arquivo_qr,status,ddd,lpa_completo,smdp,codigo_ativacao,codigo_confirmacao,lpa_hash) VALUES(?,?,?,?,?,'DISPONIVEL',?,?,?,?,?,?)`,[p.id,p.nome_plano,p.preco_revenda,p.preco_cliente||p.preco_revenda,item.file,(item.ddd===undefined?draft.ddd:item.ddd)||null,item.lpaCompleto,item.smdp,item.codigoAtivacao,item.codigoConfirmacao||null,item.hash]);}
  await run("CREATE TABLE IF NOT EXISTS esim38_restock(id INTEGER PRIMARY KEY AUTOINCREMENT,event_key TEXT NOT NULL UNIQUE,plan_id INTEGER NOT NULL,added INTEGER NOT NULL,model_index INTEGER,state TEXT NOT NULL DEFAULT 'pending',created_at TEXT DEFAULT CURRENT_TIMESTAMP)");
  await run('INSERT OR IGNORE INTO esim38_restock(event_key,plan_id,added) VALUES(?,?,?)',['stock:'+draft.token,p.id,items.length]);
  await run("UPDATE esim_stock_drafts SET state='saved' WHERE token=? AND state='waiting'",[draft.token]);return {already:false,planId:draft.plan_id,count:items.length};
 });}
 async function updateDdds(token,values){await init();return tx(d.filename,async({get,run})=>{const row=await get('SELECT * FROM esim_stock_drafts WHERE token=?',[String(token)]);if(!row||row.state!=='waiting')throw Error('Este lote não pode mais ser editado.');const items=JSON.parse(row.items_json);if(!Array.isArray(values)||values.length!==items.length||values.some(x=>!validDdd(x)))throw Error('Informe um DDD brasileiro válido ou deixe vazio para aleatório.');for(let i=0;i<items.length;i++)items[i].ddd=values[i];await run("UPDATE esim_stock_drafts SET items_json=? WHERE token=? AND state='waiting'",[JSON.stringify(items),String(token)]);});}
 return {init,groups,draft,confirm,updateDdds};
}
module.exports={createEsimMenu,category,variant,icon,offerName};
