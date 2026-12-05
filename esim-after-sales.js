'use strict';
const {tx}=require('./esim-fulfillment');
function createEsimAfterSales(d){
 let schema;
 async function init(){if(!schema)schema=(async()=>{
  if(!(await d.all('PRAGMA table_info(esim_estoque)')).some(x=>x.name==='plano_id'))await d.run('ALTER TABLE esim_estoque ADD COLUMN plano_id INTEGER');
  await d.run(`CREATE TABLE IF NOT EXISTS esim_original_qr_archive(order_id INTEGER PRIMARY KEY,item_json TEXT NOT NULL)`);
  await d.run(`CREATE TABLE IF NOT EXISTS esim_delivery_receipts(order_id INTEGER PRIMARY KEY,state TEXT NOT NULL,channel TEXT,error TEXT,updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
  await d.run(`CREATE TABLE IF NOT EXISTS esim_qr_reviews(id INTEGER PRIMARY KEY,order_id INTEGER NOT NULL,customer_id INTEGER NOT NULL,jid TEXT NOT NULL,reason TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'requested',original_json TEXT NOT NULL,replacement_json TEXT,stock_id INTEGER,note TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
  await d.run("CREATE UNIQUE INDEX IF NOT EXISTS esim_review_open ON esim_qr_reviews(order_id) WHERE state IN ('requested','approved','sending','failed')");
  await d.run("UPDATE esim_qr_reviews SET state='failed',note='Envio interrompido. Confira o cliente antes de reenviar o mesmo QR.' WHERE state='sending'");
 })().catch(e=>{schema=null;throw e;});return schema;}
 async function owned(id,customerId){const o=await d.get('SELECT * FROM pedidos WHERE id=? AND revenda_id=?',[Number(id),Number(customerId)]);if(!o||o.status==='CANCELADO'||!String(o.entrada_label||'').startsWith('eSIM'))throw Error('Pedido eSIM indisponível para este cliente.');return o;}
 async function current(order){await init();const swap=await d.get("SELECT replacement_json FROM esim_qr_reviews WHERE order_id=? AND state='sent' ORDER BY id DESC LIMIT 1",[order.id]);if(swap)return JSON.parse(swap.replacement_json);
  const stock=await d.get("SELECT * FROM esim_estoque WHERE pedido_id=? AND revenda_id=? AND status IN ('VENDIDO','EM_ANALISE') ORDER BY id LIMIT 1",[order.id,order.revenda_id]);if(stock)return {...stock,pedido_id:order.id};
  const archived=await d.get('SELECT item_json FROM esim_original_qr_archive WHERE order_id=?',[order.id]);if(archived)return JSON.parse(archived.item_json);
  const manual=await d.get("SELECT * FROM esim_manual_fulfillment WHERE order_id=? AND state='sent'",[order.id]);if(manual?.qr_path){const data=await d.decode(manual.qr_path);return {arquivo_qr:manual.qr_path,nome_plano:order.servico_nome.replace(/^eSIM\s*/i,''),ddd:manual.ddd,pedido_id:order.id,smdp:data.smdp,codigo_ativacao:data.codigoAtivacao,lpa_completo:data.lpaCompleto,lpa_hash:data.hash,codigo_confirmacao:data.codigoConfirmacao};}return null;
 }
 async function archive(id,item){await init();await d.run('INSERT OR IGNORE INTO esim_original_qr_archive(order_id,item_json) VALUES(?,?)',[Number(id),JSON.stringify({...item,pedido_id:Number(id)})]);}
 async function record(id,jid,ok,error=''){await init();await d.run(`INSERT INTO esim_delivery_receipts(order_id,state,channel,error) VALUES(?,?,?,?) ON CONFLICT(order_id) DO UPDATE SET state=excluded.state,channel=excluded.channel,error=excluded.error,updated_at=CURRENT_TIMESTAMP`,[Number(id),ok?'sent':'failed',String(jid).startsWith('tg:')?'Telegram':'WhatsApp',String(error).slice(0,180)]);}
 async function list(customerId,offset=0){await init();return d.all("SELECT p.*,r.state delivery_state FROM pedidos p LEFT JOIN esim_delivery_receipts r ON r.order_id=p.id WHERE p.revenda_id=? AND p.entrada_label LIKE 'eSIM%' ORDER BY p.id DESC LIMIT 10 OFFSET ?",[Number(customerId),Math.max(0,Number(offset)||0)]);}
 async function request(id,customerId,jid,reason){await init();const reasons=['QR Code ilegível','Erro ao instalar','Outro problema'];if(!reasons.includes(reason))throw Error('Selecione um motivo válido.');
  const o=await owned(id,customerId),item=await current(o);if(!item)throw Error('O QR ainda não está disponível. Aguarde a entrega ou fale com o suporte.');
  const result=await tx(d.filename,async({get,run})=>{
   const order=await get('SELECT * FROM pedidos WHERE id=? AND revenda_id=?',[o.id,Number(customerId)]);if(!order||order.status==='CANCELADO')throw Error('Pedido indisponível.');
   const old=await get("SELECT * FROM esim_qr_reviews WHERE order_id=? AND state IN ('requested','approved','sending','failed')",[o.id]);if(old)return {row:old,fresh:false};
   const ins=await run('INSERT INTO esim_qr_reviews(order_id,customer_id,jid,reason,original_json) VALUES(?,?,?,?,?)',[o.id,Number(customerId),jid,reason,JSON.stringify(item)]);return {row:await get('SELECT * FROM esim_qr_reviews WHERE id=?',[ins.lastID]),fresh:true};
  });
  if(result.fresh){await d.alert(result.row).catch(()=>{});await d.send(jid,'✅ Solicitação recebida.\n📦 Pedido #'+o.id+'\nNossa equipe analisará o problema. A troca depende de aprovação. Não é necessário pagar novamente.');}
  else await d.send(jid,'⏳ Já existe uma análise em andamento para o pedido #'+o.id+'. Aguarde nossa equipe.');
  return result.row;
 }
 async function approve(id,{stockId,filePath}={}){await init();let upload;
  if(filePath){const data=await d.decode(filePath);if(!data.hash||!data.smdp||!data.codigoAtivacao||!data.lpaCompleto)throw Error('Envie a imagem original de um QR eSIM válido.');upload={arquivo_qr:filePath,smdp:data.smdp,codigo_ativacao:data.codigoAtivacao,codigo_confirmacao:data.codigoConfirmacao,lpa_completo:data.lpaCompleto,lpa_hash:data.hash};}
  return tx(d.filename,async({get,run})=>{
   const r=await get('SELECT * FROM esim_qr_reviews WHERE id=?',[Number(id)]);if(!r)throw Error('Solicitação não encontrada.');if(['approved','failed'].includes(r.state))return r;if(r.state!=='requested')throw Error('Solicitação já analisada ou envio em andamento.');
   const order=await get('SELECT * FROM pedidos WHERE id=?',[r.order_id]);if(!order||order.status==='CANCELADO')throw Error('Pedido cancelado.');const old=JSON.parse(r.original_json);if(!old.plano_id&&old.id){const bound=await get('SELECT plano_id FROM esim_estoque WHERE id=?',[old.id]);if(bound?.plano_id)old.plano_id=bound.plano_id;}
   let item=upload;
   if(!item){item=await get("SELECT * FROM esim_estoque WHERE id=? AND status='DISPONIVEL' AND (plano_id=? OR (? IS NULL AND TRIM(UPPER(nome_plano))=TRIM(UPPER(?)))) AND COALESCE(ddd,'')=?",[Number(stockId),old.plano_id||null,old.plano_id||null,old.nome_plano,String(old.ddd||'')]);if(!item)throw Error('Escolha uma unidade disponível do mesmo plano e DDD.');if(old.plano_id&&Number(item.plano_id)!==Number(old.plano_id))throw Error('Selecione a mesma oferta, com o mesmo pacote de internet.');if(!item.lpa_hash||!item.smdp||!item.codigo_ativacao)throw Error('QR do estoque sem dados de ativação válidos.');}
   if(old.lpa_hash&&old.lpa_hash===item.lpa_hash)throw Error('A substituição precisa ter um QR diferente do original.');
   if(upload&&await get('SELECT id FROM esim_estoque WHERE lpa_hash=?',[upload.lpa_hash]))throw Error('QR já cadastrado no estoque. Selecione a unidade pelo estoque.');
   if(upload&&await get("SELECT order_id FROM esim_original_qr_archive WHERE json_extract(item_json,'$.lpa_hash')=?",[upload.lpa_hash]))throw Error('QR já vinculado a outro pedido.');
   if(upload&&await get('SELECT order_id FROM esim_manual_fulfillment WHERE qr_hash=?',[upload.lpa_hash]))throw Error('QR já vinculado a uma entrega manual.');
   const duplicate=await get("SELECT id FROM esim_qr_reviews WHERE id<>? AND replacement_json IS NOT NULL AND json_extract(replacement_json,'$.lpa_hash')=?",[r.id,item.lpa_hash]);if(duplicate)throw Error('QR já vinculado a outra troca.');
   if(!upload){const claim=await run("UPDATE esim_estoque SET status='RESERVADO',pedido_id=?,revenda_id=? WHERE id=? AND status='DISPONIVEL'",[r.order_id,r.customer_id,item.id]);if(!claim.changes)throw Error('Unidade indisponível.');}
   item={...item,offer:old.offer,plano_id:old.plano_id||item.plano_id,nome_plano:old.nome_plano,ddd:old.ddd,pedido_id:r.order_id};
   await run('INSERT OR IGNORE INTO esim_original_qr_archive(order_id,item_json) VALUES(?,?)',[r.order_id,JSON.stringify(old)]);
   if(old.id)await run("UPDATE esim_estoque SET status='EM_ANALISE' WHERE id=? AND pedido_id=? AND status='VENDIDO'",[old.id,r.order_id]);
   await run("UPDATE esim_qr_reviews SET state='approved',replacement_json=?,stock_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",[JSON.stringify(item),upload?null:item.id,r.id]);return get('SELECT * FROM esim_qr_reviews WHERE id=?',[r.id]);
  });
 }
 async function reject(id,note){await init();note=String(note||'').trim().slice(0,500);if(!note)throw Error('Informe o motivo da recusa.');const r=await d.get('SELECT * FROM esim_qr_reviews WHERE id=?',[Number(id)]);if(!r)throw Error('Solicitação não encontrada.');const v=await d.run("UPDATE esim_qr_reviews SET state='rejected',note=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND state='requested'",[note,r.id]);if(!v.changes)throw Error('Esta solicitação já foi analisada.');await d.send(r.jid,'📦 Pedido #'+r.order_id+'\nAnálise concluída.\n'+note);return true;}
 async function deliver(id){await init();const r=await d.get('SELECT * FROM esim_qr_reviews WHERE id=?',[Number(id)]);if(!r)throw Error('Solicitação não encontrada.');if(r.state==='sent')return true;
  const claim=await d.run("UPDATE esim_qr_reviews SET state='sending',updated_at=CURRENT_TIMESTAMP WHERE id=? AND state IN ('approved','failed')",[r.id]);if(!claim.changes)throw Error('A troca depende de aprovação ou já está sendo enviada.');
  try{const o=await owned(r.order_id,r.customer_id),item=JSON.parse(r.replacement_json);const ok=await d.deliver(r.jid,item,o,'🔄 QR SUBSTITUÍDO');if(ok!==true)throw Error('Envio não confirmado. Reenvie a mesma substituição após conferir o cliente.');
   await tx(d.filename,async({run})=>{if(r.stock_id)await run("UPDATE esim_estoque SET status='VENDIDO',vendido_em=CURRENT_TIMESTAMP WHERE id=? AND pedido_id=? AND status='RESERVADO'",[r.stock_id,r.order_id]);await run("UPDATE pedidos SET status='FINALIZADO',finalizado_em=CURRENT_TIMESTAMP,atualizado_em=CURRENT_TIMESTAMP WHERE id=? AND status='PENDENTE' AND cobrado=1",[r.order_id]);await run("UPDATE esim_qr_reviews SET state='sent',note=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=? AND state='sending'",[r.id]);});await record(o.id,r.jid,true);return true;
  }catch(e){await d.run("UPDATE esim_qr_reviews SET state='failed',note=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND state='sending'",[String(e.message).slice(0,180),r.id]);throw e;}
 }
 async function resend(id,jid,customerId){const o=await owned(id,customerId),item=await current(o);if(!item)throw Error('QR ainda indisponível.');const active=await d.get("SELECT id FROM esim_qr_reviews WHERE order_id=? AND state IN ('approved','sending','failed')",[o.id]);if(active)throw Error('Substituição em andamento. Aguarde a entrega da equipe.');const ok=await d.deliver(jid,item,o,'✅ SEU eSIM ESTÁ PRONTO!');if(ok===true)await d.run("UPDATE pedidos SET status='FINALIZADO',finalizado_em=CURRENT_TIMESTAMP,atualizado_em=CURRENT_TIMESTAMP WHERE id=? AND status='PENDENTE' AND cobrado=1",[o.id]);return ok;}
 return {init,owned,current,archive,record,list,request,approve,reject,deliver,resend};
}
module.exports={createEsimAfterSales};
