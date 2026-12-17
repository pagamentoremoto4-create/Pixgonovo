'use strict';
const path=require('path'),fs=require('fs');
const VALID=new Set('11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38 41 42 43 44 45 46 47 48 49 51 53 54 55 61 62 63 64 65 66 67 68 69 71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 91 92 93 94 95 96 97 98 99'.split(' '));
const valid=x=>x===''||VALID.has(String(x));
function agreed(a,b){const parse=v=>{const m=String(v||'').trim().match(/^(?:DDD[\s:=\-]*)?(?:(\d{2})|\((\d{2})\))$/i);return m?.[1]||m?.[2]||'';},x=parse(a?.text),y=parse(b?.text);return /^\d{2}$/.test(x)&&VALID.has(x)&&x===y&&Math.min(Number(a.confidence)||0,Number(b.confidence)||0)>=70&&Math.max(Number(a.confidence)||0,Number(b.confidence)||0)>=85?x:'';}
function breakdown(items,fallback=''){const counts=new Map();for(const i of items){const d=i.ddd===undefined?String(fallback||''):String(i.ddd||'');counts.set(d,(counts.get(d)||0)+1);}return [...counts].sort((a,b)=>(a[0]||'999').localeCompare(b[0]||'999')).map(([d,n])=>`${d?'📍 DDD '+d:'🎲 DDD aleatório'}: ${n}`).join('\n');}
function createDddReader(d={}){let generation=0,worker,queue=Promise.resolve(),idle;
 async function stop(){generation++;if(idle)clearTimeout(idle);const w=worker;worker=null;if(w)await w.terminate().catch(()=>{});}
 async function engine(){if(!worker){const {createWorker}=require('tesseract.js');const pkg=require('@tesseract.js-data/eng');if(d.cacheDir)fs.mkdirSync(d.cacheDir,{recursive:true});const current=generation,candidate=await createWorker('eng',1,{langPath:path.join(pkg.langPath,'..','4.0.0_best_int'),gzip:true,cachePath:d.cacheDir,errorHandler:()=>{},logger:()=>{}});if(current!==generation){await candidate.terminate();throw Error('OCR_CANCELLED');}worker=candidate;await worker.setParameters({preserve_interword_spaces:'1',user_defined_dpi:'300'});}return worker;}
 async function scan(file,trace){trace.reason='qr_not_found';const sharp=require('sharp'),jsQR=require('jsqr');const {data,info}=await sharp(file,{limitInputPixels:25000000}).rotate().ensureAlpha().raw().toBuffer({resolveWithObject:true});const qr=jsQR(new Uint8ClampedArray(data),info.width,info.height,{inversionAttempts:'attemptBoth'});if(!qr)return '';
  const points=[qr.location.topLeftCorner,qr.location.topRightCorner,qr.location.bottomLeftCorner,qr.location.bottomRightCorner],left=Math.max(0,Math.floor(Math.min(...points.map(x=>x.x)))),right=Math.min(info.width,Math.ceil(Math.max(...points.map(x=>x.x)))),top=Math.max(0,Math.floor(Math.min(...points.map(x=>x.y)))),bottom=Math.min(info.height,Math.ceil(Math.max(...points.map(x=>x.y))));
  const qrHeight=bottom-top,qrWidth=right-left,annotationLeft=Math.max(0,Math.floor(left-qrWidth*.15)),annotationRight=Math.min(info.width,Math.ceil(right+qrWidth*.15));
  const crops=[];if(info.height-bottom>Math.max(15,qrHeight*.08)){const start=Math.min(info.height-1,bottom+2);crops.push({left:annotationLeft,top:start,width:annotationRight-annotationLeft,height:Math.min(info.height-start,Math.ceil(qrHeight*.65)),nearestLine:true});}if(top>Math.max(20,(bottom-top)*.1))crops.push({left:0,top:0,width:info.width,height:Math.max(1,top-2)});
  if(!crops.length){trace.reason='no_annotation_region';return '';}trace.reason='blank_annotation';const found=new Set();for(const crop of crops){const gray=await sharp(data,{raw:{width:info.width,height:info.height,channels:4}}).extract({left:crop.left,top:crop.top,width:crop.width,height:crop.height}).flatten({background:'white'}).resize({width:Math.min(1800,crop.width*3)}).grayscale().normalize().png().toBuffer();let binary=await sharp(gray).threshold(180).png().toBuffer();
   if(crop.nearestLine){
    // Read only the first text line next to the QR, never the installation paragraph.
    const raw=await sharp(binary).removeAlpha().raw().toBuffer({resolveWithObject:true}),runs=[];let start=-1;
    for(let y=0;y<=raw.info.height;y++){let ink=0;if(y<raw.info.height)for(let x=0;x<raw.info.width;x++)if(raw.data[(y*raw.info.width+x)*raw.info.channels]<128)ink++;
     const occupied=ink>=Math.max(2,raw.info.width*.004);if(occupied&&start<0)start=y;if(!occupied&&start>=0){runs.push({top:start,height:y-start});start=-1;}}
    const scale=raw.info.width/crop.width,line=runs.find(r=>r.height>=Math.max(4,qrHeight*scale*.025));if(!line)continue;
    binary=await sharp(binary).extract({left:0,top:line.top,width:raw.info.width,height:line.height}).png().toBuffer();
   }
   const image=await sharp(binary).extend({top:20,bottom:20,left:20,right:20,background:'white'}).png().toBuffer();if((await sharp(image).stats()).channels[0].mean>254)continue;trace.reason='low_confidence';const variants=[image];
   // Only the annotation is normalized; the activation QR is never modified.
   const trimmed=await sharp(image).trim({threshold:10}).png().toBuffer(),meta=await sharp(trimmed).metadata();
   if(meta.width>3&&meta.height>10)for(const factor of [1.6,2,1.2])variants.push(await sharp(trimmed).resize(Math.min(2400,Math.round(meta.width*factor)),meta.height,{fit:'fill'}).extend({top:40,bottom:40,left:40,right:40,background:'white'}).png().toBuffer());
   const w=await engine();for(const variant of variants){const passes=[];for(const mode of ['6','7']){await w.setParameters({tessedit_pageseg_mode:mode});const result=await w.recognize(variant);passes.push(result.data);}const ddd=agreed(...passes);if(ddd)found.add(ddd);}}
  if(found.size)trace.reason=found.size===1?'recognized':'conflicting_readings';return found.size===1?[...found][0]:'';
 }
 function read(file){const job=queue.catch(()=>{}).then(async()=>{if(idle)clearTimeout(idle);let timer;const trace={reason:'reader_error'};try{const result=await Promise.race([scan(file,trace),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('OCR_TIMEOUT')),20000);})]);d.log?.('ESIM_DDD_RESULT '+trace.reason);return result;}catch(e){await stop();d.log?.('ESIM_DDD_RESULT '+(e.message==='OCR_TIMEOUT'?'timeout':e.code==='MODULE_NOT_FOUND'?'reader_unavailable':'reader_error'));return '';}finally{clearTimeout(timer);idle=setTimeout(()=>stop(),45000);idle.unref?.();}});queue=job;return job;}

 return {read,stop};
}
module.exports={VALID,valid,agreed,breakdown,createDddReader};
