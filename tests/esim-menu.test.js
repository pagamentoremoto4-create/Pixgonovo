'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path'),sqlite=require('sqlite3'),vm=require('vm');
const {createEsimMenu,variant,offerName}=require('../esim-menu');
async function fixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'menu32-')),filename=path.join(dir,'db'),db=new sqlite.Database(filename);db.configure('busyTimeout',10000);t.after(()=>new Promise(r=>db.close(()=>{fs.rmSync(dir,{recursive:true,force:true});r();})));const run=(s,a=[])=>new Promise((r,j)=>db.run(s,a,function(e){e?j(e):r(this)})),get=(s,a=[])=>new Promise((r,j)=>db.get(s,a,(e,v)=>e?j(e):r(v))),all=(s,a=[])=>new Promise((r,j)=>db.all(s,a,(e,v)=>e?j(e):r(v)));
 await run('CREATE TABLE esim_planos(id INTEGER PRIMARY KEY,nome_plano TEXT,categoria TEXT,ativo INTEGER,preco_revenda REAL,preco_cliente REAL,delivery_mode TEXT,manual_minutes INTEGER,internet TEXT)');await run("INSERT INTO esim_planos VALUES(1,'TIM PRE','eSIM',1,50,50,'STOCK',15,NULL),(2,'eSIM TIM PRÉ | DDD 11+16Gb','eSIM',1,55,55,'HYBRID',15,NULL),(3,'CLARO PRÉ-PAGO 20GB','eSIM',1,60,60,'STOCK',15,'20 GB'),(4,'Oferta customizada','MINHA CATEGORIA',1,10,10,'STOCK',15,NULL)");
 await run('CREATE TABLE categorias_produtos(id INTEGER PRIMARY KEY,nome TEXT UNIQUE,ativo INTEGER DEFAULT 1)');await run('CREATE TABLE esim_estoque(id INTEGER PRIMARY KEY,plano_id INTEGER,nome_plano TEXT,preco_revenda REAL,preco_cliente REAL,arquivo_qr TEXT,status TEXT,ddd TEXT,lpa_completo TEXT,smdp TEXT,codigo_ativacao TEXT,codigo_confirmacao TEXT,lpa_hash TEXT)');
 await run("INSERT INTO esim_estoque(id,plano_id,nome_plano,status,ddd,lpa_hash) VALUES(1,1,'TIM PRE','DISPONIVEL','11','existing')");const c=createEsimMenu({filename,run,get,all});await c.init();return {c,filename,run,get,all};}
test('one-time migration groups existing TIM offers, preserves names/prices/QR and honors later manual categories',async t=>{const f=await fixture(t);assert.equal((await f.get('SELECT categoria FROM esim_planos WHERE id=1')).categoria,'TIM');assert.equal((await f.get('SELECT categoria FROM esim_planos WHERE id=2')).categoria,'TIM');assert.equal((await f.get('SELECT categoria FROM esim_planos WHERE id=4')).categoria,'MINHA CATEGORIA');assert.equal((await f.get('SELECT preco_revenda FROM esim_planos WHERE id=2')).preco_revenda,55);assert.equal((await f.get('SELECT lpa_hash FROM esim_estoque')).lpa_hash,'existing');await f.run("UPDATE esim_planos SET categoria='eSIM' WHERE id=1");await createEsimMenu(f).init();assert.equal((await f.get('SELECT categoria FROM esim_planos WHERE id=1')).categoria,'eSIM');});
test('offer labels and internal names support independent prices in different categories',()=>{assert.equal(variant({nome_plano:'TIM PRE'}),'TIM PRE');assert.equal(variant({nome_plano:'eSIM TIM PRÉ | DDD 11+16Gb'}),'eSIM TIM PRÉ | DDD 11+16Gb');assert.equal(variant({nome_plano:'Sem internet',internet:''}),'Sem internet');assert.equal(offerName('TIM PRÉ','Sem internet'),'TIM PRÉ • Sem internet');assert.equal(offerName('CLARO','Sem internet'),'CLARO • Sem internet');assert.equal(offerName('TIM PRÉ','TIM PRE'),'TIM PRE');});
function runtime(f){const source=fs.readFileSync(require.resolve('../index.js'),'utf8'),a=source.indexOf('async function planosEsimDisponiveis'),b=source.indexOf('function textoCatalogoEsimOfertas(',a),messages=[];let state={};const c={getConfig:async()=>"padrao",require:n=>require('../'+n.slice(2)),run:f.run,get:f.get,all:f.all,DB_PATH:f.filename,esimOffers:{init:async()=>{}},esimFulfillment:{init:async()=>{}},precoEsimDaRevenda:async(r,id)=>r===77?23:(await f.get('SELECT preco_revenda FROM esim_planos WHERE id=?',[id])).preco_revenda,salvarSessaoPedido:async(_,s)=>state=s,carregarSessaoPedido:async()=>state,apagarSessaoPedido:async()=>state={},enviarTexto:async(_,s)=>messages.push(s),atualizarCardTelegram:async(_,__,text,keys)=>messages.push({text,keys}),tgBtn:(label,id,style,key,emoji)=>({text:emoji?emoji+" "+label:label,callback_data:id}),esimDeliveryNotice:()=> '⏳ Entrega em até 15 minutos',brl:v=>'R$ '+v,enviarEscolhaDddEsim:async(_,p)=>messages.push({chosen:p.id}),mostrarModalidadesEsimTelegram:async(_,__,___,p)=>messages.push({chosen:p.id}),enviarMenuWhatsApp:async()=>messages.push('MAIN'),enviarMenuTelegram:async()=>messages.push('MAIN')};vm.createContext(c);vm.runInContext(source.slice(a,b),c);return {c,messages,state:()=>state};}
test('WhatsApp opens category then offers and stores stable offer IDs; stock shows quantity and empty hybrid only deadline',async t=>{const f=await fixture(t),r=runtime(f),customer={id:1};await r.c.mostrarCategoriasEsim('wa:1',customer);assert.match(r.messages.at(-1),/🔵 TIM/);assert.doesNotMatch(r.messages.at(-1),/16 GB|R\$/);assert.equal(r.state().etapa,'esim_categorias');await r.c.tratarNavegacaoEsim32('wa:1',customer,'1');assert.equal(r.state().etapa,'esim_ofertas');assert.match(r.messages.at(-1),/TIM PRÉ\*\n🌐 Sem internet\n💰 R\$ 50\n📦 Disponíveis: 1/);assert.match(r.messages.at(-1),/16Gb\*\n🌐 Internet: 16Gb\n💰 R\$ 55\n⏳ Entrega em até 15 minutos/);await r.c.tratarNavegacaoEsim32('wa:1',customer,'2');assert.deepEqual(r.messages.at(-1),{chosen:2});});
test('Telegram category screen buttons open offers and retain individual product callbacks',async t=>{const f=await fixture(t),r=runtime(f);await r.c.mostrarCategoriasEsim('tg:1',{id:1});const first=r.messages.at(-1);assert(first.keys[0][0].callback_data.startsWith('esim_cat32_'));await r.c.mostrarOfertasCategoriaEsim('tg:1',{id:1},r.state().category_ids[0]);assert.deepEqual(Array.from(r.messages.at(-1).keys.slice(0,2),x=>x[0].callback_data),['esim_1','esim_2']);});
test('stock upload stays outside sellable stock until confirmation; repeated confirmation inserts only once',async t=>{const f=await fixture(t);await f.c.draft('token',2,'11',[{file:'original.png',hash:'new',lpaCompleto:'LPA:1$s$a',smdp:'s',codigoAtivacao:'a'}]);assert.equal((await f.get('SELECT COUNT(*) n FROM esim_estoque')).n,1);const results=await Promise.all([f.c.confirm('token'),f.c.confirm('token')]);assert.equal(results.filter(x=>!x.already).length,1);assert.equal((await f.get("SELECT plano_id FROM esim_estoque WHERE lpa_hash='new'")).plano_id,2);assert.equal((await f.get('SELECT preco_revenda FROM esim_planos WHERE id=2')).preco_revenda,55);});
test('duplicate inside a draft is refused and stock conflict rolls back whole batch',async t=>{const f=await fixture(t),item={file:'f',hash:'dup',lpaCompleto:'lpa',smdp:'s',codigoAtivacao:'a'};await assert.rejects(f.c.draft('dup',2,'11',[item,item]),/repetido/);await f.c.draft('conflict',2,'11',[item,{...item,hash:'existing'}]);await assert.rejects(f.c.confirm('conflict'),/Nenhum item/);assert.equal((await f.get('SELECT COUNT(*) n FROM esim_estoque')).n,1);});
test('cancelled or expired draft cannot publish its QR Codes',async t=>{const f=await fixture(t),item={file:'f',hash:'a',lpaCompleto:'lpa',smdp:'s',codigoAtivacao:'a'};await f.c.draft('cancel',2,'11',[item]);await f.run("UPDATE esim_stock_drafts SET state='cancelled' WHERE token='cancel'");await assert.rejects(f.c.confirm('cancel'),/cancelada/);await f.c.draft('old',2,'11',[item]);await f.run("UPDATE esim_stock_drafts SET created_at='2020-01-01 00:00:00' WHERE token='old'");await assert.rejects(f.c.confirm('old'),/expirada/);});
test('mixed-DDD batch saves each recognized DDD, leaves unrecognized random and manual single keeps its DDD',async t=>{const f=await fixture(t),base={file:'f',lpaCompleto:'lpa',smdp:'s',codigoAtivacao:'a'};await f.c.draft('mixed',2,'11',[{...base,hash:'mix11',ddd:'11'},{...base,hash:'mix75',ddd:'75'},{...base,hash:'mixRandom',ddd:''}]);await f.c.confirm('mixed');assert.equal((await f.get("SELECT ddd FROM esim_estoque WHERE lpa_hash='mix11'")).ddd,'11');assert.equal((await f.get("SELECT ddd FROM esim_estoque WHERE lpa_hash='mix75'")).ddd,'75');assert.equal((await f.get("SELECT ddd FROM esim_estoque WHERE lpa_hash='mixRandom'")).ddd,null);await f.c.draft('manual',2,'75',[{...base,hash:'manual40'}]);await f.c.confirm('manual');assert.equal((await f.get("SELECT ddd FROM esim_estoque WHERE lpa_hash='manual40'")).ddd,'75');});
test('DDD correction edits only unconfirmed values and cannot alter saved lots or QR identities',async t=>{const f=await fixture(t),item={file:'f',hash:'correct40',lpaCompleto:'lpa',smdp:'s',codigoAtivacao:'a',ddd:'11'};await f.c.draft('correct',2,'',[item]);await assert.rejects(f.c.updateDdds('correct',['20']));await f.c.updateDdds('correct',['75']);await f.c.confirm('correct');assert.equal((await f.get("SELECT ddd FROM esim_estoque WHERE lpa_hash='correct40'")).ddd,'75');await assert.rejects(f.c.updateDdds('correct',['11']));});
test('WhatsApp category list always reserves 9 for owned eSIM history, even with no stock',async t=>{const f=await fixture(t),r=runtime(f);let opened=0;r.c.mostrarMeusEsims=async(from,c)=>{assert.equal(from,'wa:1');assert.equal(c.id,1);opened++;};await r.c.mostrarCategoriasEsim('wa:1',{id:1});assert.match(r.messages.at(-1),/9️⃣ 📦 Meus eSIMs/);await r.c.tratarNavegacaoEsim32('wa:1',{id:1},'9');assert.equal(opened,1);await f.run('DELETE FROM esim_estoque');await f.run("UPDATE esim_planos SET delivery_mode='STOCK'");await r.c.mostrarCategoriasEsim('wa:1',{id:1});assert.match(r.messages.at(-1),/4️⃣ 📲 CHIP DE ATIVAÇÃO/);assert.match(r.messages.at(-1),/9️⃣ 📦 Meus eSIMs/);await r.c.tratarNavegacaoEsim32('wa:1',{id:1},'9');assert.equal(opened,2);});
test('Four fixed categories, buttons, reseller price, empty state and back navigation',async t=>{
 const f=await fixture(t),r=runtime(f),user={id:77};
 const labels=['🔵 TIM','🔴 CLARO','🟣 VIVO','📲 CHIP DE ATIVAÇÃO'];
 for(const from of ['wa:1','tg:1']){
  const tg=from.startsWith('tg:');
  await r.c.mostrarCategoriasEsim(from,user);
  const menu=r.messages.at(-1);
  if(tg){
   assert.deepEqual(Array.from(menu.keys,x=>x[0].text),[...labels,'📦 Meus eSIMs','⬅️ Voltar']);
   assert.equal(menu.keys[4][0].callback_data,'esim_after_list_0');
   assert.equal(menu.keys[5][0].callback_data,'menu_voltar');
  }else assert.equal(menu,'📱 *COMPRAR eSIM*\n\nSelecione uma categoria abaixo.\n\n1️⃣ 🔵 TIM\n2️⃣ 🔴 CLARO\n3️⃣ 🟣 VIVO\n4️⃣ 📲 CHIP DE ATIVAÇÃO\n\n9️⃣ 📦 Meus eSIMs\n0️⃣ 🏠 Menu principal\n\n👇 Digite a opção desejada.');
  for(const [i,label] of labels.entries()){
   if(tg)await r.c.mostrarOfertasCategoriaEsim(from,user,menu.keys[i][0].callback_data.split('_').pop());
   else await r.c.tratarNavegacaoEsim32(from,user,String(i+1));
   const view=r.messages.at(-1);
   assert.ok((tg?view.text:view).replaceAll('*','').startsWith(label));
   if(i)assert.match(tg?view.text:view,/Indisponível/);
   else assert.match(tg?view.keys[0][0].text:view,/R\$ 23/);
   if(tg)assert.equal(view.keys.at(-1)[0].callback_data,'menu_esim');
   await r.c.tratarNavegacaoEsim32(from,user,'0');
   assert.equal(r.state().etapa,'esim_categorias');
  }
  await r.c.tratarNavegacaoEsim32(from,user,'0');
  assert.equal(r.messages.at(-1),'MAIN');
 }
});
test('plan pages stay within category and exclude inactive stock',async t=>{
 const f=await fixture(t),r=runtime(f);
 await f.run('UPDATE esim_planos SET ativo=0 WHERE id=1');
 for(let i=5;i<16;i++)await f.run("INSERT INTO esim_planos(id,nome_plano,categoria,ativo,preco_revenda,delivery_mode) VALUES(?,?,'TIM',1,10,'HYBRID')",[i,'Plano '+i]);
 await r.c.mostrarCategoriasEsim('wa:1',{id:1});
 const send=text=>r.c.tratarNavegacaoEsim32('wa:1',{id:1},text);
 await send('1');assert.equal(r.state().offer_ids.length,8);assert(!r.state().offer_ids.includes(1));
 await send('proximo');assert.equal(r.state().offer_ids.length,4);
 await send('anterior');assert.equal(r.state().offer_ids[0],2);
});
test('create and edit with unchanged IDs, stock and forced activation rules',async t=>{
 const f=await fixture(t),{tx}=require('../esim-fulfillment'),{savePlan}=require('../esim-offers');
 for(const key of ['descricao','validade','inicio_validade','manual_ddds'])await f.run('ALTER TABLE esim_planos ADD COLUMN '+key+' TEXT');
 const save=(id,data)=>tx(f.filename,db=>savePlan(db,id,data));
 const data={nome_plano:'Nome completo',preco_revenda:'19,90',delivery_mode:'HYBRID',manual_minutes:34,manual_ddds:'11,21',categoria:'CHIP DE ATIVAÇÃO',internet:'20GB',possui_internet:1,ativo:0};
 const id=await save(null,data);
 const read=()=>f.get('SELECT * FROM esim_planos WHERE id=?',[id]);
 const p=await read();
 assert.equal(p.internet,'');assert.equal(p.possui_internet,0);assert.equal(p.ativo,0);assert.equal(p.manual_minutes,34);assert.equal(p.manual_ddds,'11,21');
 await save(id,{...data,categoria:'VIVO',ativo:1,tipo_plano:'Pós-pago',ordem_exibicao:2});
 assert.equal((await read()).internet,'20GB');assert.equal((await read()).nome_plano,data.nome_plano);
 await save(1,{...data,ativo:1});
 assert.equal((await f.get("SELECT plano_id FROM esim_estoque WHERE lpa_hash='existing'")).plano_id,1);
 await assert.rejects(save(id,{...data,categoria:'Outra'}));
 assert.equal((await read()).categoria,'VIVO');
});
test('migration rolls back on failure and preserves conflicting assignments',async t=>{
 const f=await fixture(t),{tx}=require('../esim-fulfillment'),{migrate}=require('../esim-catalog');
 await f.run('DELETE FROM esim_menu_migrations');
 await f.run("UPDATE esim_planos SET categoria='TIM PRÉ' WHERE id=1");
 await f.run("UPDATE esim_planos SET categoria='CLARO PRÉ-PAGO',nome_plano='VIVO' WHERE id=2");
 await assert.rejects(tx(f.filename,async db=>{await migrate(db);throw Error('stop');}),/stop/);
 assert.equal((await f.get('SELECT categoria FROM esim_planos WHERE id=1')).categoria,'TIM PRÉ');
 await tx(f.filename,migrate);await tx(f.filename,migrate);
 assert.equal((await f.get('SELECT categoria FROM esim_planos WHERE id=1')).categoria,'TIM');
 assert.deepEqual(await f.get('SELECT categoria,revisar_categoria FROM esim_planos WHERE id=2'),{categoria:'CLARO PRÉ-PAGO',revisar_categoria:1});
});
test('admin form toggles quota for both activation selectors',()=>{
 const source=fs.readFileSync(require.resolve('../index.js'),'utf8');
 const esimCatalog=require('../esim-catalog');
 const context={esimCatalog,safeHtml:String,internetLabel:esimCatalog.internetLabel};
 vm.createContext(context);
 vm.runInContext(source.slice(source.indexOf('function camposOfertaEsim('),source.indexOf("app.post('/admin/esim/categoria'")),context);
 const html=context.camposOfertaEsim({categoria:'TIM',internet:'20GB'},esimCatalog.categories.map(nome=>({nome})));
 const field=value=>({value,addEventListener(_,fn){this.change=()=>fn({target:this});}});
 const cat=field('TIM'),type=field('Controle'),has=field('1'),input=field('20GB'),wrap={};
 const form={elements:{categoria:cat,tipo_plano:type,possui_internet:has,internet:input},querySelector:()=>wrap};
 vm.runInNewContext(html.split('<script>')[1].split('</script>')[0],{document:{currentScript:{closest:()=>form}}});
 assert.equal(input.disabled,false);
 cat.value=esimCatalog.CHIP;cat.change();
 assert.equal(input.disabled,true);assert.equal(wrap.hidden,true);assert.equal(has.value,'0');assert.equal(type.value,'Chip de ativação');
 cat.value='VIVO';cat.change();has.value='1';has.change();assert.equal(input.required,true);
 type.value='Chip de ativação';type.change();assert.equal(cat.value,esimCatalog.CHIP);assert.equal(input.disabled,true);
});
test('all categories render stocked offers with custom icon fallback and DDD return',async t=>{
 const f=await fixture(t),r=runtime(f),customer={id:77};
 r.c.getRevendaByJidOrNumber=async()=>customer;
 r.c.carregarVisualTelegram=async()=>{};
 for(const [i,cat] of require('../esim-catalog').categories.entries()){
  const id=20+i;
  await f.run("INSERT INTO esim_planos(id,nome_plano,categoria,ativo,delivery_mode,ordem_exibicao) VALUES(?,?,?,1,'STOCK',0)",[id,cat+' Oferta',cat]);
  await f.run("INSERT INTO esim_estoque(plano_id,status,ddd) VALUES(?,'DISPONIVEL','11')",[id]);
  const plan=await f.get('SELECT * FROM esim_planos WHERE id=?',[id]);
  for(const from of ['tg:1','wa:1']){
   await r.c.voltarOfertasEsim(from,plan);
   assert.ok(r.state().offer_ids.includes(id));
   assert.ok(JSON.stringify(r.messages.at(-1)).includes(cat+' Oferta'));
   await r.c.tratarNavegacaoEsim32(from,customer,String(r.state().offer_ids.indexOf(id)+1));
   assert.equal(r.messages.at(-1).chosen,id);
  }
 }
});

test('cinco modelos WA usam estoque real, preço da revenda e retorno direto sem mudar Telegram',async t=>{
 const f=await fixture(t),r=runtime(f),customer={id:77},from='wa:1';
 r.c.getRevendaByJidOrNumber=async()=>customer;
 r.c.mostrarMeusEsims=async()=>r.messages.push('MINE');
 r.c.carregarVisualTelegram=async()=>{};
 const send=text=>r.c.tratarNavegacaoEsim32(from,customer,text);
 for(const model of ['caixas','compacto','destaque','divisorias','comercial']){
  r.c.getConfig=async()=>model;
  await r.c.mostrarCategoriasEsim(from,customer);
  const menu=r.messages.at(-1);
  assert.match(menu,/TIM PRÉ/);
  assert.match(menu,/R\$ 23/);
  assert.match(menu,/1 disponível/);
  assert.doesNotMatch(menu,/CLARO|16Gb/);
  if(model==='caixas')assert.match(menu,/╭━━ 🔵 \*TIM\*[\s\S]*┃ └ ✅ 1 disponível/);
  await send('1');
  assert.equal(r.messages.at(-1).chosen,1);
  await r.c.voltarOfertasEsim(from,r.state().plano);
  assert.equal(r.messages.at(-1),menu);
  await send('9');assert.equal(r.messages.at(-1),'MINE');
  await send('0');assert.equal(r.messages.at(-1),'MAIN');
  await r.c.mostrarCategoriasEsim('tg:1',customer);
  assert.equal(r.state().etapa,'esim_categorias');
 }
});
test('WA preserva número e ID, pula 9 e revalida opções esgotadas',async t=>{
 const f=await fixture(t),r=runtime(f),from='wa:1',user={id:77};
 r.c.getConfig=async(k,v)=>v;
 for(let i=5;i<=13;i++){
  await f.run("INSERT INTO esim_planos(id,nome_plano,categoria,ativo,preco_revenda,delivery_mode) VALUES(?,?,'TIM',1,20,'STOCK')",[i,'Plano '+i]);
  await f.run("INSERT INTO esim_estoque(plano_id,status,ddd) VALUES(?,'DISPONIVEL','11')",[i]);
 }
 await r.c.mostrarCategoriasEsim(from,user);
 assert.equal(r.state().choices[9],undefined);
 assert.equal(r.state().choices[10].id,12);
 await f.run("UPDATE esim_estoque SET status='RESERVADO' WHERE plano_id=1");
 await r.c.tratarNavegacaoEsim32(from,user,'10');
 assert.equal(r.messages.at(-1).chosen,12);
 await r.c.mostrarCategoriasEsim(from,user);
 await f.run("UPDATE esim_estoque SET status='RESERVADO'");
 await r.c.tratarNavegacaoEsim32(from,user,'1');
 assert.match(r.messages.at(-1),/Nenhum plano disponível/);
});

test('nomes curtos dos seis planos só nas listas WhatsApp',async t=>{
 const f=await fixture(t),r=runtime(f),user={id:77};
 const names=[
  ['TIM PRE','TIM PRÉ','TIM'],
  ['TIM PRÉ • eSIM TIM PRÉ +6Gb','TIM PRÉ 6GB','TIM'],
  ['CLARO PRÉ-PAGO • Sem internet','CLARO PRÉ','CLARO'],
  ['CLARO PRÉ 20GB','CLARO PRÉ 20GB','CLARO'],
  ['VIVO 70Gb','VIVO 70GB','VIVO'],
  ['CHIP OCUPAR ESPACO','CHIP ATIVAÇÃO','CHIP DE ATIVAÇÃO']
 ];
 for(const [i,[full,,category]] of names.entries()){
  await f.run("INSERT INTO esim_planos(id,nome_plano,categoria,ativo,delivery_mode) VALUES(?,?,?,1,'STOCK')",[30+i,full,category]);
  await f.run("INSERT INTO esim_estoque(plano_id,status,ddd) VALUES(?,'DISPONIVEL','11')",[30+i]);
 }
 await f.run('UPDATE esim_planos SET ativo=0 WHERE id<30');
 for(const model of Object.keys(require('../wa-esim-models').models)){
  r.c.getConfig=async()=>model;
  await r.c.mostrarCategoriasEsim('wa:1',user);
  if(model==='padrao'){
   for(const group of await f.c.groups()){
    await r.c.mostrarOfertasCategoriaEsim('wa:1',user,group.id);
    const text=r.messages.at(-1);
    await r.c.mostrarOfertasCategoriaEsim('tg:1',user,group.id);
    for(const [full,short,cat] of names.filter(row=>row[2]===group.nome)){
     assert.ok(text.includes('*'+short+'*'));
     assert.ok(r.messages.at(-1).keys.some(([b])=>b.text.startsWith(full+' •')));
    }
   }
  }else{
   const text=r.messages.at(-1);
   for(const [,short] of names)assert.ok(text.includes('*'+short+' —')||text.includes('*'+short+'*'));
   assert.ok(text.includes('📲 *ATIVAÇÃO*'));
  }
 }
});
