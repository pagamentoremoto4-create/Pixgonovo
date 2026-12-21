'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),sqlite=require('sqlite3'),fs=require('fs'),os=require('os'),path=require('path');
const {create,chunks}=require('../consultavip-tech');
async function fixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cv44-')),db=new sqlite.Database(':memory:');const run=(s,p=[])=>new Promise((r,j)=>db.run(s,p,function(e){e?j(e):r(this)})),get=(s,p=[])=>new Promise((r,j)=>db.get(s,p,(e,v)=>e?j(e):r(v))),all=(s,p=[])=>new Promise((r,j)=>db.all(s,p,(e,v)=>e?j(e):r(v)));t.after(()=>new Promise(r=>db.close(()=>{fs.rmSync(dir,{recursive:true,force:true});r()})));
await run(`CREATE TABLE consulta_dhru_execucoes(id INTEGER PRIMARY KEY,comando_id,servico_id,cliente_jid,cliente_nome,grupo_whatsapp,entrada,status,order_uuid,resultado,erro,resultado_entregue DEFAULT 0,criado_em DEFAULT CURRENT_TIMESTAMP,atualizado_em,finalizado_em)`);await run('CREATE TABLE consultas_assinatura(id INTEGER PRIMARY KEY,cliente_jid,comando,status,criado_em,resultado_url,erro)');await run('CREATE TABLE consulta_dhru_comandos(id INTEGER PRIMARY KEY,comando,nome_exibicao,servico_id,ativo)');await run('CREATE TABLE servicos_catalogo(id INTEGER PRIMARY KEY,api_provider)');await run('CREATE TABLE dhru_products(catalogo_id)');await run("INSERT INTO consulta_dhru_comandos VALUES(1,'/check','Consulta aparelho',10,1)");await run("INSERT INTO servicos_catalogo VALUES(10,'DHRU')");await run('INSERT INTO dhru_products VALUES(10)');await run('CREATE TABLE consultavip_licencas(id INTEGER PRIMARY KEY,total_consultas DEFAULT 0,ultima_consulta_em)');await run('INSERT INTO consultavip_licencas(id) VALUES(7)');
const sent=[],calls=[],wa={id:70,status:'ATIVA',vencimento_em:'2099-01-01 00:00:00'},d={run,get,all,dataDir:dir,bot:()=>({answerCallbackQuery:async()=>{},sendMessage:async(id,text,options)=>{sent.push({id:String(id),text,options});if(d.failSend)throw Error('network');return {};}}),waLicense:async()=>wa,waUsage:async()=>calls.push('waUsage'),status:l=>l?.status||'SEM_PLANO',product:async()=>({product_uuid:'product',fields:[{name:'IMEI'}]}),fields:p=>p.fields,prompt:f=>'Informe '+f.name,validate:(f,v)=>{if(!/^\d{15}$/.test(v))throw Error('IMEI inválido');return v;},submit:async(p,v,ref)=>{calls.push(ref);if(d.failSubmit)throw Error('timeout');return {orderUuid:'order'};},extractStatus:b=>b.status,extractResult:b=>b.replay,format:t=>t,cancel:()=>{},historyResult:async()=>sent.push({text:'YAN'})};const api=create(d);d.license=(uid,chat)=>api.license(uid,chat,async()=>({id:7,status:'ATIVA'}));await api.init();const q=data=>({id:'callback',from:{id:100},data,message:{chat:{id:100,type:'private'}}}),msg=text=>({from:{id:100,first_name:'Ana'},chat:{id:100,type:'private'},text});return {...d,api,sent,calls,wa,q,msg,options:d};}
test('link requires possession of active WhatsApp, is one-use, preserves license source and suspension',async t=>{const f=await fixture(t);await f.api.callback(f.q('cv44_link'));const code=f.sent.at(-1).text.match(/CV-[A-F0-9]{10}/)[0];assert.equal((await f.api.confirm(code,'5511999999999')).text.includes('vinculada'),true);assert.equal((await f.api.confirm(code,'5511999999999')).text.includes('inválido'),true);const l=await f.license('100',{type:'private'});assert.equal(l.cv44_phone,'5511999999999');f.wa.status='SUSPENSA';assert.equal((await f.license('100',{type:'private'})).status,'SUSPENSA');assert.equal((await f.get('SELECT total_consultas FROM consultavip_licencas')).total_consultas,0);});
test('expired code and inactive subscriber never create a link',async t=>{const f=await fixture(t);await f.api.callback(f.q('cv44_link'));const code=f.sent.at(-1).text.match(/CV-[A-F0-9]{10}/)[0];f.wa.status='SUSPENSA';await f.api.confirm(code,'5511999999999');assert.equal(await f.get('SELECT * FROM consultavip44_links'),undefined);await f.run('UPDATE consultavip44_codes SET expires=0');assert.match((await f.api.confirm(code,'5511999999999')).text,/expirado/);});
test('device menu mirrors active mapped commands, does not expose inactive commands',async t=>{const f=await fixture(t);await f.api.callback(f.q('cv44_devices_0'));assert.match(JSON.stringify(f.sent.at(-1)),/cv44_device_1/);await f.run('UPDATE consulta_dhru_comandos SET ativo=0');await f.api.callback(f.q('cv44_devices_0'));assert.doesNotMatch(JSON.stringify(f.sent.at(-1)),/cv44_device_1/);});
test('private IMEI input is validated; one submission and usage, pending blocks repeats',async t=>{const f=await fixture(t);await f.api.callback(f.q('cv44_device_1'));await f.api.message(f.msg('invalid'));assert.equal(f.calls.length,0);await f.api.message(f.msg('352641353537207'));await confirmRadar(f);assert.deepEqual(f.calls,['cvprivate-1']);assert.equal((await f.get('SELECT total_consultas FROM consultavip_licencas')).total_consultas,1);await f.api.callback(f.q('cv44_device_1'));await f.api.message(f.msg('352641353537207'));await confirmRadar(f);assert.equal(f.calls.length,1);});
test('uncertain provider submission is never retried or charged by this module',async t=>{const f=await fixture(t);f.options.failSubmit=true;await f.api.callback(f.q('cv44_device_1'));await f.api.message(f.msg('352641353537207'));await confirmRadar(f);assert.equal((await f.get('SELECT status FROM consulta_dhru_execucoes')).status,'INCERTA');assert.equal((await f.get('SELECT total_consultas FROM consultavip_licencas')).total_consultas,0);await f.api.callback(f.q('cv44_device_1'));await f.api.message(f.msg('352641353537207'));await confirmRadar(f);assert.equal(f.calls.length,1);});
test('callback and poll completion deliver once to original private owner',async t=>{const f=await fixture(t);await f.api.callback(f.q('cv44_device_1'));await f.api.message(f.msg('352641353537207'));await confirmRadar(f);const b={reference_id:'cvprivate-1',status:'success',replay:'Resultado completo'};await f.api.feedback(b);await f.api.feedback(b);assert.equal(f.sent.filter(x=>x.text==='Resultado completo').length,1);assert.equal(f.sent.at(-1).id,'100');assert.equal((await f.get('SELECT resultado_entregue FROM consulta_dhru_execucoes')).resultado_entregue,1);});
test('delivery failure keeps owned result available and never blindly replays',async t=>{const f=await fixture(t);await f.api.callback(f.q('cv44_device_1'));await f.api.message(f.msg('352641353537207'));await confirmRadar(f);f.options.failSend=true;const b={reference_id:'cvprivate-1',status:'success',replay:'Resposta'};await f.api.feedback(b);assert.equal((await f.get('SELECT state FROM consultavip44_deliveries')).state,'uncertain');f.options.failSend=false;await f.api.feedback(b);assert.equal(f.sent.filter(x=>x.text==='Resposta').length,0);await f.api.callback(f.q('cv44_result_d_1'));assert.equal(f.sent.at(-1).text,'Resposta');});
test('history forbids another owner and group callbacks',async t=>{const f=await fixture(t);await f.run("INSERT INTO consulta_dhru_execucoes(id,cliente_jid,status,resultado) VALUES(9,'cvtg:999','CONCLUIDA','SECRET')");await f.api.callback(f.q('cv44_result_d_9'));assert.equal(f.sent.at(-1).text,'Consulta não encontrada.');const q=f.q('cv44_devices_0');q.message.chat={type:'supergroup',id:-123};await f.api.callback(q);assert.match(f.sent.at(-1).text,/privado/);assert(!JSON.stringify(f.sent).includes('SECRET'));});
test('cancel prevents provider submission; disable between menu and input blocks order',async t=>{const f=await fixture(t);await f.api.callback(f.q('cv44_device_1'));await f.api.callback(f.q('cv44_cancel'));assert.equal(await f.api.message(f.msg('352641353537207')),false);await f.api.callback(f.q('cv44_device_1'));await f.run('UPDATE consulta_dhru_comandos SET ativo=0');await f.api.message(f.msg('352641353537207'));await confirmRadar(f);assert.equal(f.calls.length,0);});
test('long result splitting retains every character including surrogate pairs',()=>{const x=('Longo 🔎\n').repeat(1000);const parts=chunks(x);assert.equal(parts.join(''),x);assert(parts.every(p=>p.length<=3500&&!/[\uD800-\uDBFF]$/.test(p)));});
test('optional fields can be skipped with a button without becoming provider data',async t=>{const f=await fixture(t);f.options.product=async()=>({product_uuid:'p',fields:[{name:'IMEI'},{name:'note',required:false}]});await f.api.callback(f.q('cv44_device_1'));await f.api.message(f.msg('352641353537207'));assert.match(JSON.stringify(f.sent.at(-1)),/cv44_skip/);await f.api.callback(f.q('cv44_skip'));await confirmRadar(f);assert.deepEqual(JSON.parse((await f.get('SELECT entrada FROM consulta_dhru_execucoes')).entrada),{IMEI:'352641353537207'});});
test('campaign is idempotent, schedules 24 hours later, rotates five assets and never enables private broadcasts',async t=>{const f=await fixture(t);const names=['id INTEGER PRIMARY KEY','nome','mensagem','imagem','imagem_2','imagem_3','imagem_4','imagem_5','compra_tipo','destino_clientes','destino_grupo','destino_grupos_whatsapp','destino_status_whatsapp','destino_telegram_central','community_tg_ads','community_wa_ads','grupos_json','modo_envio','recorrencia_horas','intervalo_horas','intervalo_grupos_minutos','parar_sem_estoque','ativo','proximo_envio','ciclos_enviados DEFAULT 0'];await f.run('CREATE TABLE campanhas_anuncios('+names.join(',')+')');await f.run("INSERT INTO campanhas_anuncios(id,ativo,destino_grupos_whatsapp,grupos_json) VALUES(1,1,1,'[\"123@g.us\"]')");const cfg=new Map(),assets=JSON.parse(fs.readFileSync(path.join(__dirname,'../consultavip-art.json')));const camp=require('../consultavip-campaign').create({...f,DATA_DIR:f.dataDir,assets,getConfig:async(k,v)=>cfg.get(k)||v,setConfig:async(k,v)=>cfg.set(k,v),community:{config:async()=>({tg_ads:'@active_ads'})}});const [a,b]=await Promise.all([camp.init(),camp.init()]);assert.equal(a,b);assert.equal((await f.all('SELECT * FROM campanhas_anuncios')).length,2);const c=await f.get('SELECT * FROM campanhas_anuncios WHERE id=?',[a]);assert.equal(c.destino_clientes,0);assert.equal(c.destino_telegram_central,0);assert.equal(c.community_tg_ads,1);assert.equal(c.recorrencia_horas,24);assert(Date.parse(c.proximo_envio+'Z')>Date.now()+23*3600000);for(let i=0;i<5;i++){const x={...c,ciclos_enviados:i};await camp.decorate(x);assert.equal(x.foto_indice_atual,i);assert.equal(x.cv44text,require('../consultavip-campaign').texts[i]);const file=fs.readFileSync(x['imagem'+(i?'_'+(i+1):'')]);assert.equal(file.subarray(0,2).toString('hex'),'ffd8');assert(file.length<150000);}});

async function confirmRadar(f){
 const last=f.edits?.at(-1)||f.sent.at(-1);
 const button=last.options.reply_markup.inline_keyboard.flat().find(b=>b.callback_data?.startsWith('cv44_confirm_'));
 assert.ok(button);
 await f.api.callback(f.q(button.callback_data));
}
test('Radar only submits once and rejects an edited confirmation',async t=>{
 const f=await fixture(t);
 await f.api.callback(f.q('cv44_device_1'));
 await f.api.message(f.msg('352641353537207'));
 const buttons=()=>f.sent.at(-1).options.reply_markup.inline_keyboard.flat();
 const old=buttons()[0].callback_data;
 await f.api.callback(f.q(buttons()[1].callback_data));
 await f.api.message(f.msg('352641353537207'));
 const current=buttons()[0].callback_data;
 await f.api.callback(f.q(old));
 assert.equal(f.calls.length,0);
 await Promise.all([1,2].map(()=>f.api.callback(f.q(current))));
 assert.equal(f.calls.length,1);
});
test('Mini App checks ownership, revalidates the plan and submits one confirmed order',async t=>{
 const f=await fixture(t),u={id:100},request=b=>f.api.mini(u,{id:1,...b})
 assert.equal((await request({action:'menu'})).rows.length,1)
 assert.equal((await request({action:'fields'})).fields[0].label,'IMEI')
 await assert.rejects(request({action:'review',values:['invalid']}))
 const {ticket}=await request({action:'review',values:['490154203237518']})
 assert.equal(f.calls.length,0)
 const confirm={action:'confirm',id:1,ticket}
 await assert.rejects(f.api.mini({id:101},confirm))
 const both=await Promise.allSettled([request(confirm),request(confirm)])
 assert.equal(both.filter(r=>r.status==='fulfilled').length,1)
 assert.deepEqual(f.calls,['cvprivate-1'])
 assert.equal((await request({action:'status'})).status,'PENDENTE')
 await f.api.feedback({reference_id:'cvprivate-1',status:'success',replay:'DEMO'})
 assert.equal((await request({action:'status'})).result,'DEMO')
 await assert.rejects(f.api.mini({id:101},{id:1,action:'status'}))
 f.options.license=async()=>null
 await assert.rejects(request({action:'menu'}))
})
test('Mini App accepts only freshly signed Telegram identities',()=>{
 const {user}=require('../consultavip-mini'),crypto=require('crypto'),token='test-token'
 const signed=age=>{
  const a='auth_date='+ (Math.floor(Date.now()/1000)-age),u='user={"id":100}'
  const key=crypto.createHmac('sha256','WebAppData').update(token).digest()
  const hash=crypto.createHmac('sha256',key).update(a+'\n'+u).digest('hex')
  return u+'&'+a+'&hash='+hash
 }
 assert.equal(user(signed(0),token).id,100)
 assert.equal(user(signed(0),'wrong'),undefined)
 assert.equal(user(signed(1900),token),undefined)
 assert.equal(user(signed(0)+'&user={}',token),undefined)
})
