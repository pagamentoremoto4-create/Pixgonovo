'use strict';
const {chunks}=require('./consultavip-tech');
function create(d){let ready;const active=new Set();
 async function init(){return ready||(ready=(async()=>{await d.run(`CREATE TABLE IF NOT EXISTS consultavip47_deliveries(id INTEGER PRIMARY KEY,body TEXT,state TEXT DEFAULT 'ready',notified INTEGER DEFAULT 0,updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);await d.run("UPDATE consultavip47_deliveries SET state='uncertain' WHERE state='sending'");await d.run("UPDATE consultavip47_deliveries SET state='ready' WHERE state='preparing'");})().catch(e=>{ready=null;throw e;}));}
 async function enqueue(snapshot,raw,url,notFound=false,failed=false){await init();await d.run('INSERT OR IGNORE INTO consultavip47_deliveries(id,body) VALUES(?,?)',[snapshot.id,JSON.stringify({snapshot:{id:snapshot.id,canal:snapshot.canal,telegram_entrega_id:snapshot.telegram_entrega_id,telegram_origem_chat_id:snapshot.telegram_origem_chat_id,cliente_jid:snapshot.cliente_jid,cliente_nome:snapshot.cliente_nome,grupo_whatsapp:snapshot.grupo_whatsapp,comando:snapshot.comando,dado_consulta:snapshot.dado_consulta},raw,url,notFound,failed})]);}
 async function deliver(id,manual=false){await init();if(active.has(id))return false;active.add(id);let file;try{const r=await d.get('SELECT * FROM consultavip47_deliveries WHERE id=?',[id]);if(!r||(!manual&&!['ready'].includes(r.state)))return false;const p=JSON.parse(r.body),s=p.snapshot;if(d.available&&!await d.available(s))return false;const claim=await d.run(`UPDATE consultavip47_deliveries SET state='preparing',updated_at=CURRENT_TIMESTAMP WHERE id=? AND state IN (${manual?"'ready','uncertain','sent'":"'ready'"})`,[id]);if(!claim.changes)return false;await d.card(s,'rendering');let fallback=false;
 if(p.url){try{file=await d.pdf.prepare(p.url);}catch(_){fallback=true;console.log('CV47_PDF_FALLBACK',id);}}
 await d.run("UPDATE consultavip47_deliveries SET state='sending',updated_at=CURRENT_TIMESTAMP WHERE id=?",[id]);
 const phase=p.failed?'failed':'done';await d.card(s,phase);
 if(file)await d.sendPdf(s,file,phase);
 else if(fallback){const url=await d.link(s,p.url);await d.sendText(s,'✅ Consulta concluída\n\n🔗 Resultado completo:\n'+url+'\n\n⏳ Link disponível por 15 minutos.',phase,true);}
 else {const value=p.notFound?d.notFound(s,p.raw):d.clean(p.raw);const parts=chunks(value||'Nenhum resultado encontrado.');for(let i=0;i<parts.length;i++)await d.sendText(s,parts[i],phase,i===parts.length-1);}
 await d.run("UPDATE consultavip47_deliveries SET state='sent',updated_at=CURRENT_TIMESTAMP WHERE id=?",[id]);await d.run("UPDATE consultas_assinatura SET status=?,atualizado_em=CURRENT_TIMESTAMP,finalizado_em=CURRENT_TIMESTAMP WHERE id=?",[p.failed?'ERRO':'FINALIZADA',id]);const notice=await d.run('UPDATE consultavip47_deliveries SET notified=1 WHERE id=? AND notified=0',[id]);if(notice.changes)await d.notice(s).catch(()=>{});return true;
 }catch(_){await d.run("UPDATE consultavip47_deliveries SET state='uncertain',updated_at=CURRENT_TIMESTAMP WHERE id=?",[id]);const row=await d.get('SELECT body FROM consultavip47_deliveries WHERE id=?',[id]);if(row)await d.card(JSON.parse(row.body).snapshot,'delivery_uncertain');console.log('CV47_DELIVERY_UNCERTAIN',id);return false;}finally{if(file)d.pdf.cleanup(file);active.delete(id);}}
 async function tick(){await init();const rows=await d.all("SELECT id FROM consultavip47_deliveries WHERE state='ready' ORDER BY id LIMIT 4");await Promise.allSettled(rows.map(r=>deliver(r.id)));}
 return {init,enqueue,deliver,tick};
}
module.exports={create};
