'use strict';
const CHIP='CHIP DE ATIVAÇÃO';
const categories=['TIM','CLARO','VIVO',CHIP];
const types=['Pré-pago','Pós-pago','Controle','Chip de ativação','Personalizado'];
const normalize=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim();

function classify(p){
  const cat=normalize(p.categoria), name=normalize(p.nome_plano);
  const evidence=cat+' '+name;
  const carriers=categories.slice(0,3).filter(c=>evidence.split(' ').includes(c));
  if(/\b(?:CHIP|ESIM) (?:DE )?ATIVACAO\b/.test(evidence)) carriers.push(CHIP);
  // An old upgrade assigned TIM by default. A slug alone is insufficient.
  if(carriers.length!==1) return null;
  const choice=carriers[0], slug=normalize(p.operadora_slug);
  if(slug && slug!==choice && !(choice===CHIP && slug==='ATIVACAO')) return null;
  if(choice===CHIP && (quota(p)||/\d\s*(GB|MB)\b/i.test(name))) return null;
  return choice;
}
function quota(p){
  const value=String(p.internet||'').trim();
  return /^(sem internet|não|nao|0)$/i.test(value)?'':value;
}
function internetLabel(p){
  if(p.categoria===CHIP || Number(p.possui_internet)===0 && p.possui_internet!=null) return 'Sem internet';
  const data=quota(p);
  if(data) return /^com internet$/i.test(data)?'Com internet':'Internet: '+data;
  if(p.internet || /sem internet/i.test(p.nome_plano)) return 'Sem internet';
  const match=String(p.nome_plano).match(/\d+(?:[.,]\d+)?\s*(GB|MB)\b/i);
  return match?'Internet: '+match[0]:/com internet/i.test(p.nome_plano)?'Com internet':'Sem internet';
}
async function migrate(db){
  await migrateCategories(db);
  const {get,run}=db;
  if(await get("SELECT id FROM esim_menu_migrations WHERE id='claro_pre_20gb'")) return;
  const base=await get("SELECT ordem_exibicao FROM esim_planos WHERE id=151508 AND categoria='CLARO'");
  if(!base) return;
  const name='CLARO PRÉ 20GB';
  if(!await get('SELECT id FROM esim_planos WHERE upper(trim(nome_plano))=?',[name])){
    await run(`INSERT INTO esim_planos
      (nome_plano,categoria,operadora_slug,tipo_plano,internet,possui_internet,descricao,
       preco_revenda,preco_cliente,ativo,delivery_mode,revisar_categoria,ordem_exibicao)
      VALUES (?,'CLARO','claro','Pré-pago','20GB',1,'17GB livres + 3GB para YouTube',
              70,70,1,'STOCK',0,?)`,[name,base.ordem_exibicao||0]);
  }
  await run("INSERT INTO esim_menu_migrations VALUES('claro_pre_20gb')");
}
async function migrateCategories({run,get,all}){
  await run('CREATE TABLE IF NOT EXISTS esim_menu_migrations(id TEXT PRIMARY KEY)');
  const cols=await all('PRAGMA table_info(esim_planos)');
  for(const [key,type] of Object.entries({operadora_slug:'TEXT',internet:'TEXT',tipo_plano:'TEXT',possui_internet:'INTEGER',ordem_exibicao:'INTEGER DEFAULT 0',revisar_categoria:'INTEGER DEFAULT 0'})){
    if(!cols.some(c=>c.name===key)) await run('ALTER TABLE esim_planos ADD COLUMN '+key+' '+type);
  }
  for(const c of categories) await run('INSERT INTO categorias_produtos(nome) SELECT ? WHERE NOT EXISTS(SELECT 1 FROM categorias_produtos WHERE nome=?)',[c,c]);
  if(await get("SELECT id FROM esim_menu_migrations WHERE id='fixed_categories_1'")) return;
  for(const p of await all('SELECT * FROM esim_planos')){
    const c=classify(p);
    if(!c){
      await run('UPDATE esim_planos SET revisar_categoria=1 WHERE id=?',[p.id]);
      continue;
    }
    if(c===CHIP) await run("UPDATE esim_planos SET categoria=?,operadora_slug=NULL,tipo_plano=?,internet='',possui_internet=0 WHERE id=?",[c,types[3],p.id]);
    else await run('UPDATE esim_planos SET categoria=?,operadora_slug=? WHERE id=?',[c,c.toLowerCase(),p.id]);
  }
  await run("INSERT INTO esim_menu_migrations VALUES('fixed_categories_1')");
}
function attributes(data){
  const chip=data.categoria===CHIP || data.tipo_plano===types[3];
  const categoria=chip?CHIP:data.categoria;
  if(!categories.includes(categoria)) throw Error('Selecione uma categoria válida.');
  const tipo_plano=chip?types[3]:data.tipo_plano||types[4];
  if(!types.includes(tipo_plano)) throw Error('Tipo de plano inválido.');
  const ordem_exibicao=Number(data.ordem_exibicao||0);
  if(!Number.isSafeInteger(ordem_exibicao)||ordem_exibicao<0) throw Error('Ordem inválida.');
  const possui_internet=Number(!chip && String(data.possui_internet??Number(!!quota(data)))==='1');
  const internet=possui_internet?quota(data).slice(0,80):'';
  if(possui_internet&&!internet) throw Error('Informe a franquia.');
  return {categoria,operadora_slug:chip?null:categoria.toLowerCase(),tipo_plano,ordem_exibicao,possui_internet,internet,revisar_categoria:0};
}
module.exports={categories,types,CHIP,migrate,attributes,internetLabel};
