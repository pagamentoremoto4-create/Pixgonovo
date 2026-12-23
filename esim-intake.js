'use strict';
const crypto=require('crypto'), fs=require('fs/promises'), path=require('path');
const receive=require('multer')({limits:{files:5,fileSize:5*1024*1024,fields:1,fieldSize:20,parts:7}}).array('qr',5);
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
module.exports=function mount(app,d){
 const route='/qr/:key';
 let active=0, attempts=[];
 app.all(route,(req,res,next)=>{
   res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"});
   if(crypto.createHash('sha256').update(req.params.key).digest('hex')!=='7cbcc101c89da5a829b7ce5fdb2993260638d79d21619c6dc82baaf8230e8a18')return res.sendStatus(404);
   next();
 });
 app.get(route,async(req,res)=>{
   try{
    const plans=await d.all('SELECT id,nome_plano FROM esim_planos WHERE ativo=1 ORDER BY nome_plano');
    const status={ok:'Envio concluído. Estoque atualizado.',invalid:'Lote recusado. Confira o plano, o formato e se os QR Codes são válidos e inéditos.',busy:'Aguarde um minuto e tente novamente.'};
    res.send(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Enviar eSIMs</title>
    <style>*{box-sizing:border-box}body{background:#eef4f7;color:#163249;font:16px/1.5 system-ui;margin:6vh auto;padding:16px;max-width:510px}main{background:white;padding:7%;border-radius:20px}small{color:#007564;font-weight:bold;letter-spacing:2px}h1{margin:.25em 0}label{display:block;margin-top:22px;font-weight:600}select,input,button{display:block;width:100%;border:1px solid #bdced7;border-radius:10px;padding:13px;font:inherit;margin-top:8px}button{margin-top:25px;background:#006e60;color:white;font-weight:bold}p{font-size:14px}aside{padding:14px;background:#edf5fb}</style>
    <main><small>ESTOQUE · eSIM</small><h1>Enviar QR Codes</h1>
    ${Object.hasOwn(status,req.query.result)?'<aside>'+status[req.query.result]+'</aside>':''}
    <form method="post" action="${req.path}" enctype="multipart/form-data">
    <label>Plano<select required name="plan"><option value="">Escolha o plano</option>${plans.map(p=>'<option value="'+Number(p.id)+'">'+escape(p.nome_plano)+'</option>').join('')}</select></label>
    <label>Imagens dos QR Codes<input type="file" name="qr" accept="image/png,image/jpeg,image/webp" multiple required></label>
    <p>Até 5 imagens por envio, com um QR Code por imagem. PNG, JPG ou WebP de até 5 MB cada. Mantenha o DDD visível, se houver.</p>
    <button>Adicionar ao estoque</button></form></main></html>`);
   }catch{res.sendStatus(503)}
 });
 app.post(route,(req,res)=>{
   const finish=result=>res.redirect(303,req.path+'?result='+result);
   attempts=attempts.filter(t=>Date.now()-t<60000);
   if(active>=2||attempts.length>=20)return finish('busy');
   if(!req.is('multipart/form-data')||Number(req.headers['content-length'])>26*1024*1024)return finish('invalid');
   active++;attempts.push(Date.now());
   receive(req,res,async err=>{
    const paths=[],items=[];
    let saved=false;
    try{
      if(err||!req.files?.length||!/^\d+$/.test(req.body.plan))throw Error();
      const id=Number(req.body.plan);
      if(!await d.get('SELECT id FROM esim_planos WHERE ativo=1 AND id=?',[id]))throw Error();
      for(const f of req.files){
       const image=require('sharp')(f.buffer,{limitInputPixels:12000000});
       const meta=await image.metadata();
       if(!['png','jpeg','webp'].includes(meta.format)||meta.pages>1)throw Error();
       const name=crypto.randomUUID()+'.png', file=path.join(d.dir,name);
       paths.push(file);
       await image.rotate().png().toFile(file);
       const data=await d.decode(file);
       if(/[<>\x00-\x1f]/.test(data.lpaCompleto))throw Error();
       const ddd=await d.reader.read(file);
       items.push({...data,file:'esim/'+name,...(ddd?{ddd}:{})});
      }
      const token=crypto.randomBytes(24).toString('hex');
      await d.menu.draft(token,id,'',items);
      await d.menu.confirm(token);
      saved=true;
      Promise.resolve().then(d.tick).catch(()=>{});
    }catch{
      await Promise.allSettled(paths.map(p=>fs.unlink(p)));
    }finally{active--;finish(saved?'ok':'invalid')}
   });
 });
};
