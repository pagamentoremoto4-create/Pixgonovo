'use strict';
const clean=(v,n=160)=>String(v||'').trim().slice(0,n);
function fields(p={}){return {categoria:clean(p.categoria)||'eSIM',operadora_slug:clean(p.operadora_slug,30).toLowerCase(),internet:clean(p.internet,80),validade:clean(p.validade,80),inicio_validade:clean(p.inicio_validade,200),descricao:clean(p.descricao,1200)};}
function snapshot(p={}){return {plano_id:Number(p.id||p.plano_id)||null,nome_plano:clean(p.nome_plano),...fields(p)};}
function details(p={},full=false){const lines=[];if(p.internet)lines.push('🌐 Internet: '+p.internet);if(p.validade)lines.push('📅 Validade: '+p.validade);if(full&&p.inicio_validade)lines.push('⏱ Início da validade: '+p.inicio_validade);if(full&&p.descricao)lines.push('ℹ️ '+p.descricao);return lines.join('\n');}
function fromOrder(order){try{return JSON.parse(order?.esim_offer_json||'null')||null;}catch{return null;}}
function createEsimOffers(d){let schema;
 async function column(table,name,type){if(!(await d.all('PRAGMA table_info('+table+')')).some(x=>x.name===name))await d.run('ALTER TABLE '+table+' ADD COLUMN '+name+' '+type);}
 async function init(){if(!schema)schema=(async()=>{
  for(const [name,type] of [['categoria',"TEXT DEFAULT 'eSIM'"],['operadora_slug','TEXT'],['descricao','TEXT'],['internet','TEXT'],['validade','TEXT'],['inicio_validade','TEXT']])await column('esim_planos',name,type);
  await column('esim_estoque','plano_id','INTEGER');await column('pedidos','esim_offer_json','TEXT');
  await d.run(`UPDATE esim_estoque SET plano_id=(SELECT MIN(p.id) FROM esim_planos p WHERE TRIM(UPPER(p.nome_plano))=TRIM(UPPER(esim_estoque.nome_plano)) AND p.preco_revenda=esim_estoque.preco_revenda) WHERE plano_id IS NULL AND (SELECT COUNT(*) FROM esim_planos p WHERE TRIM(UPPER(p.nome_plano))=TRIM(UPPER(esim_estoque.nome_plano)) AND p.preco_revenda=esim_estoque.preco_revenda)=1`);
  await d.run(`UPDATE esim_estoque SET plano_id=(SELECT MIN(p.id) FROM esim_planos p WHERE TRIM(UPPER(p.nome_plano))=TRIM(UPPER(esim_estoque.nome_plano))) WHERE plano_id IS NULL AND (SELECT COUNT(*) FROM esim_planos p WHERE TRIM(UPPER(p.nome_plano))=TRIM(UPPER(esim_estoque.nome_plano)))=1`);
  await d.run("CREATE TABLE IF NOT EXISTS categorias_produtos(id INTEGER PRIMARY KEY AUTOINCREMENT,nome TEXT NOT NULL UNIQUE,ativo INTEGER DEFAULT 1,criado_em TEXT DEFAULT CURRENT_TIMESTAMP)");
  await d.run('CREATE INDEX IF NOT EXISTS esim_stock_plan_status ON esim_estoque(plano_id,status,ddd)');
  // Compatibilidade para importações antigas: somente uma correspondência exata pode vincular um novo QR.
  await d.run(`CREATE TRIGGER IF NOT EXISTS esim_offer_insert_check BEFORE INSERT ON esim_estoque BEGIN SELECT CASE WHEN NEW.plano_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM esim_planos WHERE id=NEW.plano_id) THEN RAISE(ABORT,'Plano eSIM inexistente') WHEN NEW.plano_id IS NULL AND (SELECT COUNT(*) FROM esim_planos p WHERE TRIM(UPPER(p.nome_plano))=TRIM(UPPER(NEW.nome_plano)) AND p.preco_revenda=NEW.preco_revenda)<>1 THEN RAISE(ABORT,'Selecione o plano eSIM pelo ID antes de adicionar o QR') END; END`);
  await d.run(`CREATE TRIGGER IF NOT EXISTS esim_offer_insert_bind AFTER INSERT ON esim_estoque WHEN NEW.plano_id IS NULL BEGIN UPDATE esim_estoque SET plano_id=(SELECT id FROM esim_planos p WHERE TRIM(UPPER(p.nome_plano))=TRIM(UPPER(NEW.nome_plano)) AND p.preco_revenda=NEW.preco_revenda LIMIT 1) WHERE id=NEW.id; END`);
 })().catch(e=>{schema=null;throw e;});return schema;}
 async function save(id,data){await init();const f=fields(data);await d.run('INSERT OR IGNORE INTO categorias_produtos(nome) VALUES(?)',[f.categoria]);await d.run('UPDATE esim_planos SET categoria=?,operadora_slug=?,internet=?,validade=?,inicio_validade=?,descricao=? WHERE id=?',[f.categoria,f.operadora_slug||null,f.internet,f.validade,f.inicio_validade,f.descricao,Number(id)]);}
 async function enrich(order,item){const info=fromOrder(order);return {...item,...(info?{nome_plano:info.nome_plano||item.nome_plano,offer:info,plano_id:info.plano_id||item.plano_id}:{})};}
 return {init,save,enrich};
}
module.exports={fields,snapshot,details,fromOrder,createEsimOffers};
