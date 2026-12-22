'use strict';
const title = 'Boas-vindas | Grupo Oficial CentralUnlocker';
const subject = '📢 Grupo Oficial — CentralUnlocker';
function jid(value) {
  return String(value || '').replace(/:\d+@/, '@').match(/^\d+@(?:lid|s\.whatsapp\.net)$/)?.[0];
}
function identities(p) {
  return (typeof p==='string' ? [p] : [p?.id,p?.jid,p?.lid,p?.phoneNumber]).map(jid).filter(Boolean);
}
function create({all,session,event:record,now=Date.now}) {
  const recent = new Map();
  const attached = new WeakSet();
  async function handle(socket,event) {
    if (!['add','remove'].includes(event?.action) || !Array.isArray(event.participants) ||
        !/^\d+(?:-\d+)?@g\.us$/.test(event.id)) return;
    if ((await session())?.socket !== socket) return;
    const rows = await all('SELECT grupos_json,mensagem FROM campanhas_anuncios WHERE nome=? AND destino_grupos_whatsapp=1 AND modo_envio=? AND ativo=0 LIMIT 2',[title,'RASCUNHO']);
    if (rows.length!==1) return;
    const groups = JSON.parse(rows[0].grupos_json);
    if (!Array.isArray(groups) || groups.length!==1 || groups[0]!==event.id) return;
    if (event.action==='remove') {
      if(record)await record('remove',event.participants.length);
      for (const p of event.participants) for (const key of identities(p)) recent.delete(key);
      return;
    }
    const meta = await socket.groupMetadata(event.id);
    if (meta.id!==event.id || meta.subject?.trim().toLowerCase()!==subject.toLowerCase()) return;
    const members = new Map();
    for (const m of meta.participants) for (const key of identities(m)) members.set(key,m);
    const own = new Set(identities(socket.user));
    const time = now(), mentions=[], labels=[];
    for (const [key,expiry] of recent) if (expiry<=time) recent.delete(key);
    for (const p of event.participants) {
      const ids=identities(p);
      const member=ids.map(key=>members.get(key)).find(Boolean);
      if (!member) continue;
      const keys=[...ids,...identities(member)];
      if (keys.some(key=>own.has(key)||recent.has(key))) continue;
      const target=jid(member.id)||ids[0];
      const name=String(p?.notify||member.notify||member.username||p?.username||'').replace(/[^\p{L}\p{M} '-]/gu,'').trim().split(/\s/)[0].slice(0,32);
      mentions.push(target);
      labels.push((name?name+' ':'')+'@'+target.split('@')[0]);
      for (const key of keys) recent.set(key,time+60000);
    }
    if (!mentions.length) return;
    if(record&&!await record('add',mentions.length))return;
    const text='👋 '+labels.join(', ')+'\n'+rows[0].mensagem;
    await socket.sendMessage(event.id,{text,mentions});
  }
  return {handle,attach(socket){
    if (attached.has(socket)) return;
    attached.add(socket);
    socket.ev.on('group-participants.update',event=>handle(socket,event).catch(()=>console.warn('Falha nas boas-vindas do grupo oficial.')));
  }};
}
module.exports={create,title,subject};
