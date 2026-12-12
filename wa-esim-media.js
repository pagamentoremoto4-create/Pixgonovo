'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const {media,content}=require('./wa-esim-stock');
const MAX=8*1024*1024;
function createWaEsimMedia(d){
 async function download(socket,msg){const m=media(msg.message);if(!m)throw Error('IMAGE_REQUIRED');const n=m.node,mime=String(n.mimetype||''),name=String(n.fileName||'');if(m.type==='document'&&!/^image\/(?:png|jpe?g|webp)$/i.test(mime)&&!(/\.(?:png|jpe?g|webp)$/i.test(name)&&(!mime||mime==='application/octet-stream')))throw Error('IMAGE_REQUIRED');const size=Number(n.fileLength?.toNumber?.()??n.fileLength??0);if(size>MAX)throw Error('IMAGE_TOO_LARGE');
  fs.mkdirSync(d.dir,{recursive:true});const base='wa-stock39-'+crypto.randomUUID(),raw=path.join(d.dir,base+'.part'),dest=path.join(d.dir,base+'.png');let out;
  try{const sdk=await d.sdk(),stream=await sdk.downloadMediaMessage({...msg,message:content(msg.message)},'stream',{options:{signal:AbortSignal.timeout(30000)}}, {logger:d.logger(),reuploadRequest:socket.updateMediaMessage?.bind(socket)});let total=0;out=fs.createWriteStream(raw,{flags:'wx',mode:0o600});const {pipeline}=require('stream/promises'),{Transform}=require('stream');await pipeline(stream,new Transform({transform(chunk,encoding,cb){total+=chunk.length;cb(total>MAX?Error('IMAGE_TOO_LARGE'):null,chunk);}}),out,{signal:AbortSignal.timeout(60000)});if(!total)throw Error('EMPTY_IMAGE');
   const sharp=d.sharp;if(!sharp)throw Error('QR_READER_UNAVAILABLE');const meta=await sharp(raw,{limitInputPixels:25000000}).metadata();if(!['png','jpeg','webp'].includes(meta.format)||meta.pages>1)throw Error('IMAGE_REQUIRED');await sharp(raw,{limitInputPixels:25000000}).rotate().png().toFile(dest);if(fs.statSync(dest).size>16*1024*1024)throw Error('IMAGE_TOO_LARGE');return {file:dest,path:dest};
  }catch(e){try{fs.unlinkSync(dest);}catch{}throw e;}finally{try{fs.unlinkSync(raw);}catch{}}
 }
 async function cleanup(file){if(typeof file!=='string')return;const full=path.resolve(file);if(path.dirname(full)!==path.resolve(d.dir)||!/^wa-stock39-[a-f0-9-]{36}\.png$/.test(path.basename(full)))return;if(await d.used(full))return;try{fs.unlinkSync(full);}catch(e){if(e.code!=='ENOENT')throw e;}}
 async function prune(){let files=[];try{files=fs.readdirSync(d.dir);}catch{return;}for(const name of files){if(!/^wa-stock39-[a-f0-9-]{36}\.(?:png|part)$/.test(name))continue;const file=path.join(d.dir,name);let stat;try{stat=fs.statSync(file);}catch{continue;}if(Date.now()-stat.mtimeMs<3*3600000)continue;if(await d.used(file))continue;try{fs.unlinkSync(file);}catch{}}}
 return {download,cleanup,prune};
}
module.exports={createWaEsimMedia,MAX};
