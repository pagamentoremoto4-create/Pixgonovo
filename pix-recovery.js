'use strict';

// Only resume automatic fulfillment when a checkout has a stable allocation key.
// Other interrupted financial operations require reconciliation before replay.
function createRecovery(d) {
  let running = false, timer;
  const checks = new Map();
  const target = p => p.cliente_jid || p.revenda_jid;
  const resume = p => d.verify(p.payment_id,p.revenda_id,target(p),p.valor,
    p.tipo_pagamento || 'SALDO',p.contexto_json,p.gateway || 'pixgo');
  async function init() {
    await d.run('CREATE INDEX IF NOT EXISTS pix_status_created ON pix_pedidos(status,criado_em)');
    await d.run(`CREATE TABLE IF NOT EXISTS pix_dispatch(
      payment_id TEXT PRIMARY KEY, approved_at INTEGER NOT NULL,
      retry_at INTEGER DEFAULT 0, attempts INTEGER DEFAULT 0, alerted INTEGER DEFAULT 0)`);
    // Atomic with the existing pending -> completed compare-and-set.
    await d.run(`CREATE TRIGGER IF NOT EXISTS pix_dispatch_approved AFTER UPDATE OF status ON pix_pedidos
      WHEN NEW.status='completed' AND OLD.status IN ('pending','expired')
      BEGIN INSERT OR IGNORE INTO pix_dispatch(payment_id,approved_at)
      VALUES(NEW.payment_id,CAST(strftime('%s','now') AS INTEGER)); END`);
  }
  const done = id => d.run('DELETE FROM pix_dispatch WHERE payment_id=?',[id]);
  async function processOne(p,now) {
    if (!['completed','delivery_pending','manual_pending'].includes(p.status)) return done(p.payment_id);
    let ctx;
    try { ctx = JSON.parse(p.contexto_json); } catch {}
    const bulk = p.tipo_pagamento==='SERVICO' && ctx?.tipoCompra==='ESIM' && ctx.bulk38 && ctx.esim38Key;
    if(!bulk && p.attempts===0) await d.run('UPDATE pix_dispatch SET attempts=6 WHERE payment_id=?',[p.payment_id]);
    if (bulk && p.status!=='manual_pending' && p.retry_at<=now && p.attempts<6 &&
        !d.busy(p) && await d.online(target(p))) {
      const claim = await d.run(`UPDATE pix_dispatch SET retry_at=?,attempts=attempts+1
        WHERE payment_id=? AND attempts=? AND retry_at<=?`,
        [now+Math.min(600,30*2**p.attempts),p.payment_id,p.attempts,now]);
      if (claim.changes) {
        try {
          await d.deliver(p,ctx);
          const latest=await d.get('SELECT status FROM pix_pedidos WHERE payment_id=?',[p.payment_id]);
          if (latest?.status==='delivered') return done(p.payment_id);
        } catch { console.warn('PIX_RECOVERY_DELIVERY_PENDING'); }
      }
    }
    if (!p.alerted && now-p.approved_at>=120) {
      await d.alert('⚠️ Pix aprovado há mais de 2 minutos sem conclusão registrada. Confira antes de reenviar ou creditar. '+p.gateway+' #'+p.payment_id+' • '+p.tipo_pagamento);
      await d.run('UPDATE pix_dispatch SET alerted=1 WHERE payment_id=?',[p.payment_id]);
    }
  }
  async function tick() {
    if (running) return;
    running=true;
    try {
      const pending=await d.all(`SELECT * FROM pix_pedidos WHERE status='pending'
        AND criado_em>=datetime('now','-24 hours') AND gateway IN ('mercadopago','pixgo','misticpay','depixpay')
        ORDER BY criado_em DESC LIMIT 200`);
      let count=0;
      for(const p of pending) {
        if (!target(p) || d.busy(p) || !await d.online(target(p))) continue;
        await resume(p);
        if (++count>=10) break;
      }
      const now=Math.floor(Date.now()/1000);
      const jobs=await d.all(`SELECT p.*,j.approved_at,j.retry_at,j.attempts,j.alerted FROM pix_dispatch j
        JOIN pix_pedidos p USING(payment_id) WHERE j.approved_at<=?
        AND (j.alerted=0 OR p.status='delivered' OR (j.retry_at<=? AND j.attempts<6 AND p.status IN ('completed','delivery_pending')))
        ORDER BY j.alerted,j.approved_at LIMIT 100`,[now-15,now]);
      for(const p of jobs) {
        try { await processOne(p,now); } catch { console.warn('PIX_RECOVERY_JOB_PENDING'); }
      }
    } finally { running=false; }
  }
  async function check(jid,id) {
    const now=Date.now();
    for(const [key,time] of checks) if(now-time>=10000) checks.delete(key);
    if(checks.has(jid)) return;
    checks.set(jid,now);
    const p=await d.get(`SELECT * FROM pix_pedidos WHERE COALESCE(NULLIF(cliente_jid,''),revenda_jid)=?
      AND criado_em>=datetime('now','-24 hours') AND (?='' OR payment_id=?)
      ORDER BY criado_em DESC,rowid DESC LIMIT 1`,[jid,id||'',id||'']);
    if(!p) return d.send(jid,'Não encontrei essa cobrança nas últimas 24 horas. Fale com o suporte.');
    if(['pending','expired'].includes(p.status)) {
      await d.send(jid,'🔎 Conferindo o Pix com o banco. Não pague novamente.');
      return d.kick(p) || resume(p);
    }
    return d.send(jid,p.status==='delivered'?'✅ Entrega registrada. Confira seus pedidos.':
      ['completed','manual_pending','delivery_pending'].includes(p.status)?
      '✅ Pagamento reconhecido. Confira seus pedidos ou saldo. Não pague novamente.':'Consulte o suporte sobre esta cobrança.');
  }
  async function start() {
    if(timer) return;
    await init();
    const poll=()=>tick().catch(()=>console.error('PIX_RECOVERY_CHECK_FAILED'));
    timer=setInterval(poll,15000);
    timer.unref();
    console.log('PIX_RECOVERY_STARTED interval=15s');
    await poll();
  }
  return {start,tick,init,check,done};
}
module.exports={createRecovery};
