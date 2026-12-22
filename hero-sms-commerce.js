'use strict';
const {choosePrice}=require('./hero-offer-price');
const {tx}=require('./esim-fulfillment');
const {responseRank}=require('./hero-country-picker');
async function bulk(run,table,columns,rows,suffix=''){for(let i=0;i<rows.length;i+=100){const chunk=rows.slice(i,i+100);await run('INSERT INTO '+table+'('+columns.join(',')+') VALUES '+chunk.map(()=> '('+columns.map(()=>'?').join(',')+')').join(',')+' '+suffix,chunk.flat());}}
const FEATURED=[['wa','WhatsApp'],['tg','Telegram'],['ig','Instagram + Threads'],['lf','TikTok'],['go','Google / YouTube / Gmail'],['fb','Facebook']];
const validService=s=>typeof s==='string'&&/^[a-z0-9]{1,12}$/.test(s)&&s!=='full';
function saleQuote(cost,config){const c=Number(cost),fx=Number(config.fx),flat=Number(config.flat||0),pct=Number(config.pct||0);if(!Number.isFinite(c)||c<0||!Number.isFinite(fx)||fx<=0||!Number.isFinite(flat)||flat<0||!Number.isFinite(pct)||pct<0||pct>=100)throw Error('Configure a cotação efetiva do dólar e as taxas dos números SMS no painel.');const price=Math.ceil((c*fx+25+flat)/(1-pct/100)*100-1e-8)/100;if(price<=0||price>=1000000)throw Error('Preço SMS fora do limite.');return {cost:c,fx,flat,pct,margin:25,price,currency:'USD',createdAt:Date.now()};}
function parseOffers(response,services,rejected=new Map()){if(!response?.data||typeof response.data!=='object'||Array.isArray(response.data)||response.meta?.hasMore===true)throw Error('Catálogo SMS incompleto; dados anteriores preservados.');const result=[];for(const [service,countries]of Object.entries(response.data)){if(!validService(service)||services&&!services.includes(service))continue;if(!countries||typeof countries!=='object'||Array.isArray(countries))throw Error('Países SMS inválidos.');for(const [country,o]of Object.entries(countries)){const cost=o?.prices?.default??o?.prices?.retail??o?.prices?.min,stock=o?.counts?.total;if(!/^\d{1,3}$/.test(country)||cost==null||cost===''||stock==null||!Number.isFinite(Number(cost))||Number(cost)<0||!Number.isSafeInteger(Number(stock))||Number(stock)<0)throw Error('Oferta SMS inválida; catálogo preservado.');const selected=choosePrice(o,rejected.get(service+':'+Number(country)));
  result.push({service,country:String(Number(country)),cost:selected??Number(cost),stock:selected==null?0:Number(stock)});}}return result;}
function createHeroCommerce(d){let schema;async function init(){if(!schema)schema=(async()=>{
 await d.run('CREATE TABLE IF NOT EXISTS hero_sms_catalog(country TEXT NOT NULL,service TEXT NOT NULL,service_name TEXT,cost REAL NOT NULL DEFAULT 0,stock INTEGER NOT NULL DEFAULT 0,active INTEGER NOT NULL DEFAULT 1,updated_at TEXT DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(country,service))');
 await d.run('CREATE TABLE IF NOT EXISTS hero_sms_services(code TEXT PRIMARY KEY,name TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,featured INTEGER NOT NULL DEFAULT 0)');
 await d.run('CREATE TABLE IF NOT EXISTS hero_sms_service_countries(service TEXT NOT NULL,country TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(service,country))');
 await d.run('CREATE TABLE IF NOT EXISTS hero_sms_country_ranks(service TEXT NOT NULL,country TEXT NOT NULL,position INTEGER NOT NULL,PRIMARY KEY(service,country))');
 await d.run('CREATE TABLE IF NOT EXISTS hero_sms_catalog_policy(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL)');
 if(!d.filename)throw Error('Banco de catálogo não configurado.');
 await tx(d.filename,async({run,get})=>{
  for(const [code,name]of FEATURED)await run('INSERT OR IGNORE INTO hero_sms_services(code,name,enabled,featured) VALUES(?,?,1,1)',[code,name]);
  if(!await get('SELECT id FROM hero_sms_catalog_policy WHERE id=1')){
   const old=await d.all('SELECT DISTINCT service,service_name FROM hero_sms_catalog');
   for(const row of old)if(validService(row.service))await run('INSERT OR IGNORE INTO hero_sms_services(code,name,enabled) VALUES(?,?,1)',[row.service,row.service_name||row.service]);
   await run("UPDATE hero_sms_services SET enabled=1 WHERE code<>'full'");
   await run("UPDATE hero_sms_services SET featured=1 WHERE code IN ('wa','tg','ig','lf','go','fb')");
   await run("INSERT OR IGNORE INTO hero_sms_service_countries(service,country,enabled) SELECT h.service,h.country,1 FROM hero_sms_catalog h JOIN hero_sms_services s ON s.code=h.service WHERE h.service<>'full'");
   await run("INSERT OR IGNORE INTO hero_sms_service_countries(service,country,enabled) SELECT 'wa',country,1 FROM hero_sms_country_settings");
   await run("UPDATE hero_sms_service_countries SET enabled=1 WHERE service<>'full'");
   await run("UPDATE hero_sms_catalog SET active=1 WHERE service IN (SELECT code FROM hero_sms_services WHERE enabled=1 AND code<>'full')");
   await run('UPDATE hero_sms_country_settings SET enabled=1');
   await run('INSERT INTO hero_sms_catalog_policy(id,version) VALUES(1,27)');
  }
  await run("UPDATE hero_sms_services SET enabled=0,featured=0 WHERE code='full'");
 });
})().catch(e=>{schema=null;throw e;});return schema;}
 async function settings(){const saved=await d.config('hero_commerce_pricing_v24','');if(saved){const cfg=JSON.parse(saved);saleQuote(0,cfg);return cfg;}return {fx:await d.config('hero_commerce_usd_brl','0'),flat:await d.config('hero_commerce_fee_flat','0'),pct:await d.config('hero_commerce_fee_pct','0')};}
 async function apps(search='',featured=false){await init();const rows=await d.all('SELECT * FROM hero_sms_services WHERE enabled=1 AND code<>\'full\' ORDER BY featured DESC,name COLLATE NOCASE');const q=String(search).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();return rows.filter(x=>(!featured||x.featured)&&(!q||(x.name+' '+x.code).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().includes(q)));}
 async function allowed(service,country){await init();const r=await d.get('SELECT s.code FROM hero_sms_services s JOIN hero_sms_service_countries c ON c.service=s.code WHERE s.code=? AND s.enabled=1 AND c.country=? AND c.enabled=1',[service,String(country)]);return !!r;}
 async function list(service){await init();const rows=await d.all(`SELECT h.*,s.name nome,c.name pais,c.name country_name FROM hero_sms_catalog h JOIN hero_sms_services s ON s.code=h.service JOIN hero_sms_service_countries sc ON sc.service=h.service AND sc.country=h.country LEFT JOIN hero_sms_country_names c ON c.id=h.country WHERE h.service=? AND s.enabled=1 AND sc.enabled=1 AND h.active=1 AND h.stock>0 ORDER BY h.country`,[service]);const cfg=await settings();return rows.map(r=>({...r,preco:saleQuote(r.cost,cfg).price}));}
 async function live(key){if(!validService(key?.service)||!await allowed(key.service,key.country))throw Error('Aplicativo ou país desativado. Escolha novamente.');const response=await d.api('GET','/activations/offers/sms?services='+encodeURIComponent(key.service)+'&countries='+encodeURIComponent(key.country));const rejected=await d.rejectedPrices?.();
 const o=parseOffers(response,[key.service],rejected).find(x=>x.country===String(key.country)&&x.stock>0);if(!o)throw Error('Oferta sem estoque. Nenhuma cobrança foi realizada.');const name=await d.get('SELECT name FROM hero_sms_services WHERE code=?',[key.service]);return {...o,nome:name?.name||key.service,quote:saleQuote(o.cost,await settings())};}
 async function ranks(service){await init();return (await d.all('SELECT country FROM hero_sms_country_ranks WHERE service=? ORDER BY position',[service])).map(r=>r.country);}
 async function sync(names){await init();
  // One complete global snapshot, not hundreds of individual app requests.
  const response=await d.api('GET','/activations/offers/sms');
  const rejected=await d.rejectedPrices?.();
  const rows=parseOffers(response,undefined,rejected);
  if(rejected?.size){
    for(const row of rows){
      const previous=rejected.get(row.service+':'+row.country);
      if(previous)console.log('HERO_PRICE_REFRESH',row.service,row.country,previous,row.stock?row.cost:'unavailable');
    }
  }
  const known=new Map((await d.all('SELECT code,name FROM hero_sms_services')).filter(x=>validService(x.code)).map(x=>[x.code,x.name]));
  for(const x of names)if(validService(x.code)&&String(x.name||'').trim())known.set(String(x.code),String(x.name).slice(0,120));
  for(const o of rows)if(!known.has(o.service))known.set(o.service,o.service);
  for(const [code,name]of FEATURED)if(known.has(code))known.set(code,name);
  const rankRows=[];for(const code of known.keys())responseRank(response,code).forEach((country,position)=>rankRows.push([code,country,position]));
  await tx(d.filename,async({run})=>{
   await bulk(run,'hero_sms_services',['code','name','enabled','featured'],[...known].map(([code,name])=>[code,name,1,FEATURED.some(x=>x[0]===code)?1:0]),'ON CONFLICT(code) DO UPDATE SET name=excluded.name');
   await run('UPDATE hero_sms_catalog SET stock=0');
   await bulk(run,'hero_sms_service_countries',['service','country','enabled'],rows.map(o=>[o.service,o.country,1]),'ON CONFLICT(service,country) DO NOTHING');
   await bulk(run,'hero_sms_catalog',['country','service','service_name','cost','stock','active'],rows.map(o=>[o.country,o.service,known.get(o.service),o.cost,o.stock,1]),'ON CONFLICT(country,service) DO UPDATE SET cost=excluded.cost,stock=excluded.stock,service_name=excluded.service_name');
   await bulk(run,'hero_sms_country_settings',['country','enabled'],rows.filter(o=>o.service==='wa').map(o=>[o.country,1]),'ON CONFLICT(country) DO NOTHING');
   await run('DELETE FROM hero_sms_country_ranks');
   await bulk(run,'hero_sms_country_ranks',['service','country','position'],rankRows,'ON CONFLICT(service,country) DO NOTHING');
  });return rows.length;
 }
 return {init,settings,apps,list,allowed,live,sync,ranks};}
module.exports={FEATURED,validService,saleQuote,parseOffers,createHeroCommerce};
