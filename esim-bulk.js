'use strict';
const {tx}=require('./esim-fulfillment');
const {validatePurchase,cents}=require('./esim-pix-debt');
const {snapshot}=require('./esim-offers');
const safeQty=(n,limit=100)=>Number.isSafeInteger(Number(n))&&Number(n)>=1&&Number(n)<=limit;
function createEsimBulk(d){let ready;
 async function init(){if(!ready)ready=(async()=>{
  await d.prepare?.();
  await d.run(`CREATE TABLE IF NOT EXISTS esim38_checkouts(checkout_key TEXT PRIMARY KEY,customer_id INTEGER NOT NULL,jid TEXT NOT NULL,plan_id INTEGER NOT NULL,ddd TEXT NOT NULL DEFAULT '',quantity INTEGER NOT NULL,total_cents INTEGER NOT NULL,unit_cents INTEGER NOT NULL,state TEXT NOT NULL DEFAULT 'held',payment_id TEXT,gateway TEXT,expires_at TEXT NOT NULL,first_order_id INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(gateway,payment_id))`);
  await d.run(`CREATE TABLE IF NOT EXISTS esim38_units(order_id INTEGER PRIMARY KEY,checkout_key TEXT NOT NULL,unit_index INTEGER NOT NULL,stock_id INTEGER,state TEXT NOT NULL DEFAULT 'waiting',error TEXT,updated_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(checkout_key,unit_index))`);
  await d.run("CREATE TABLE IF NOT EXISTS esim43_delivery_menus(checkout_key TEXT PRIMARY KEY,state TEXT NOT NULL DEFAULT 'pending',updated_at TEXT DEFAULT CURRENT_TIMESTAMP)");
  await d.run("UPDATE esim43_delivery_menus SET state='uncertain',updated_at=CURRENT_TIMESTAMP WHERE state='sending'");
  await d.run("CREATE TABLE IF NOT EXISTS esim38_legacy_ready(order_id INTEGER PRIMARY KEY,state TEXT DEFAULT 'ready')");
  await d.run("UPDATE esim38_legacy_ready SET state='uncertain' WHERE state='sending'");
  await d.run("UPDATE esim38_units SET state='uncertain',error='Envio interrompido. Confira antes de reenviar o mesmo QR.' WHERE state='sending'");
 })().catch(e=>{ready=null;throw e});return ready;}
 function context(x){if(!String(x.key||'').startsWith('bulk38:')||!safeQty(x.quantity,x.stockOnly?Number.MAX_SAFE_INTEGER:100)||!Number.isSafeInteger(Number(x.planId))||!Number(x.customerId)||!x.jid||!Number.isFinite(Number(x.total))||cents(x.total)<=0)throw Error('Compra em quantidade inválida.');return {...x,quantity:Number(x.quantity),planId:Number(x.planId),customerId:Number(x.customerId),totalCents:cents(x.total),ddd:String(x.ddd||'')};}
 function match(h,x){return h&&h.customer_id===x.customerId&&h.jid===x.jid&&h.plan_id===x.planId&&h.ddd===x.ddd&&h.quantity===x.quantity&&h.total_cents===x.totalCents;}
 async function reserve(input){await init();const x=context(input);return tx(d.filename,async({get,run})=>{
  const old=await get('SELECT * FROM esim38_checkouts WHERE checkout_key=?',[x.key]);if(old){if(!match(old,x))throw Error('Esta reserva pertence a outra compra.');return old;}
  const p=await get('SELECT * FROM esim_planos WHERE id=? AND ativo=1',[x.planId]);if(!p)throw Error('Plano indisponível.');
  const manual=p.delivery_mode==='HYBRID'&&(!x.ddd||String(p.manual_ddds||'').split(/[ ,;]+/).includes(x.ddd));
  const expires=new Date(Date.now()+15*60000).toISOString();let claimed=0;
  for(let i=0;i<x.quantity;i++){
   const stock=await get("SELECT * FROM esim_estoque WHERE plano_id=? AND status='DISPONIVEL' AND (?='' OR COALESCE(ddd,'')=?) ORDER BY id LIMIT 1",[x.planId,x.ddd,x.ddd]);if(!stock)break;
   const r=await run("UPDATE esim_estoque SET status='RESERVADO',reserva_token=?,reservado_por=?,reservado_em=CURRENT_TIMESTAMP WHERE id=? AND status='DISPONIVEL'",[x.key,x.jid,stock.id]);if(!r.changes)throw Error('Estoque ocupado. Tente novamente.');claimed++;
  }
  if(claimed<x.quantity&&(input.stockOnly||!manual))throw Error('Estoque insuficiente para esta quantidade. Nenhuma cobrança foi realizada.');
  const unit=x.totalCents/x.quantity;if(!Number.isSafeInteger(unit))throw Error('Preço unitário divergente.');
  await run('INSERT INTO esim38_checkouts(checkout_key,customer_id,jid,plan_id,ddd,quantity,total_cents,unit_cents,expires_at) VALUES(?,?,?,?,?,?,?,?,?)',[x.key,x.customerId,x.jid,x.planId,x.ddd,x.quantity,x.totalCents,unit,expires]);return get('SELECT * FROM esim38_checkouts WHERE checkout_key=?',[x.key]);
 });}
 async function bind(key,paymentId,gateway){await init();return tx(d.filename,async({get,run})=>{const h=await get('SELECT * FROM esim38_checkouts WHERE checkout_key=?',[key]);if(!h||h.state!=='held')throw Error('Reserva indisponível.');if(h.payment_id&&!(h.payment_id===String(paymentId)&&h.gateway===gateway))throw Error('Esta reserva já possui um Pix.');await run('UPDATE esim38_checkouts SET payment_id=?,gateway=? WHERE checkout_key=?',[String(paymentId),gateway,key]);});}
 async function release(key){await init();return tx(d.filename,async({get,run})=>{const h=await get('SELECT * FROM esim38_checkouts WHERE checkout_key=?',[key]);if(!h||h.state!=='held')return false;if(h.payment_id){const p=await get('SELECT status FROM pix_pedidos WHERE payment_id=? AND gateway=?',[h.payment_id,h.gateway]);if(['completed','delivery_pending','manual_pending','delivered'].includes(p?.status))return false;}
  await run("UPDATE esim_estoque SET status='DISPONIVEL',reserva_token=NULL,reservado_por=NULL,reservado_em=NULL WHERE status='RESERVADO' AND reserva_token=? AND pedido_id IS NULL",[key]);await run("UPDATE esim38_checkouts SET state='expired' WHERE checkout_key=? AND state='held'",[key]);return true;});}
 async function expire(){await init();const rows=await d.all("SELECT checkout_key FROM esim38_checkouts WHERE state='held' AND julianday(expires_at)<=julianday('now') LIMIT 100");for(const r of rows)await release(r.checkout_key);}
 async function allocate(input){await init();const x=context(input);return tx(d.filename,async({get,run})=>{
  const h=await get('SELECT * FROM esim38_checkouts WHERE checkout_key=?',[x.key]);if(!match(h,x))throw Error('Reserva e pagamento divergentes.');
  if(h.first_order_id)return {firstOrderId:h.first_order_id,reused:true};
  if(!['held','expired'].includes(h.state))throw Error('Compra indisponível.');
  const rev=await get('SELECT * FROM revendas WHERE id=?',[x.customerId]),p=await get('SELECT * FROM esim_planos WHERE id=?',[x.planId]);if(!rev||!p||(!x.paymentId&&!p.ativo))throw Error('Cliente ou plano indisponível.');
  if(x.paymentId){const pay=await get('SELECT * FROM pix_pedidos WHERE payment_id=? AND gateway=?',[String(x.paymentId),x.gateway]);if(h.payment_id!==String(x.paymentId)||h.gateway!==x.gateway||!pay||pay.revenda_id!==x.customerId||(pay.cliente_jid||pay.revenda_jid)!==x.jid||!['completed','delivery_pending','manual_pending','delivered'].includes(pay.status))throw Error('Pix não confirmado para esta compra.');await validatePurchase(get,pay,x.totalCents/100);}
  else if(h.payment_id||h.state!=='held')throw Error('Reserva expirada ou vinculada a um Pix.');
  // Paid checkouts have priority. Late Pix keeps its order, never another charge.
  const manual=p.delivery_mode==='HYBRID'&&(!x.ddd||String(p.manual_ddds||'').split(/[ ,;]+/).includes(x.ddd));
  let first=null,immediateCents=0;const stock=[];
  for(let i=0;i<x.quantity;i++){
   let item=await get("SELECT * FROM esim_estoque WHERE reserva_token=? AND status='RESERVADO' AND pedido_id IS NULL ORDER BY id LIMIT 1",[x.key]);
   if(!item)item=await get("SELECT * FROM esim_estoque WHERE plano_id=? AND status='DISPONIVEL' AND (?='' OR COALESCE(ddd,'')=?) ORDER BY id LIMIT 1",[x.planId,x.ddd,x.ddd]);
   if(!item&&!manual&&!x.paymentId)throw Error('Estoque alterado. Nenhuma cobrança foi realizada.');
   const charged=x.paymentId||!x.postpaid||!!item;
   const r=await run(`INSERT INTO pedidos(tipo,revenda_id,revenda_nome,revenda_jid,revenda_numero,servico_nome,entrada_valor,tipo_entrada,entrada_label,valor,status,cobrado,esim_offer_json) VALUES('REVENDA',?,?,?,?,?,?,'OUTRO',?,?,'PENDENTE',?,?)`,[rev.id,rev.nome,x.jid,rev.whatsapp||'','eSIM '+p.nome_plano,p.nome_plano,item?'eSIM Lote':'eSIM Manual',h.unit_cents/100,charged?1:0,JSON.stringify(snapshot(p))]);
   const id=r.lastID;if(first===null)first=id;
   if(item){const r=await run("UPDATE esim_estoque SET status='VENDIDO',pedido_id=?,revenda_id=?,revenda_nome=?,vendido_em=CURRENT_TIMESTAMP,reserva_token=NULL,reservado_por=NULL,reservado_em=NULL WHERE id=? AND (status='DISPONIVEL' OR (status='RESERVADO' AND reserva_token=?)) AND pedido_id IS NULL",[id,rev.id,rev.nome,item.id,x.key]);if(!r.changes)throw Error('Estoque concorrente.');stock.push(item.id);immediateCents+=h.unit_cents;}
   else await run('INSERT INTO esim_manual_fulfillment(order_id,checkout_key,plan_id,ddd,quantity,wait_minutes,billing_mode,payment_id,gateway,bulk_key) VALUES(?,?,?,?,1,?,?,?,?,?)',[id,x.key+':'+(i+1),p.id,x.ddd,Math.max(1,Number(p.manual_minutes)||15),x.paymentId?'pix':x.postpaid?'postpaid':'saldo',x.paymentId||null,x.gateway||null,x.key]);
   await run('INSERT INTO esim38_units(order_id,checkout_key,unit_index,stock_id,state) VALUES(?,?,?,?,?)',[id,x.key,i+1,item?.id||null,item?'ready':'waiting']);
  }
  if(!x.paymentId){const debit=x.postpaid?immediateCents:x.totalCents;const result=await run('UPDATE revendas SET saldo=ROUND(saldo-?,2),atualizado_em=CURRENT_TIMESTAMP WHERE id=? AND (?=1 OR saldo>=?)',[debit/100,rev.id,x.postpaid?1:0,x.totalCents/100]);if(!result.changes)throw Error('Saldo insuficiente. Nenhuma unidade foi cobrada.');}
  await run("UPDATE esim38_checkouts SET first_order_id=?,state='allocated' WHERE checkout_key=?",[first,x.key]);
  if(x.quantity>1&&String(x.jid).startsWith('wa:'))await run("INSERT INTO esim43_delivery_menus(checkout_key) VALUES(?)",[x.key]);
  return {firstOrderId:first,reused:false};
 });}
 async function assignWaiting(){await init();const pending=await d.all("SELECT m.order_id FROM esim_manual_fulfillment m JOIN pedidos p ON p.id=m.order_id WHERE m.state='waiting' AND m.qr_path IS NULL AND p.status='PENDENTE' ORDER BY m.order_id LIMIT 100");let assigned=0;
  for(const row of pending)await tx(d.filename,async({get,run})=>{
   const o=await get('SELECT * FROM pedidos WHERE id=?',[row.order_id]),m=await get('SELECT * FROM esim_manual_fulfillment WHERE order_id=?',[row.order_id]);if(!o||o.status!=='PENDENTE'||m?.qr_path||m?.state!=='waiting')return;
   const item=await get("SELECT * FROM esim_estoque WHERE plano_id=? AND (?='' OR COALESCE(ddd,'')=?) AND status='DISPONIVEL' ORDER BY id LIMIT 1",[m.plan_id,m.ddd,m.ddd]);if(!item)return;
   const take=await run("UPDATE esim_estoque SET status='VENDIDO',pedido_id=?,revenda_id=?,revenda_nome=?,vendido_em=CURRENT_TIMESTAMP WHERE id=? AND status='DISPONIVEL'",[o.id,o.revenda_id,o.revenda_nome,item.id]);if(!take.changes)return;
   if(!o.cobrado){await run('UPDATE revendas SET saldo=ROUND(saldo-?,2),atualizado_em=CURRENT_TIMESTAMP WHERE id=?',[o.valor,o.revenda_id]);await run('UPDATE pedidos SET cobrado=1 WHERE id=? AND cobrado=0',[o.id]);}
   await run("UPDATE esim38_units SET stock_id=?,state='ready',updated_at=CURRENT_TIMESTAMP WHERE order_id=? AND state='waiting'",[item.id,o.id]);
   await run("UPDATE esim_manual_fulfillment SET qr_path=?,qr_hash=?,state='pending' WHERE order_id=? AND state='waiting'",[item.arquivo_qr,item.lpa_hash,o.id]);
   // Legacy manual orders are assigned before new sales as well. Receipt guards delivery retries.
   const u=await get('SELECT order_id FROM esim38_units WHERE order_id=?',[o.id]);if(!u)await run('INSERT OR IGNORE INTO esim38_legacy_ready(order_id) VALUES(?)',[o.id]);assigned++;
  });return assigned;
 }
 async function units(key){await init();return d.all('SELECT u.*,p.*,u.state AS unit_state,u.order_id AS unit_order_id,h.quantity,h.first_order_id,h.plan_id FROM esim38_units u JOIN pedidos p ON p.id=u.order_id JOIN esim38_checkouts h ON h.checkout_key=u.checkout_key WHERE u.checkout_key=? ORDER BY u.unit_index',[key]);}
 async function list(customerId,offset=0){await init();return d.all(`SELECT h.*,COUNT(u.order_id) units,SUM(CASE WHEN p.status='CANCELADO' THEN 1 ELSE 0 END) canceled,SUM(CASE WHEN r.state='sent' AND p.status!='CANCELADO' THEN 1 ELSE 0 END) sent FROM esim38_checkouts h JOIN esim38_units u ON u.checkout_key=h.checkout_key JOIN pedidos p ON p.id=u.order_id LEFT JOIN esim_delivery_receipts r ON r.order_id=p.id WHERE h.customer_id=? AND h.first_order_id IS NOT NULL GROUP BY h.checkout_key ORDER BY h.first_order_id DESC LIMIT 10 OFFSET ?`,[Number(customerId),Number(offset)||0]);}
 return {init,reserve,bind,release,expire,allocate,assignWaiting,units,list};
}
module.exports={createEsimBulk,safeQty};
