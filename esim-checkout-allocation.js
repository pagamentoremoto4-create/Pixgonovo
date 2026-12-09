'use strict';
const {tx}=require('./esim-fulfillment');
function createEsimAllocation(d){
 let schema;
 async function init(){if(!schema)schema=(async()=>{try{await d.get('SELECT esim_offer_json FROM pedidos LIMIT 1');}catch(e){if(!String(e.message).includes('no such column'))throw e;await d.run('ALTER TABLE pedidos ADD COLUMN esim_offer_json TEXT');}return d.run(`CREATE TABLE IF NOT EXISTS esim_purchase_batches(checkout_key TEXT PRIMARY KEY,customer_id INTEGER NOT NULL,jid TEXT NOT NULL,total REAL NOT NULL,orders_json TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP)`);})();return schema;}
 async function allocate({key,customerId,jid,total,quantity,plan,planId,offer,ddd,items,paymentId,gateway,postpaid=false}){
  await init();total=Number(total);quantity=Number(quantity);if(!key||!Number.isSafeInteger(quantity)||quantity<1||quantity>100||!Number.isFinite(total)||total<=0||items.length!==quantity)throw Error('Compra eSIM inválida.');
  return tx(d.filename,async({get,run})=>{
   const prior=await get('SELECT * FROM esim_purchase_batches WHERE checkout_key=?',[key]);
   if(prior){if(prior.customer_id!==Number(customerId)||prior.jid!==jid||Math.abs(prior.total-total)>.001)throw Error('Compra já vinculada a outro contexto.');return JSON.parse(prior.orders_json);}
   const rev=await get('SELECT * FROM revendas WHERE id=?',[Number(customerId)]);if(!rev)throw Error('Cliente indisponível.');
   if(paymentId){const p=await get('SELECT * FROM pix_pedidos WHERE payment_id=? AND gateway=?',[String(paymentId),gateway]);if(!p||p.revenda_id!==Number(customerId)||(p.cliente_jid||p.revenda_jid)!==jid||!['completed','delivery_pending'].includes(p.status))throw Error('Pix não confirmado para esta compra.');await require('./esim-pix-debt').validatePurchase(get,p,total);}
   else {const debit=await run('UPDATE revendas SET saldo=saldo-?,atualizado_em=CURRENT_TIMESTAMP WHERE id=? AND (?=1 OR saldo>=?)',[total,Number(customerId),postpaid?1:0,total]);if(!debit.changes)throw Error('Saldo insuficiente.');}
   const orders=[];
   for(const item of items){
    const available=await get("SELECT * FROM esim_estoque WHERE id=? AND status='DISPONIVEL'",[item.id]);if(!available||(planId?Number(available.plano_id)!==Number(planId):String(available.nome_plano).trim().toUpperCase()!==String(plan).trim().toUpperCase())||String(available.ddd||'')!==String(ddd||''))throw Error('Estoque alterado. Nenhuma nova cobrança foi realizada.');
    const inserted=await run(`INSERT INTO pedidos(tipo,revenda_id,revenda_nome,revenda_jid,revenda_numero,servico_nome,entrada_valor,tipo_entrada,entrada_label,valor,status,cobrado,esim_offer_json) VALUES('REVENDA',?,?,?,?,?,?,'OUTRO',?,?,'PENDENTE',1,?)`,[rev.id,rev.nome,jid,rev.whatsapp||'',`eSIM ${plan}`,plan,paymentId?'eSIM PIX':'eSIM',Number((total/quantity).toFixed(2)),offer?JSON.stringify(offer):null]);
    const claim=await run("UPDATE esim_estoque SET status='VENDIDO',revenda_id=?,revenda_nome=?,pedido_id=?,dispositivo_entrega='QR_MANUAL',vendido_em=CURRENT_TIMESTAMP WHERE id=? AND status='DISPONIVEL'",[rev.id,rev.nome,inserted.lastID,item.id]);if(!claim.changes)throw Error('Unidade indisponível.');orders.push({orderId:inserted.lastID,stockId:item.id});
   }
   await run('INSERT INTO esim_purchase_batches(checkout_key,customer_id,jid,total,orders_json) VALUES(?,?,?,?,?)',[key,Number(customerId),jid,total,JSON.stringify(orders)]);return orders;
  });
 }
 return {init,allocate};
}
module.exports={createEsimAllocation};
