'use strict';
const fs=require('fs'),path=require('path');
const blockedFile=s=>path.join(s.sessionDir,'.authentication-rejected.json');
function authRejected(s){if(!s?.sessionDir)return true;return !!s.authRejected||fs.existsSync(blockedFile(s));}
function rejectAuth(s,code){s.authRejected=true;if(s.timer)clearTimeout(s.timer);s.timer=null;s.status='SESSAO_EXPIRADA';s.erro='Autenticação recusada ('+code+'). Gere novo QR Code pelo painel; reconexão automática suspensa.';fs.mkdirSync(s.sessionDir,{recursive:true});fs.writeFileSync(blockedFile(s),JSON.stringify({code:Number(code),at:new Date().toISOString()}));}
function clearAuthBlock(s){s.authRejected=false;try{fs.unlinkSync(blockedFile(s));}catch(e){if(e.code!=='ENOENT')throw e;}}
function depixDue(p,now=Date.now()){const date=v=>{const s=String(v||'').replace(' ','T');return Date.parse(/Z$|[+-]\d\d:\d\d$/.test(s)?s:s+'Z')};const created=date(p.criado_em);if(!Number.isFinite(created))return true;const age=now-created;const checked=date(p.conciliado_em);const interval=p.status==='expired'?(age<86400000?15*60000:age<7*86400000?6*3600000:7*86400000):60000;return !Number.isFinite(checked)||now-checked>=interval;}
module.exports={authRejected,rejectAuth,clearAuthBlock,depixDue};
