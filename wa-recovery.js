'use strict';
const crypto=require('node:crypto');
// Baileys rc13 lacks CB:status. Confirm transport only, never send a read receipt.
function attachStatusAck(sock){
  const ws=sock.ws;
  if(!ws?.listenerCount || ws.listenerCount('CB:status'))return;
  if(typeof sock.sendMessageAck!=='function'){
    console.warn('WA_STATUS_ACK_UNAVAILABLE');
    return;
  }
  let confirmed=false;
  const receive=async node=>{
    if(node?.tag!=='status'||!node.attrs?.id||!node.attrs.from||ws.isOpen===false)return;
    try{
      await sock.sendMessageAck(node);
      if(!confirmed){
        confirmed=true;
        console.log('WA_STATUS_ACK_FIRST_OK');
      }
    }catch{
      console.warn('WA_STATUS_ACK_FAILED');
    }
  };
  const cleanup=({connection})=>{
    if(connection!=='close')return;
    ws.off('CB:status',receive);
    sock.ev.off('connection.update',cleanup);
  };
  ws.on('CB:status',receive);
  sock.ev.on('connection.update',cleanup);
}
const ttl=600000;
const menus=new WeakMap();
const sensitive=/SessionEntry|Closing (?:stale open )?session|Removing old closed session|privKey|rootKey|chainKey|ephemeralKeyPair|privateKey|noiseKey|signedIdentityKey/i;
function protectLogs(target){
  for(const name of ['log','warn','info','error','debug']){
    const write=target[name]?.bind(target);
    if(write)target[name]=(...args)=>{
      if(args.some(x=>typeof x==='string'?sensitive.test(x):x&&typeof x==='object'&&
        (x.constructor?.name==='SessionEntry'||Object.keys(x).some(k=>sensitive.test(k)))))return;
      write(...args);
    };
  }
}
function recovery({state,baileys,run,get,now=Date.now}){
  // The database alone cannot decrypt cached messages. Each linked device
  // has a separate Noise key, retained across socket restarts.
  const secret=state.creds.noiseKey?.private;
  const key=secret&&Buffer.from(crypto.hkdfSync('sha256',secret,'PixGo','wa-retry-v1',32));
  const codec=baileys.proto?.Message;
  const address=k=>key&&k?.id&&k.fromMe!==false&&/^\d+(?::\d+)?@(lid|s\.whatsapp\.net)$/.test(k.remoteJid)
    ?crypto.createHmac('sha256',key).update(k.remoteJid.replace(/:\d+@/,'@')+'|'+k.id).digest('hex'):null;
  let schema;
  const ready=()=>schema??=run('CREATE TABLE IF NOT EXISTS wa_retry_cache (ref TEXT PRIMARY KEY, expires INTEGER NOT NULL, data BLOB NOT NULL)').catch(e=>{schema=null;throw e;});
  async function clean(){
    await ready();
    await run('DELETE FROM wa_retry_cache WHERE expires<=? OR ref IN (SELECT ref FROM wa_retry_cache ORDER BY expires DESC LIMIT -1 OFFSET 500)',[now()]);
  }
  async function save(sent){
    const ref=address(sent?.key);
    if(!ref||!sent.message||!sent.key.fromMe||!codec)return;
    const data=codec.encode(sent.message).finish();
    if(data.length>131072)return;
    const iv=crypto.randomBytes(12),expires=now()+ttl;
    const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(ref+expires));
    const body=Buffer.concat([iv,cipher.update(data),cipher.final(),cipher.getAuthTag()]);
    await ready();
    await run('INSERT OR REPLACE INTO wa_retry_cache VALUES(?,?,?)',[ref,expires,body]);
  }
  async function getMessage(k){
    const ref=address(k);
    if(!ref||!codec)return;
    try{
      await ready();
      const row=await get('SELECT * FROM wa_retry_cache WHERE ref=? AND expires>?',[ref,now()]);
      if(!row)return;
      const b=row.data,d=crypto.createDecipheriv('aes-256-gcm',key,b.subarray(0,12));
      d.setAAD(Buffer.from(ref+row.expires));
      d.setAuthTag(b.subarray(-16));
      return codec.decode(Buffer.concat([d.update(b.subarray(12,-16)),d.final()]));
    }catch{console.warn('WA_RETRY_READ_FAILED');}
  }
  function attach(sock){
    attachStatusAck(sock);
    const send=sock.sendMessage.bind(sock);
    sock.sendMessage=async(...args)=>{
      const result=await send(...args);
      // A cache failure must never turn a successful send into a second sale or send.
      try{await save(result);}catch{console.warn('WA_RETRY_SAVE_FAILED');}
      return result;
    };
    const sweep=()=>clean().catch(()=>console.warn('WA_RETRY_CLEAN_FAILED'));
    sweep();
    const interval=setInterval(sweep,60000);
    interval.unref?.();
    const close=watchMenus(sock);
    sock.ev.on('connection.update',u=>{if(u.connection==='close'){clearInterval(interval);close();}});
  }
  return {config:{getMessage,enableRecentMessageCache:true,maxMsgRetryCount:5},attach,save,clean};
}
function watchMenus(sock,delay=20000){
  const pending=new Map(),delivered=new Set();
  const cancel=jid=>{clearTimeout(pending.get(jid)?.timer);pending.delete(jid);};
  sock.ev.on('messages.update',updates=>{
    for(const {key,update} of updates||[]){
      if(!key?.fromMe||!key.id||!(Number(update?.status)>=3))continue;
      delivered.add(key.id);
      if(delivered.size>512)delivered.delete(delivered.values().next().value);
      for(const [jid,item] of pending)if(item.id===key.id)cancel(jid);
    }
  });
  sock.ev.on('messages.upsert',({messages,type})=>{
    if(type==='notify')for(const m of messages||[])if(m.key&&!m.key.fromMe)cancel(m.key.remoteJid);
  });
  menus.set(sock,(jid,id,text)=>{
    cancel(jid);
    if(!id||!text||delivered.has(id))return;
    const timer=setTimeout(async()=>{
      pending.delete(jid);
      try{await sock.sendMessage(jid,{text});}catch{console.warn('WA_MENU_TEXT_FAILED');}
    },delay);
    timer.unref?.();
    pending.set(jid,{id,timer});
  });
  return ()=>{menus.delete(sock);for(const jid of pending.keys())cancel(jid);};
}
function menuFallback(sock,jid,id,text){menus.get(sock)?.(jid,id,text);}
module.exports={attachStatusAck,protectLogs,sensitive,recovery,watchMenus,menuFallback};
