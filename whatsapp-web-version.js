'use strict';
const fs=require('fs'),path=require('path');
const OBSERVED_VERSION=[2,3000,1056616254]; // Public WhatsApp sw.js checked for this release.
const KNOWN_REJECTED=['2.3000.1035194821','2.3000.1043857760'];
function normalize(v){return Array.isArray(v)&&v.length===3&&v.every(n=>Number.isSafeInteger(Number(n))&&Number(n)>=0)&&Number(v[0])===2&&Number(v[1])===3000&&Number(v[2])>0?v.map(Number):null;}
function revision(text){const m=String(text||'').match(/client_revision[^0-9]{0,20}(\d+)/);return m?normalize([2,3000,Number(m[1])]):null;}
function createWhatsAppVersionResolver(d){
 const file=path.join(d.dataDir,'wa-web-version-cache.json'),now=d.now||Date.now,log=d.log||(()=>{}),blocked=new Set(KNOWN_REJECTED);let pending=null;
 function read(){try{const c=JSON.parse(fs.readFileSync(file,'utf8'));for(const v of c.rejectedVersions||[])if(normalize(String(v).split('.')))blocked.add(String(v));return c;}catch(_){return {};}}
 function acceptable(v){v=normalize(v);return !!v&&!blocked.has(v.join('.'));}
 function save(c){try{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify({...c,rejectedVersions:[...blocked]},null,2));}catch(_){log('CACHE_WRITE_FAILED');}}
 function reject(v){read();v=normalize(v);if(!v)return;blocked.add(v.join('.'));const c=read();if(normalize(c.version)?.join('.')===v.join('.')){delete c.version;delete c.savedAt;}save(c);log('VERSION_REJECTED',{version:v.join('.')});}
 async function resolve(baileys,label='WhatsApp'){
  if(pending)return pending;
  pending=(async()=>{const cache=read();if(acceptable(cache.version)&&Number.isFinite(Number(cache.savedAt))&&now()>=Number(cache.savedAt)&&now()-Number(cache.savedAt)<6*60*60*1000){log('VERSION_CACHE',{label,version:cache.version.join('.')});return normalize(cache.version);}
   let found=null,source='';
   try{found=revision(await d.fetchText('https://web.whatsapp.com/sw.js'));if(acceptable(found))source='WhatsApp sw.js';else found=null;}catch(_){log('VERSION_SOURCE_FAILED',{label,source:'WhatsApp sw.js'});}
   if(!found&&typeof baileys?.fetchLatestWaWebVersion==='function'){try{const r=await d.withTimeout(baileys.fetchLatestWaWebVersion({signal:AbortSignal.timeout(12000)}),12500,'versão WhatsApp Web');if(r?.isLatest===true&&!r.error&&acceptable(r.version)){found=normalize(r.version);source='Baileys live helper';}}catch(_){log('VERSION_SOURCE_FAILED',{label,source:'Baileys live helper'});}}
   if(!found&&acceptable(cache.version)){found=normalize(cache.version);source='cache antigo não rejeitado';}
   if(!found&&acceptable(OBSERVED_VERSION)){found=[...OBSERVED_VERSION];source='WhatsApp observado nesta versão';}
   if(!found)throw Object.assign(Error('WhatsApp recusou as versões disponíveis (405). Não repetiremos a versão rejeitada. Tente novamente quando a versão online estiver disponível. As credenciais foram preservadas.'),{code:'WA_VERSION_UNAVAILABLE'});
   // Check again after asynchronous reads: another session may have rejected it.
   read();if(!acceptable(found))throw Object.assign(Error('Versão WhatsApp rejeitada por outra sessão. Tente conectar novamente.'),{code:'WA_VERSION_UNAVAILABLE'});
   save({version:found,source,savedAt:now()});log('VERSION_SELECTED',{label,version:found.join('.'),source});return found;
  })();try{return await pending;}finally{pending=null;}
 }
 return {resolve,reject};
}
module.exports={createWhatsAppVersionResolver,normalize,revision,OBSERVED_VERSION};
