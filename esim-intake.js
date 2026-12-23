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
    const status={
     size:'Cada imagem deve ter no máximo 5 MB.',many:'Selecione no máximo 5 imagens por envio.',
     plan:'Escolha um plano ativo.',empty:'Selecione pelo menos uma imagem.',
     format:'Use uma imagem PNG, JPG ou WebP válida de até 12 megapixels.',
     unreadable:'Não consegui ler o QR Code. Envie uma imagem nítida com o código inteiro e uma margem branca.',
     lpa:'O código lido não contém uma ativação de eSIM válida.',
     duplicate:'Este eSIM já está cadastrado. Remova a imagem repetida e reenvie as demais.',
     repeated:'Este QR Code aparece duas vezes no envio. Remova a cópia.',
     server:'Falha interna ao processar o envio. Tente novamente em instantes.',
     ok:'Envio concluído. Estoque atualizado.',invalid:'Lote recusado. Confira o plano, o formato e se os QR Codes são válidos e inéditos.',busy:'Aguarde um minuto e tente novamente.'};
    const index=/^[1-5]$/.test(req.query.file)?Number(req.query.file):0;
    res.send(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Enviar eSIMs</title>
    <style>*{box-sizing:border-box}body{background:#eef4f7;color:#163249;font:16px/1.5 system-ui;margin:6vh auto;padding:16px;max-width:510px}main{background:white;padding:7%;border-radius:20px}small{color:#007564;font-weight:bold;letter-spacing:2px}h1{margin:.25em 0}label{display:block;margin-top:22px;font-weight:600}select,input,button{display:block;width:100%;border:1px solid #bdced7;border-radius:10px;padding:13px;font:inherit;margin-top:8px}button{margin-top:25px;background:#006e60;color:white;font-weight:bold}p{font-size:14px}aside{padding:14px;background:#edf5fb}</style>
    <main><small>ESTOQUE · eSIM</small><h1>Enviar QR Codes</h1>
    ${Object.hasOwn(status,req.query.result)?'<aside>'+(index?'Imagem '+index+' — ':'')+status[req.query.result]+(['ok','busy'].includes(req.query.result)?'':' Nenhum item deste envio foi adicionado.')+'</aside>':''}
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
   if(!req.is('multipart/form-data')||Number(req.headers['content-length'])>26*1024*1024){console.warn('ESIM_INTAKE rejected size_or_body');return finish('size');}
   active++;attempts.push(Date.now());
   receive(req,res,async err=>{
    const paths=[],items=[];
    let result='server',position=0,stage='upload';
    function reject(reason){result=reason;throw Error()}
    try{
      if(err)reject(({LIMIT_FILE_SIZE:'size',LIMIT_FILE_COUNT:'many',LIMIT_PART_COUNT:'many',LIMIT_UNEXPECTED_FILE:'many'})[err.code]||'invalid');
      if(!req.files?.length)reject('empty');
      stage='plan';
      if(!/^\d+$/.test(req.body.plan))reject('plan');
      const id=Number(req.body.plan);
      if(!await d.get('SELECT id FROM esim_planos WHERE ativo=1 AND id=?',[id]))reject('plan');
      for(const f of req.files){
       position++;stage='image';
       const image=require('sharp')(f.buffer,{limitInputPixels:12000000});
       const meta=await image.metadata();
       if(!['png','jpeg','webp'].includes(meta.format)||meta.pages>1)reject('format');
       const name=crypto.randomUUID()+'.png', file=path.join(d.dir,name);
       paths.push(file);
       await image.rotate().png().toFile(file);
       stage='decode';
       let data;
       try{data=await d.decode(file)}
       catch(e){
         if(!/localizar um QR/.test(e.message))throw e;
         await image.clone().resize({width:1400,height:1400,fit:'inside'}).greyscale().normalise().extend({top:40,bottom:40,left:40,right:40,background:'white'}).png().toFile(file);
         data=await d.decode(file);
         await image.rotate().png().toFile(file);
       }
       if(items.some(i=>i.hash===data.hash))reject('repeated');
       if(/[<>\x00-\x1f]/.test(data.lpaCompleto))reject('lpa');
       const ddd=await d.reader.read(file);
       items.push({...data,file:'esim/'+name,...(ddd?{ddd}:{})});
      }
      position=0;stage='stock';
      const token=crypto.randomBytes(24).toString('hex');
      await d.menu.draft(token,id,'',items);
      await d.menu.confirm(token);
      result='ok';
      Promise.resolve().then(d.tick).catch(()=>{});
    }catch(e){
      if(e.code==='ESIM_DUPLICADO'||/QR já cadastrado/.test(e.message))result='duplicate';
      else if(/localizar um QR/.test(e.message))result='unreadable';
      else if(/LPA de eSIM/.test(e.message))result='lpa';
      else if(stage==='image'&&/unsupported|pixel limit|corrupt|invalid|bad seek|premature/i.test(e.message))result='format';
      console.warn('ESIM_INTAKE rejected',stage,result,position,/^(SQLITE_[A-Z_]+|LIMIT_[A-Z_]+|ENOSPC|EACCES|MODULE_NOT_FOUND)$/.test(e.code)?e.code:'');
      await Promise.allSettled(paths.map(p=>fs.unlink(p)));
    }finally{active--;finish(result+(position?'&file='+position:''))}
   });
 });
};
