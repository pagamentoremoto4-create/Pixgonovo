'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path'),vm=require('vm'),sqlite=require('sqlite3');
const {createHeroCommerce}=require('../hero-sms-commerce');
const {heroCountryLabel}=require('../hero-sms-countries');
const source=fs.readFileSync(require.resolve('../index.js'),'utf8');
const section=(a,b)=>{const start=source.indexOf(a),end=source.indexOf(b,start);assert(start>=0&&end>start);return source.slice(start,end);};
async function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hero-country-menu-')),file=path.join(dir,'db'),db=new sqlite.Database(file);
 t.after(async()=>{await new Promise(r=>db.close(r));fs.rmSync(dir,{recursive:true,force:true});});
 const run=(s,a=[])=>new Promise((r,j)=>db.run(s,a,function(e){e?j(e):r(this)})),get=(s,a=[])=>new Promise((r,j)=>db.get(s,a,(e,v)=>e?j(e):r(v))),all=(s,a=[])=>new Promise((r,j)=>db.all(s,a,(e,v)=>e?j(e):r(v)));
 await run('CREATE TABLE hero_sms_country_settings(country TEXT PRIMARY KEY,enabled INTEGER)');
 await run("INSERT INTO hero_sms_country_settings VALUES('73',1),('0',1),('187',0)");
 await run('CREATE TABLE hero_sms_country_names(id TEXT PRIMARY KEY,name TEXT)');
 await run("INSERT INTO hero_sms_country_names VALUES('73','Brazil'),('0','Russia'),('187','USA')");
 await run('CREATE TABLE hero_sms_catalog(country TEXT,service TEXT,service_name TEXT,cost REAL,stock INTEGER,active INTEGER,UNIQUE(country,service))');
 await run("INSERT INTO hero_sms_catalog VALUES('73','wa','WhatsApp',1,42,1),('0','wa','WhatsApp',1,12,1),('187','wa','WhatsApp',1,9,1),('73','ig','Instagram',1,15,1),('73','tg','Telegram',1,8,1)");
 await run('CREATE TABLE revendas(id INTEGER PRIMARY KEY,saldo REAL)');await run('INSERT INTO revendas VALUES(1,100)');
 const commerce=createHeroCommerce({run,get,all,filename:file,config:async(k,d)=>k==='hero_commerce_usd_brl'?'6':d,api:async()=>assert.fail('Opening countries must not purchase or query an activation')});
 await commerce.init();await run("UPDATE hero_sms_services SET enabled=0 WHERE code='tg'");await run("UPDATE hero_sms_service_countries SET enabled=0 WHERE service='wa' AND country='187'");
 let session={},text='',keyboard=[];
 const ctx=vm.createContext({heroCountryPicker:require('../hero-country-picker'),run,get,all,heroCommerce:commerce,heroCatalogInit:async()=>{},heroCountriesInit:async()=>{},heroCountryLabel,brl:n=>'R$ '+Number(n).toFixed(2),carregarSessaoPedido:async()=>session,salvarSessaoPedido:async(_,s)=>session=s,enviarTexto:async(_,s)=>text=s,tgBtn:(text,callback_data)=>({text,callback_data}),atualizarCardTelegram:async(_,__,s,k)=>{text=s;keyboard=k;}});
 vm.runInContext(section('async function heroServiceCode(', '// Ofertas SMS usam')+section('async function heroSmsWaPaises(', 'async function heroSmsWaOferta(')+section('async function heroTelegramPaises(', '// Hero SMS: checkout with'),ctx);
 return {ctx,get,run,current:()=>({session,text,keyboard})};
}
test('real catalog selection by app retains its enabled countries without a country preselected',async t=>{
 const f=await fixture(t);const wa=await f.ctx.heroSmsVitrine('',{service:'wa'});
 assert.equal(wa.length,2);assert.deepEqual(Array.from(wa,r=>r.country).sort(),['0','73']);
 assert.equal(wa.find(r=>r.country==='73').stock,42);assert.equal(wa[0].preco,31);
 const ig=await f.ctx.heroSmsVitrine('',{service:'ig'});assert.equal(ig.length,1);assert.equal(ig[0].service,'ig');
 assert.equal((await f.ctx.heroSmsVitrine('',{service:'tg'})).length,0);
 assert.equal((await f.ctx.heroSmsVitrine('',{service:'wa',country:'0'})).length,1);
 assert.equal((await f.ctx.heroSmsVitrine('',{service:'wa',country:'187'})).length,0);
 assert.equal((await f.get('SELECT saldo FROM revendas')).saldo,100);
});
test('WhatsApp and Telegram real country menus use the catalog and respect visibility/stock',async t=>{
 const f=await fixture(t);await f.ctx.heroSmsWaPaises('wa:1','wa');let c=f.current();assert.equal(c.session.heroPaises.length,2);assert.match(c.text,/Brasil.*\+55/);assert.match(c.text,/R\$ 31\.00/);assert.doesNotMatch(c.text,/Nenhum país/);
 await f.ctx.heroTelegramPaises(1,null,'tg:1',{id:1},0,'asc','ig');c=f.current();assert.equal(c.session.heroKeys.length,1);assert.equal(c.session.heroKeys[0].service,'ig');assert.match(c.keyboard[0][0].text,/Brasil/);
 await f.run("UPDATE hero_sms_catalog SET stock=0 WHERE service='wa'");await f.ctx.heroSmsWaPaises('wa:1','wa');assert.match(f.current().text,/Nenhum país habilitado com estoque/);
 assert.equal((await f.get('SELECT saldo FROM revendas')).saldo,100);
});
