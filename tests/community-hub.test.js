'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const sqlite3=require('sqlite3');
const {createHub,maskName,maskPhone,target,member,allowedCallback}=require('../community-hub');
async function fixture(t){const db=new sqlite3.Database(':memory:');const run=(sql,p=[])=>new Promise((res,rej)=>db.run(sql,p,function(e){e?rej(e):res({changes:this.changes,lastID:this.lastID});}));const get=(sql,p=[])=>new Promise((res,rej)=>db.get(sql,p,(e,r)=>e?rej(e):res(r)));const all=(sql,p=[])=>new Promise((res,rej)=>db.all(sql,p,(e,r)=>e?rej(e):res(r)));let calls=[],membership={status:'member'},connected=true,sendError=null;const bot={getMe:async()=>({id:9,username:'shop_bot'}),getChat:async id=>({id:Number(id),type:id==='-100100'?'channel':'supergroup'}),getChatMember:async(id,user)=>user===9?{status:'administrator',can_post_messages:true}:membership,sendMessage:async(...args)=>{calls.push(['send',...args]);if(sendError)throw sendError;return {message_id:calls.length};},sendPhoto:async(...args)=>{calls.push(['photo',...args]);return {message_id:calls.length};},deleteMessage:async(...args)=>{calls.push(['delete',...args]);if(sendError)throw sendError;return true;},editMessageText:async(...args)=>{calls.push(['edit',...args]);if(sendError)throw sendError;}};
 const socket={user:{id:'557500000000:1@s.whatsapp.net'},groupMetadata:async()=>({participants:[{id:'557500000000@s.whatsapp.net',admin:'admin'}]}),newsletterMetadata:async()=>({id:'123@newsletter',viewer_metadata:{role:'ADMIN'}}),sendMessage:async(...a)=>{calls.push(['wa',...a]);return {key:{id:'WA1',remoteJid:a[0],fromMe:true}};}};
 await run('CREATE TABLE pedidos(id INTEGER PRIMARY KEY,cobrado INTEGER,estornado INTEGER,status TEXT,revenda_id INTEGER,servico_nome TEXT,servico_id INTEGER,valor REAL,revenda_nome TEXT,cliente_nome TEXT,revenda_numero TEXT,cliente_whatsapp TEXT)');await run('CREATE TABLE revendas(id INTEGER PRIMARY KEY,nome TEXT,whatsapp TEXT,saldo REAL,telegram_id TEXT,jid TEXT)');await run("INSERT INTO revendas VALUES(1,'Adriano Silva','5575999991234',100,NULL,NULL)");await run('CREATE TABLE hero_sms_orders(id INTEGER PRIMARY KEY,customer_id INTEGER,payment_method TEXT,status TEXT,refund_status TEXT,price_brl REAL,phone TEXT,sms_code TEXT,activation_id TEXT)');await run('CREATE TABLE hero_sms_wallet_debits(order_id INTEGER PRIMARY KEY)');await run('CREATE TABLE hero_sms_pix_receipts(order_id INTEGER PRIMARY KEY)');await run('CREATE TABLE consulta_assinatura_pagamentos(id INTEGER PRIMARY KEY,status TEXT,cliente_nome TEXT,cliente_numero TEXT,valor_pago REAL,cliente_jid TEXT,confirmado_em TEXT)');
 const deps={run,get,all,bot:()=>connected?bot:null,socket:async()=>connected?socket:null,adminId:77,groups:async()=>[],links:async p=>({telegram:'https://t.me/shop_bot?start='+p,whatsapp:'https://wa.me/557500000000?text=menu'}),adLinks:async()=>({telegram:'https://t.me/shop_bot?start=hero',whatsapp:'https://wa.me/557500000000'})};const hub=createHub(deps);await hub.init();t.after(()=>{hub.stop();return new Promise(r=>db.close(r));});return {hub,run,get,all,calls,deps,settings:{enabled:true,tg_sales:'-100200'},setMember:r=>membership=r,setConnected:v=>connected=v,setError:e=>sendError=e};}
test('masking hides customer identity and rejects JIDs as contact',()=>{assert.equal(maskName('Adriano Silva'),'Ad*** Si***');assert.equal(maskPhone('5575999991234'),'5575 *****-1234');for(const s of ['123@lid','123@telegram','tg:123','1234'])assert.equal(maskPhone(s),'');});
test('destination types preserve negative Telegram IDs and WhatsApp JIDs',()=>{assert.equal(target('tg_sales','-100200'),'-100200');assert.equal(target('wa_sales','123-456@g.us'),'123-456@g.us');assert.equal(target('wa_ads','123@newsletter'),'123@newsletter');assert.throws(()=>target('tg_sales','123456'));assert.throws(()=>target('wa_sales','55750000'));});
test('membership supports restricted members and rejects departed users',()=>{assert(member({status:'member'}));assert(member({status:'restricted',is_member:true}));for(const status of ['left','kicked','restricted'])assert.equal(member({status}),false);});
test('paid order controls stay accessible; new purchases need membership',()=>{for(const s of ['hero_sms_orders','hero_sms_status_21','hero_sms_codes_21_0','hero_sms_finish_confirm_21','hero_sms_replace_21','hero_sms_cancel_21','menu_historico','menu_suporte','esim_manual_2'])assert(allowedCallback(s),s);for(const s of ['hero_sms_buy_1','hero_sms_cat_whatsapp','prem_buy_12_x','esim_pay_saldo_1'])assert.equal(allowedCallback(s),false,s);});
test('activation skips historical sales; unpaid and deposits are not announced',async t=>{const f=await fixture(t);await f.run("INSERT INTO pedidos(id,cobrado,status,revenda_id,valor) VALUES(1,1,'FINALIZADO',1,25)");await f.hub.save(f.settings);await f.run("INSERT INTO pedidos(id,cobrado,status,revenda_id,valor) VALUES(2,0,'PENDENTE',1,25)");await f.hub.tick();assert.equal(f.calls.length,0);await f.run('UPDATE pedidos SET cobrado=1 WHERE id=2');await f.hub.tick();assert.equal(f.calls.length,0);await f.run("UPDATE pedidos SET status='FINALIZADO' WHERE id=2");await f.hub.tick();assert.equal(f.calls.length,1);assert.match(f.calls[0][2],/👤 Cliente:<\/b> Ad\*\*\*/);assert.doesNotMatch(f.calls[0][2],/Adriano|Si\*|📞/);assert(!f.calls[0][2].includes('5575999991234'));assert.equal((await f.get('SELECT saldo FROM revendas')).saldo,100);});
test('duplicate scans send once; cancellation and refund delete original',async t=>{const f=await fixture(t);await f.hub.save(f.settings);await f.run("INSERT INTO pedidos(id,cobrado,status,revenda_id,valor,servico_nome) VALUES(5,1,'FINALIZADO',1,25,'eSIM')");await f.hub.tick();await f.hub.tick();assert.equal(f.calls.length,1);await f.run("UPDATE pedidos SET status='CANCELADO',estornado=1 WHERE id=5");await f.hub.tick();assert.equal(f.calls[1][0],'delete');assert.equal(f.calls[1][1],'-100200');assert.equal(f.calls[1][2],1);assert.equal((await f.get('SELECT state FROM community_outbox')).state,'removed');});
test('Hero requires receipt, excludes external/test and never exposes purchased number or OTP',async t=>{const f=await fixture(t);await f.hub.save(f.settings);await f.run("INSERT INTO hero_sms_orders VALUES(19,1,'saldo','number_received','none',25,'5518981976165','999888','123')");await f.hub.tick();assert.equal(f.calls.length,0);await f.run('INSERT INTO hero_sms_wallet_debits VALUES(19)');await f.hub.tick();assert.equal(f.calls.length,0);await f.run("UPDATE hero_sms_orders SET status='finished' WHERE id=19");await f.hub.tick();assert.equal(f.calls.length,1);assert(!f.calls[0][2].includes('5518981976165'));assert(!f.calls[0][2].includes('999888'));await f.run("INSERT INTO hero_sms_orders VALUES(20,1,'external','number_received','none',25,'123','456','456')");await f.run('INSERT INTO hero_sms_wallet_debits VALUES(20)');await f.hub.tick();assert.equal(f.calls.length,1);});
test('membership prompt retains intent and admin access, read errors fail closed',async t=>{const f=await fixture(t);await f.hub.save({...f.settings,required:true,invite:'https://t.me/+example'});f.setMember({status:'left'});assert.equal(await f.hub.access(123,'hero'),false);assert.equal(await f.hub.takeIntent(123),'hero');assert.equal(await f.hub.access(77),true);f.setMember({status:'member'});assert.equal(await f.hub.access(123),true);f.setConnected(false);assert.equal(await f.hub.access(123),false);});
test('ambiguous send is held across scans and process restart',async t=>{const f=await fixture(t);await f.hub.save(f.settings);f.setError(Error('timeout'));await f.hub.record('pedido:1',{finished:true,name:'Cliente',amount:25});await f.hub.flush();await f.hub.flush();assert.equal(f.calls.length,1);assert.equal((await f.get('SELECT state FROM community_outbox')).state,'uncertain');const again=createHub(f.deps);await again.init();await again.flush();assert.equal(f.calls.length,1);});
test('disconnected transport can retry without losing or duplicating sale',async t=>{const f=await fixture(t);await f.hub.save(f.settings);await f.hub.record('pedido:1',{finished:true,name:'Cliente',amount:25});f.setConnected(false);await f.hub.flush();assert.equal((await f.get('SELECT state FROM community_outbox')).state,'retry');f.setConnected(true);await f.hub.flush();assert.equal(f.calls.length,0);await f.run("UPDATE community_retry SET due=0");await f.hub.flush();await f.hub.flush();assert.equal(f.calls.length,1);});
test('interrupted in-flight sends require review on restart',async t=>{const f=await fixture(t);await f.hub.save(f.settings);await f.hub.record('pedido:1',{finished:true,amount:25});await f.run("UPDATE community_outbox SET state='sending'");const again=createHub(f.deps);await again.init();assert.equal((await f.get('SELECT state FROM community_outbox')).state,'uncertain');await again.flush();assert.equal(f.calls.length,0);});
test('sales use both groups, advertisements only explicit channels',async t=>{const f=await fixture(t);await f.hub.save({...f.settings,wa_sales:'123@g.us',tg_ads:'-100100',wa_ads:'123@newsletter'});await f.hub.record('pedido:4',{finished:true,amount:25});await f.hub.flush();assert.deepEqual(f.calls.map(c=>c[1]),['-100200','123@g.us']);await f.hub.ads({id:1,community_tg_ads:0},'Promoção');assert.equal((await f.all('SELECT * FROM community_outbox')).length,2);await f.hub.ads({id:1,community_tg_ads:1,community_wa_ads:1},'Promoção');await f.hub.flush();assert.deepEqual(f.calls.slice(2).map(c=>c[1]),['-100100','123@newsletter']);assert(!f.calls[2][2].includes('t.me/'));assert.match(f.calls[2][3].reply_markup.inline_keyboard[0][0].url,/start=hero/);});
test('settings validate destination type and group invitation before enabling gate',async t=>{const f=await fixture(t);await assert.rejects(f.hub.save({...f.settings,tg_sales:'-100100'}),/grupo/);await assert.rejects(f.hub.save({...f.settings,required:true,invite:'javascript:alert(1)'}),/t.me/);assert.equal((await f.hub.config()).required,false);assert.equal(f.calls.length,0);});
test('late-created provider tables retain zero baseline, new purchase is not skipped',async t=>{const f=await fixture(t);await f.run('DROP TABLE consulta_assinatura_pagamentos');await f.hub.save(f.settings);await f.run('CREATE TABLE consulta_assinatura_pagamentos(id INTEGER PRIMARY KEY,status TEXT,cliente_nome TEXT,cliente_numero TEXT,valor_pago REAL,cliente_jid TEXT,confirmado_em TEXT)');await f.run("INSERT INTO consulta_assinatura_pagamentos VALUES(1,'PAGO','Teste','5575999991234',25,NULL,CURRENT_TIMESTAMP)");await f.hub.tick();assert.equal(f.calls.length,1);});

test('Telegram numeric IDs stored as whatsapp are never published as phone numbers',async t=>{const f=await fixture(t);await f.hub.save(f.settings);await f.run("UPDATE revendas SET whatsapp='1234567890',telegram_id='1234567890',jid='tg:1234567890' WHERE id=1");await f.run("INSERT INTO pedidos(id,cobrado,status,revenda_id,valor) VALUES(88,1,'FINALIZADO',1,25)");await f.hub.tick();assert.equal(f.calls.length,1);assert(!f.calls[0][2].includes('7890'));assert(!f.calls[0][2].includes('📞'));});

test('DHRU refund updates an already published sale even when cobrado resets to zero',async t=>{const f=await fixture(t);await f.hub.save(f.settings);await f.run("INSERT INTO pedidos(id,cobrado,status,revenda_id,valor) VALUES(12,1,'FINALIZADO',1,25)");await f.hub.tick();await f.run("UPDATE pedidos SET cobrado=0,estornado=1,status='CANCELADO' WHERE id=12");await f.hub.tick();assert.equal(f.calls[1][0],'delete');assert.equal((await f.get('SELECT state FROM community_outbox')).state,'removed');});
test('group gate can be disabled even when a previously validated provider is disconnected',async t=>{const f=await fixture(t);await f.hub.save({...f.settings,required:true,invite:'https://t.me/+example'});f.setConnected(false);await f.hub.save({...f.settings,enabled:false,required:false});assert.equal(await f.hub.access(123),true);});
test('ConsultaVIP does not expose Telegram user ID stored as cliente_numero',async t=>{const f=await fixture(t);await f.hub.save(f.settings);await f.run("INSERT INTO consulta_assinatura_pagamentos VALUES(7,'PAGO','Cliente','1234567890',25,'cvtg:1234567890',CURRENT_TIMESTAMP)");await f.hub.tick();assert.equal(f.calls.length,1);assert(!f.calls[0][2].includes('📞'));});
test('real Telegram purchase input flows check membership again before collecting payment',async()=>{const fs=require('fs'),vm=require('vm'),source=fs.readFileSync(require.resolve('../index.js'),'utf8');const start=source.indexOf('  const communitySession=await carregarSessaoPedido(from);'),end=source.indexOf('  const sessHeroTelegram=',start);assert(start>0&&end>start);for(const etapa of ['entrada','dhru_campo','premium_product','hero_cpf_pix','esim_confirmar','aguardando_gateway_pix']){let checks=0;const context=vm.createContext({from:'tg:123',texto:'abc@example.com',textoOriginal:'abc@example.com',opcao:'abc@example.com',msg:{from:{id:123}},carregarSessaoPedido:async()=>({etapa}),communityHub:{access:async()=>{checks++;return false;}}});const result=await vm.runInContext('(async()=>{'+source.slice(start,end)+"return 'PASSED_GATE';})()",context);assert.equal(checks,1,etapa);assert.equal(result,undefined,etapa);}});

test('public sale contains neither customer price nor internal order reference, and Telegram link exists only on button',async t=>{const f=await fixture(t);await f.hub.save(f.settings);await f.hub.record('hero:28',{finished:true,service:'Número WhatsApp SMS',name:'Adriano',contact:'5575999991234',amount:5,payload:'hero'});await f.hub.flush();const call=f.calls[0];assert.match(call[2],/🎉 VENDA REALIZADA COM SUCESSO!/);assert.doesNotMatch(call[2],/R\$|💰|5,00|hero:28|t.me|Crédito|cancelado/i);assert.equal(call[3].reply_markup.inline_keyboard[0][0].text,'🛒 COMPRAR AGORA');assert.equal(call[3].reply_markup.inline_keyboard[0][0].url,'https://t.me/shop_bot?start=hero');const event=JSON.parse((await f.get('SELECT body FROM community_events')).body);assert.equal(event.amount,undefined);assert.equal((await f.get('SELECT saldo FROM revendas')).saldo,100);});
test('a cancellation before delivery suppresses queued announcements without any provider call',async t=>{const f=await fixture(t);await f.hub.save(f.settings);await f.hub.record('hero:28',{finished:true,amount:5});await f.hub.record('hero:28',{amount:5,canceled:true});await f.hub.flush();assert.equal(f.calls.length,0);assert.equal((await f.get('SELECT state FROM community_outbox')).state,'removed');});
test('WhatsApp keeps private purchase link and deletes original message on cancellation',async t=>{const f=await fixture(t);await f.hub.save({...f.settings,wa_sales:'123@g.us'});await f.hub.record('hero:28',{finished:true,amount:5});await f.hub.flush();const sent=f.calls.find(c=>c[0]==='wa');assert.match(sent[2].text,/wa.me/);assert.doesNotMatch(sent[2].text,/R\$|💰|5,00/);await f.hub.record('hero:28',{amount:5,canceled:true});await f.hub.flush();const deleted=f.calls.filter(c=>c[0]==='wa')[1];assert.equal(deleted[2].delete.id,'WA1');assert.equal(deleted[2].text,undefined);assert.equal((await f.all("SELECT * FROM community_outbox WHERE state='removed'")).length,2);});
test('Telegram delete permission errors are recorded and never produce a cancellation announcement',async t=>{const f=await fixture(t);await f.hub.save(f.settings);await f.hub.record('hero:28',{finished:true,amount:5});await f.hub.flush();f.setError(Object.assign(Error('message cannot be deleted'),{response:{body:{error_code:400}}}));await f.hub.record('hero:28',{canceled:true});await f.hub.flush();assert.equal(f.calls.length,2);assert.equal(f.calls[1][0],'delete');assert.equal((await f.get('SELECT state FROM community_outbox')).state,'failed');await f.hub.flush();assert.equal(f.calls.length,2);});
test('already absent Telegram post is treated as removed',async t=>{const f=await fixture(t);await f.hub.save(f.settings);await f.hub.record('hero:28',{finished:true,amount:5});await f.hub.flush();f.setError(Object.assign(Error('Bad Request: message to delete not found'),{response:{body:{error_code:400}}}));await f.hub.record('hero:28',{canceled:true});await f.hub.flush();assert.equal((await f.get('SELECT state FROM community_outbox')).state,'removed');});
test('cancellation removes the original destination post after destination changes',async t=>{const f=await fixture(t);await f.hub.save(f.settings);await f.hub.record('hero:28',{finished:true,amount:5});await f.hub.flush();await f.hub.save({...f.settings,tg_sales:'-100300'});await f.hub.record('hero:28',{canceled:true});await f.hub.flush();assert.equal(f.calls[1][0],'delete');assert.equal(f.calls[1][1],'-100200');assert.equal(f.calls.length,2);});
test('ambiguous original send without a message ID is held for manual removal, never sent again',async t=>{const f=await fixture(t);await f.hub.save(f.settings);f.setError(Error('timeout'));await f.hub.record('hero:28',{finished:true,amount:5});await f.hub.flush();await f.hub.record('hero:28',{canceled:true});await f.hub.flush();assert.equal(f.calls.length,1);const row=await f.get('SELECT * FROM community_outbox');assert.equal(row.state,'uncertain');assert.match(row.error,/remoção manual/);assert.deepEqual(JSON.parse(row.body),{action:'delete'});});
test('upgrade strips price from pending and already published notices while preserving financial data',async t=>{const f=await fixture(t);await f.hub.save(f.settings);const event={key:'hero:28',service:'Número WhatsApp SMS',name:'Ad***',contact:'5575 *****-1234',amount:5,canceled:false};await f.run('INSERT INTO community_events(event_key,body) VALUES(?,?)',['hero:28',JSON.stringify(event)]);await f.hub.enqueue('hero:28','tg_sales','-100200',{text:'Compra confirmada\n💰 R$ 5,00\n🧾 hero:28',url:'https://t.me/shop_bot?start=hero'});await f.run("UPDATE community_outbox SET state='sent',ref=?",[JSON.stringify({message_id:77})]);const upgraded=createHub(f.deps);await upgraded.init();await upgraded.flush();assert.equal(f.calls[0][0],'edit');assert.equal(f.calls[0][2].message_id,77);assert.doesNotMatch(f.calls[0][1],/R\$|💰|hero:28|t.me/);assert.equal(f.calls[0][2].reply_markup.inline_keyboard[0][0].url,'https://t.me/shop_bot?start=hero');assert.equal((await f.get('SELECT saldo FROM revendas')).saldo,100);});
test('upgrade deletes old cancellation/refund posts with their known references',async t=>{const f=await fixture(t);await f.hub.save(f.settings);await f.run('INSERT INTO community_events(event_key,body) VALUES(?,?)',['hero:28',JSON.stringify({key:'hero:28',canceled:true,amount:5})]);await f.hub.enqueue('hero:28','tg_sales','-100200',{text:'Pedido cancelado\nR$ 5,00\nCrédito devolvido à carteira.'});await f.run("UPDATE community_outbox SET state='sent',ref=?",[JSON.stringify({message_id:88})]);const upgraded=createHub(f.deps);await upgraded.init();await upgraded.flush();await upgraded.flush();assert.deepEqual(f.calls,[['delete','-100200',88]]);assert.equal((await f.get('SELECT state FROM community_outbox')).state,'removed');});
test('interrupted deletion retries idempotently on restart',async t=>{const f=await fixture(t);await f.hub.save(f.settings);await f.hub.record('hero:28',{finished:true,amount:5});await f.hub.flush();await f.hub.record('hero:28',{canceled:true});await f.run("UPDATE community_outbox SET state='sending'");const restarted=createHub(f.deps);await restarted.init();await restarted.flush();assert.equal(f.calls[1][0],'delete');assert.equal((await f.get('SELECT state FROM community_outbox')).state,'removed');});

test('newly canceled published orders are removed even when new sales notifications are disabled',async t=>{const f=await fixture(t);await f.hub.save(f.settings);await f.run("INSERT INTO pedidos(id,cobrado,status,revenda_id,valor) VALUES(12,1,'FINALIZADO',1,25)");await f.hub.tick();await f.hub.save({...f.settings,enabled:false});await f.run("UPDATE pedidos SET status='CANCELADO' WHERE id=12");await f.run("INSERT INTO pedidos(id,cobrado,status,revenda_id,valor) VALUES(13,1,'PENDENTE',1,25)");await f.hub.tick();assert.equal(f.calls.length,2);assert.equal(f.calls[1][0],'delete');assert.equal((await f.get('SELECT COUNT(*) n FROM community_events')).n,1);});
test('an order canceled during an outbound sale is deleted once its message reference arrives',async t=>{const f=await fixture(t);await f.hub.save(f.settings);let release,started;const signal=new Promise(r=>started=r);f.deps.bot().sendMessage=async(...args)=>{f.calls.push(['send',...args]);started();return new Promise(r=>release=()=>r({message_id:99}));};await f.hub.record('hero:28',{finished:true,amount:5});const flushing=f.hub.flush();await signal;await f.hub.record('hero:28',{canceled:true});release();await flushing;await f.hub.flush();assert.equal(f.calls.length,2);assert.deepEqual(f.calls[1],['delete','-100200',99]);assert.equal((await f.get('SELECT state FROM community_outbox')).state,'removed');});

test('paid but unfulfilled Hero purchase cannot announce a successful sale',async t=>{const f=await fixture(t);await f.hub.save(f.settings);await f.run("INSERT INTO hero_sms_orders VALUES(34,1,'pix','uncertain','none',5,NULL,NULL,NULL)");await f.run('INSERT INTO hero_sms_pix_receipts VALUES(34)');await f.hub.tick();assert.equal(f.calls.length,0);await f.run("UPDATE hero_sms_orders SET status='canceled',refund_status='credited' WHERE id=34");await f.hub.tick();assert.equal(f.calls.length,0);});

test('canal oficial publica só novas vendas anônimas e remove cancelamentos',async t=>{
 const f=await fixture(t);
 await f.run("INSERT INTO community_settings VALUES(1,?)",[JSON.stringify({tg_ads:'-1001923840588'})]);
 const order=(id,paid)=>f.run("INSERT INTO pedidos(id,cobrado,status,servico_nome,valor,revenda_id,servico_id) VALUES(?,?,'FINALIZADO','eSIM 555 CLIENTE',75,1,17)",[id,paid]);
 await order(1,1);await f.hub.tick();await order(2,0);await f.hub.tick();assert.equal(f.calls.length,0);
 await f.run('UPDATE pedidos SET cobrado=1 WHERE id=2');await f.hub.tick();await f.hub.tick();
 assert.equal(f.calls.length,1);const [,chat,text,opts]=f.calls[0];
 assert.equal(chat,'-1001923840588');assert.match(text,/eSIM/);assert.doesNotMatch(text,/555|CLIENTE|Adriano|75|R\$/);
 assert.equal(opts.reply_markup.inline_keyboard[0][0].url,'https://t.me/shop_bot?start=servico_17');
 await f.run("UPDATE pedidos SET status='CANCELADO' WHERE id=2");await f.hub.tick();assert.equal(f.calls[1][0],'delete');
 await f.hub.save({officialForm:'1',tg_ads:chat});await order(3,1);await f.hub.tick();
 await f.hub.save({officialForm:'1',officialSales:'on',tg_ads:chat});await f.hub.tick();
 assert.equal(f.calls.length,2);
 await order(4,1);await f.hub.tick();assert.equal(f.calls.length,3);
});

test('welcome uses official channel once and retries only pin',async t=>{
 const f=await fixture(t),bot=f.deps.bot(),{welcome}=require('../welcome')
 const id='-1001923840588'
 const publish=()=>welcome(f.deps,f.hub.config)
 await publish()
 assert.equal(f.calls.length,0)
 await f.run('INSERT OR REPLACE INTO community_settings VALUES(1,?)',[JSON.stringify({tg_ads:id})])
 bot.getChat=async()=>({id:Number(id),type:'channel',username:'CentralUnlockerupdates'})
 assert.equal(await publish(),'permissions')
 bot.getChatMember=async()=>({can_post_messages:true,can_edit_messages:true})
 bot.pinChatMessage=async()=>{throw Error('timeout')}
 await assert.rejects(publish(),/timeout/)
 bot.pinChatMessage=async(chat,msg)=>chat===id&&msg===1
 assert.equal(await publish(),'pinned')
 assert.equal(await publish(),'done')
 assert.equal(f.calls.length,1)
 const options=f.calls[0][3]
 assert.match(options.caption,/Desbloqueios/)
 assert.equal(options.reply_markup.inline_keyboard[1][0].url,'https://t.me/shop_bot?start=canal_suporte')
 assert.equal(await f.hub.access(222,'canal_suporte'),false)
 assert.equal(f.calls[1][1],222)
})

const official=require('../official-channel');
async function dual(t){
 const f=await fixture(t);
 const hub=createHub({...f.deps,officialChannel:official.id});
 await hub.init();
 await f.run("INSERT INTO community_settings VALUES(1,?)",[JSON.stringify({tg_sales:'-100200',tg_ads:official.id})]);
 return {...f,hub};
}
test('manual e agendado usam a mesma fila e separam rodadas',async t=>{
 const f=await dual(t);
 for(const round of ['manual','2026-12-20','2026-12-21']){
  const c={id:1,community_tg_ads:1,proximo_envio:round};
  await Promise.all([f.hub.ads(c,'Oferta'),f.hub.ads(c,'Oferta')]);
  await Promise.all([f.hub.flush(),f.hub.flush()]);
  await f.hub.ads(c,'Oferta');await f.hub.flush();
 }
 for(const id of [official.id,'-100200'])assert.equal(f.calls.filter(c=>c[1]===id).length,3);
 assert.equal(f.calls.length,6);
});
test('venda confirmada sem identificação e remoção nos dois destinos',async t=>{
 const f=await dual(t);await f.hub.tick();
 await f.run("INSERT INTO pedidos(id,cobrado,status,servico_nome,valor) VALUES(7,0,'PENDENTE','eSIM CLIENTE 998877',40)");
 await f.hub.tick();assert.equal(f.calls.length,0);
 await f.run("UPDATE pedidos SET cobrado=1,status='FINALIZADO'");
 await f.hub.tick();await f.hub.tick();
 assert.equal(f.calls.length,2);
 for(const c of f.calls)assert.doesNotMatch(c[2],/CLIENTE|998877|R\$|📞|👤/);
 await f.run("UPDATE pedidos SET estornado=1");await f.hub.tick();
 assert.equal(f.calls.filter(c=>c[0]==='delete').length,2);
});
test('falha incerta não gera repetição nem grava a mensagem de erro bruta',async t=>{
 const f=await dual(t);await f.hub.ads({id:99},'Oferta');
 f.setError(Error('sensitive-example'));await f.hub.flush();f.setError(null);
 await f.hub.flush();assert.equal(f.calls.length,2);
 for(const r of await f.all('SELECT * FROM community_outbox')){
  assert.equal(r.state,'uncertain');assert.doesNotMatch(r.error,/sensitive-example/);
 }
});
test('reposição usa o mesmo texto mesmo se o saldo mudar entre envios',async t=>{
 const fs=require('node:fs'),path=require('node:path');
 const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'restock-'));
 const filename=path.join(dir,'test.db'),db=new sqlite3.Database(filename);
 t.after(()=>new Promise(resolve=>db.close(()=>{fs.rmSync(dir,{recursive:true});resolve()})));
 const query=method=>(sql,p=[])=>new Promise((resolve,reject)=>db[method](sql,p,function(e,row){e?reject(e):resolve(method==='run'?this:row)}));
 const run=query('run'),calls=[];
 await run('CREATE TABLE esim_planos(id INTEGER,ativo INTEGER,nome_plano TEXT,internet TEXT)');
 await run("INSERT INTO esim_planos VALUES(1,1,'teste','5GB')");
 await run('CREATE TABLE esim_estoque(plano_id INTEGER,status TEXT)');
 await run("INSERT INTO esim_estoque VALUES(1,'DISPONIVEL')");
 const queue=require('../esim-restock').createEsimRestock({
  filename,run,get:query('get'),all:query('all'),officialChannel:official.id,
  getConfig:async()=>JSON.stringify({followSales:false,group:official.id}),
  defaultGroup:async()=>'-100200',customers:async()=>[],connected:()=>true,
  purchaseUrl:async()=>'https://t.me/shop_bot?start=esim_1',wait:async()=>{},
  send:async(id,text)=>{calls.push([id,text]);await run("INSERT INTO esim_estoque VALUES(1,'DISPONIVEL')");return {message_id:calls.length}}
 });
 await queue.record('batch',1,1);await queue.record('batch',1,1);
 await queue.materialize();await queue.flush();await queue.flush();
 assert.equal(calls.length,2);assert.equal(calls[0][1],calls[1][1]);
 assert.deepEqual(new Set(calls.map(c=>c[0])),new Set([official.id,'-100200']));
});
test('limite do Telegram pausa apenas o destino afetado',async t=>{
 const f=await dual(t);
 const bot=f.deps.bot(),original=bot.sendMessage;
 let first=true;
 bot.sendMessage=async(...args)=>{
  if(first){first=false;throw {response:{body:{error_code:429,parameters:{retry_after:90}}}};}
  return original(...args);
 };
 await f.hub.ads({id:5},'Oferta');await f.hub.flush();await f.hub.flush();
 assert.equal(f.calls.length,1);
 assert.ok((await f.get('SELECT due FROM community_retry')).due>Date.now()+80000);
 await f.run('UPDATE community_retry SET due=0');await f.hub.flush();
 assert.equal(new Set(f.calls.map(c=>c[1])).size,2);
});

test('eSIM vendido: plano congelado, DDD do estoque, uma publicação por destino e seleção ao esgotar',async t=>{
 const f=await dual(t);
 await f.run('ALTER TABLE pedidos ADD COLUMN esim_offer_json TEXT');
 await f.run('CREATE TABLE esim_estoque(pedido_id INTEGER,plano_id INTEGER,ddd TEXT,status TEXT)');
 await f.run('CREATE TABLE esim_planos(id INTEGER,nome_plano TEXT,ativo INTEGER,delivery_mode TEXT)');
 await f.run("INSERT INTO esim_planos VALUES(4,'Renomeado',1,'STOCK'),(5,'Alternativa',1,'STOCK')");
 await f.run("INSERT INTO esim_estoque VALUES(31,4,'11','VENDIDO'),(NULL,5,'21','DISPONIVEL')");
 await f.hub.tick();
 const plan='eSIM Vivo '+('Internet '.repeat(11))+'70 GB';
 await f.run("INSERT INTO pedidos(id,cobrado,status,servico_nome,valor,revenda_id,esim_offer_json) VALUES(31,1,'PENDENTE','eSIM',25,1,?)",[JSON.stringify({plano_id:4,nome_plano:plan})]);
 await f.hub.tick();assert.equal(f.calls.length,0);
 await f.run("UPDATE pedidos SET status='FINALIZADO'");
 await f.hub.tick();await createHub({...f.deps,officialChannel:official.id}).tick();
 assert.equal(f.calls.length,2);
 for(const [,id,text,opts] of f.calls){
  assert.ok(text.includes(plan));assert.match(text,/DDD:<\/b> 11/);assert.ok(text.includes('Ad***'));
  assert.equal(opts.parse_mode,'HTML');
  assert.deepEqual(opts.reply_markup.inline_keyboard,[[{text:'🛒 COMPRAR AGORA',url:'https://t.me/shop_bot?start=esim_4',style:'primary'}],[{text:'📦 VER TODO O ESTOQUE',url:'https://t.me/shop_bot?start=estoque',style:'primary'}]]);
 }
 assert.equal(await f.hub.access(18,'esim_5'),true);
 assert.equal(await f.hub.access(18,'esim_4'),false);
 assert.equal(f.calls[2][3].reply_markup.inline_keyboard[0][0].callback_data,'esim_5');
 await f.run("UPDATE pedidos SET estornado=1,cobrado=0");await f.hub.tick();await f.hub.tick();
 assert.equal(f.calls.filter(x=>x[0]==='delete').length,2);
});
test('conclusão, privacidade, títulos, botões e emojis por produto',async()=>{
 const {customer,notice,completed}=require('../public-notices');
 const fx=require('../telegram-alerts');
 const ids=Object.fromEntries(Object.keys(fx.keys).map((k,i)=>[k,String(i+1)]));
 for(const [name,mask] of [['Ana B','An***'],['Lu','L***'],['X','***'],['@teste',''],['123456',''],['Cliente','']])assert.equal(customer(name),mask);
 const sms={activation_id:'A',phone:'123',sms_received:1,status:'finished'};
 assert.equal(completed('hero',sms),true);
 for(const changes of [{status:'sms_received'},{sms_received:0},{refund_status:'credited'},{payment_method:'external'}])assert.equal(completed('hero',{...sms,...changes}),false);
 assert.equal(completed('consulta',{status:'PAGO'}),false);
 assert.equal(completed('pedido',{status:'PENDENTE',cobrado:1}),false);
 for(const [source,payload,title,button] of [
  ['consulta','consulta','⭐ NOVA ASSINATURA VIP!','COMPRAR AGORA'],
  ['pedido','premium_9','💎 NOVA ASSINATURA PREMIUM!','COMPRAR AGORA'],
  ['pedido','servico_3','✅ SERVIÇO CONCLUÍDO!','CONTRATAR AGORA'],
  ['hero','hero','🎉 VENDA REALIZADA COM SUCESSO!','COMPRAR AGORA']
 ]){
  const body=await notice({get:async()=>({nome:'Plano Teste'})},async()=>true,source,{servico_id:3,plano_id:9},{payload,name:'Ana B',service:'Número WhatsApp SMS'});
  assert.equal(body.payload,payload);assert.ok(body.button.endsWith(button));
  const out=fx.decorate('sendMessage',[1,body.text,{parse_mode:'HTML'}],{enabled:true,off:[],ids},'compra');
  assert.equal((out?.[1]||body.text).replace(/<[^>]+>/g,''),body.text.replace(/<[^>]+>/g,''));
  assert.ok(body.text.startsWith('<b>'+title+'</b>\n'));assert.ok(body.text.includes('👤 Cliente:</b> An***'));
 }
});
test('estoque público mantém personalização e completa campos ausentes',()=>{
 const {publicStock,DEFAULTS}=require('../esim-restock');
 for(const text of [...DEFAULTS,'Oferta especial\n{plano}']){
  const result=publicStock({models:[{text}]},{added:7,model_index:0},{nome_plano:'Teste',internet:'12GB'},19);
  assert.ok(result.startsWith('📦 Estoque Renovado\n'));
  for(const value of ['Teste','12GB','7','19'])assert.ok(result.includes(value));
  if(text.startsWith('Oferta'))assert.ok(result.includes('Oferta especial'));
 }
});

test('lote gera um aviso por destino após concluir todas as unidades, com total público e retirada ao estornar',async t=>{
 const f=await dual(t);
 await f.run('CREATE TABLE esim38_units(order_id INTEGER,checkout_key TEXT)');
 await f.run('CREATE TABLE esim38_checkouts(checkout_key TEXT,ddd TEXT)');
 await f.run("INSERT INTO esim38_checkouts VALUES('batch','11')");
 await f.run("INSERT INTO esim38_units VALUES(41,'batch'),(42,'batch')");
 await f.run('ALTER TABLE pedidos ADD COLUMN esim_offer_json TEXT');
 await f.run('ALTER TABLE pedidos ADD COLUMN finalizado_em TEXT');
 await f.run('CREATE TABLE esim_planos(id INTEGER,preco_cliente REAL,preco_revenda REAL)');
 await f.run('INSERT INTO esim_planos VALUES(4,40,12)');
 await f.hub.tick();
 for(const id of [41,42])await f.run("INSERT INTO pedidos(id,cobrado,status,servico_nome,valor,revenda_id,esim_offer_json,finalizado_em) VALUES(?,1,?,'eSIM',12,1,?,'2026-12-16 22:04:00')",[id,id===41?'FINALIZADO':'PENDENTE',JSON.stringify({plano_id:4,categoria:'VIVO',nome_plano:'VIVO 70GB'})]);
 await f.hub.tick();assert.equal(f.calls.length,0);
 await f.run("UPDATE pedidos SET status='FINALIZADO'");
 await f.hub.tick();await f.hub.tick();assert.equal(f.calls.length,2);
 const text=f.calls[0][2];
 for(const part of ['🟣','VIVO 70GB','2 unidades','R$ 80,00','16/12 às 19:04','DDD:</b> 11'])assert.ok(text.includes(part),text);
 assert.doesNotMatch(text,/12,00|24,00|Adriano|batch/);
 await f.run('UPDATE pedidos SET estornado=1 WHERE id=42');
 await f.hub.tick();assert.equal(f.calls.filter(c=>c[0]==='delete').length,2);
});
test('public settings rotate independently and escape markup without exposing customer prices',async t=>{
 const f=await fixture(t),input={...f.settings,cardForm:1};
 for(const k of ['esim','stock','service','vip','premium','sms'])input['card_'+k]='Venda & <teste>\nA\nB\nC\nD\nE';
 await f.hub.save(input);
 for(let n=1;n<=6;n++){
  await f.hub.record('hero:'+n,{finished:true,amount:32,payload:'hero',service:'WhatsApp'});
  await f.hub.flush();
  const text=f.calls.at(-1)[2];assert.match(text,/Venda &amp; &lt;teste&gt;/);
  assert.ok(text.endsWith('ABCDEA'[n-1]+' 👇'));assert.doesNotMatch(text,/R\$/);
 }
 const cards=require('../telegram-sale-cards');
 const chip=cards.stockCard((await f.hub.config()).cards,{added:2},{nome_plano:'Ativação',categoria:'CHIP DE ATIVAÇÃO',internet:'50GB',preco_cliente:25},5);
 assert.doesNotMatch(chip.text,/Internet|50GB|R\$/);
 assert.throws(()=>cards.settings({card_sms:'x'}));
});
test('SMS usa catálogo, país, aplicativo e botões separados sem telefone, código ou desconto',async()=>{
 const {notice}=require('../public-notices');
 const sale=await notice({smsPublicOffer:async()=>({preco:23,nome:'WhatsApp'})},async()=>false,'hero',{service:'wa',country:73,sms_code:'838281',phone:'5511999999999',price_brl:10},{payload:'hero',name:'Maria'});
 assert.match(sale.text,/Brasil/);assert.match(sale.text,/23,00/);assert.doesNotMatch(sale.text,/838281|99999|10,00|Maria/);
 assert.equal(sale.payload,'sms_wa');assert.equal(sale.route,'hero');
});
test('Telegram links open each intended screen after the membership check',async()=>{
 const source=require('fs').readFileSync(require.resolve('../index.js'),'utf8');
 const vm=require('vm'),calls=[];
 const capture=name=>(...args)=>calls.push([name,...args]);
 const plan={id:8};
 const ctx={communityHub:{access:async()=>true,takeIntent:async()=>{}},tgJid:id=>'tg:'+id,
  cadastrarClienteTelegram:async()=>({cliente:{id:7}}),planosEsimDisponiveis:async()=>[plan],esimMenu:{groups:async()=>[{plans:[plan]}]},
  mostrarCategoriasEsim:capture('stock'),mostrarModalidadesEsimTelegram:capture('plan'),communityServiceCard:capture('service'),
  enviarServicosBotoesTelegram:capture('services'),premium:{list:capture('premium')},heroTelegramApps:capture('sms'),heroTelegramPaises:capture('countries')};
 vm.runInNewContext(source.slice(source.indexOf('async function communityResume('),source.indexOf('const ggsoma = require(')),ctx);
 for(const [payload,screen] of Object.entries({estoque:'stock',esim_8:'plan',servico_4:'service',premium_7:'service',assinaturas:'premium',servicos:'services',hero:'sms',sms_wa:'countries'})){
  await ctx.communityResume({from:{id:9}},payload);assert.equal(calls.at(-1)[0],screen);
 }
 ctx.communityHub.access=async()=>false;
 await ctx.communityResume({from:{id:9}},'esim_8');assert.equal(calls.length,8);
});

async function saleFixture(t){
 const f=await fixture(t);
 await f.run('CREATE TABLE servicos_catalogo(id INTEGER PRIMARY KEY,nome,ativo,api_provider)');
 await f.run('CREATE TABLE esim_planos(id INTEGER PRIMARY KEY,nome_plano,ativo,possui_internet,internet)');
 const d={...f.deps,title:r=>r.nome,number:async()=>'557500000000',premiumTitle:async()=> 'Gemini Pro 18 meses'};
 const links=require('../wa-sale-links').create(d);
 f.deps.waSale=links.notice;
 return {...f,...links,reopen:()=>require('../wa-sale-links').create(d)};
}
test('WhatsApp envia modelo 1 sem foto ou dados do pedido e mantém exclusão',async t=>{
 const f=await saleFixture(t);
 await f.run("INSERT INTO servicos_catalogo VALUES(700,'Desbloqueio AT&T USA',1,'DHRU')");
 await f.hub.save({...f.settings,wa_sales:'123@g.us'});
 const event={finished:true,amount:25,payload:'servico_700',name:'Ana',service:'IMEI 111122223333444'};
 await f.hub.record('pedido:700',event);
 await f.hub.flush();
 const msg=f.calls.find(c=>c[0]==='wa')[2];
 assert.deepEqual(msg,{text:'🔓 *CENTRALUNLOCKER*\n✅ *Nova venda realizada!*\n\n📦 Serviço: Desbloqueio AT&T USA\n\n🛒 *Solicite o seu também:*\nhttps://wa.me/557500000000?text=ATT-USA'});
 assert.deepEqual(await f.reopen().resolve('att-usa'),{type:'servico',id:700});
 await f.hub.record('pedido:700',{...event,canceled:true});await f.hub.flush();
 assert.equal(f.calls.filter(c=>c[0]==='wa')[1][2].delete.id,'WA1');
});
test('Nomes iguais não redirecionam links antigos mesmo após desativação',async t=>{
 const f=await saleFixture(t);
 await f.run("INSERT INTO servicos_catalogo VALUES(1,'Desbloqueio TIM',1,''),(2,'Desbloqueio TIM',1,'')");
 const [a,b]=await Promise.all([1,2].map(async id=>(await f.notice('servico_'+id)).text.split('text=')[1]));
 assert.notEqual(a,b);
 await f.run('UPDATE servicos_catalogo SET ativo=0 WHERE id=1');
 assert.equal((await f.resolve(a)).id,1);
 assert.equal((await f.resolve(b)).id,2);
 assert.doesNotMatch((await f.notice('servico_1')).text,/wa.me/);
 assert.equal(await f.resolve('Comprar S1'),null);
 assert.equal(await f.resolve('nao-existe'),null);
});
test('Links de SMS, ConsultaVIP, Premium e eSIM abrem a oferta certa',async t=>{
 const f=await saleFixture(t);
 await f.run("INSERT INTO servicos_catalogo VALUES(50,'interno',1,'RENQIS')");
 await f.run("INSERT INTO esim_planos VALUES(101012,'VIVO 70GB',1,1,'70GB')");
 for(const [payload,alias,expected] of [
  ['hero','WhatsApp-BR',{type:'sms',service:'wa',country:'73'}],
  ['consulta','ConsultaVIP',{type:'consulta'}],
  ['premium_50','Gemini-Pro-18M',{type:'premium',id:50}],
  ['esim_101012','Vivo-70GB',{type:'esim',id:101012}]
 ]){
  const body=await f.notice(payload,{service:'wa',country:73});
  assert.equal(body.text.split('text=')[1],alias);
  assert.deepEqual(await f.resolve(alias),expected);
 }
});
