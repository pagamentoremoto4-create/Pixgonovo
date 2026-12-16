'use strict';
const fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const key='menu_principal_foto',base='/admin/menu-whatsapp/foto',limit=8388608;

function createMenuPhoto({dir,getConfig,setConfig,sharp}){
  const standard=path.join(__dirname,'media','menu-principal-centralunlocker.png');
  const managed=file=>path.dirname(file)===dir && /^menu-wa-[a-f0-9-]+\.jpg$/.test(path.basename(file));
  async function current(){
    const saved=String(await getConfig(key,'')).trim();
    const file=saved&&fs.existsSync(saved)?saved:'';
    const classic=file||standard;
    return {saved,classic,visual:fs.existsSync(classic)?classic:null};
  }
  let queue=Promise.resolve();
  function save(buffer,reset=false){
    const task=queue.then(async()=>{
      const old=(await current()).saved;
      let next='';
      if(!reset){
        if(!Buffer.isBuffer(buffer)||!buffer.length||buffer.length>limit||!sharp)throw Error('invalid image');
        const image=sharp(buffer,{limitInputPixels:25000000});
        const meta=await image.metadata();
        if(!['png','jpeg','webp'].includes(meta.format)||meta.pages>1)throw Error('invalid format');
        const data=await image.rotate().resize({width:1920,height:1920,fit:'inside',withoutEnlargement:true})
          .flatten({background:'#fff'}).jpeg({quality:90}).toBuffer();
        await fs.promises.mkdir(dir,{recursive:true});
        next=path.join(dir,'menu-wa-'+randomUUID()+'.jpg');
        await fs.promises.writeFile(next,data,{flag:'wx'});
      }
      try{await setConfig(key,next);}
      catch(error){
        if(next)await fs.promises.unlink(next).catch(()=>{});
        throw error;
      }
      if(old&&managed(old))await fs.promises.unlink(old).catch(()=>{});
    });
    queue=task.catch(()=>{});
    return task;
  }
  function mount(app,multer){
    const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:limit,files:1}}).single('foto');
    app.get(base,(req,res,next)=>current().then(({classic})=>{
      res.set('Cache-Control','no-store');
      if(!fs.existsSync(classic))return res.status(404).end();
      res.sendFile(path.resolve(classic));
    }).catch(next));
    app.post(base,(req,res)=>upload(req,res,async error=>{
      try{
        if(error)throw error;
        await save(req.file?.buffer,req.body?.acao==='restaurar');
        res.redirect('/admin/menu-whatsapp?ok=1#foto-menu');
      }catch{
        res.redirect('/admin/menu-whatsapp?erro='+encodeURIComponent('Foto não salva. Use JPG, PNG ou WebP até 8 MB. A configuração anterior foi mantida.'));
      }
    }));
  }
  async function panel(settings){
    const {classic,visual}=await current();
    const hasPhoto=fs.existsSync(classic);
    const theme=settings.mode!=='off'&&!visual&&settings.listFormat!=='text_only';
    return `<section class="card" id="foto-menu">
      <h2>Foto do menu principal</h2>
      <p>Ao digitar <b>menu</b>, o cliente recebe as opções e a legenda habituais. Se houver um banner exclusivo em <a href="/admin/menu-whatsapp/modelos#banner-inicial">Modelos</a>, ele tem prioridade no menu visual. Para usar esta foto nos dois menus, restaure o banner em Modelos.</p>
      <div id="photoCurrent">
        <b>${visual?'Foto atual':'Menu tradicional'}</b><br>
        ${hasPhoto?'<img src="'+base+'" alt="Foto atual" style="max-width:100%;width:340px">':'Sem imagem disponível. O menu tradicional usa texto.'}
        ${theme?'<p>Menu visual atual</p><img style="max-width:100%;width:340px" alt="Modelo atual" src="/admin/menu-whatsapp/modelos/'+encodeURIComponent(settings.theme)+'/banner">':''}
      </div>
      <div hidden id="photoDraft"><b>Prévia · ainda não salva</b><br><img style="max-width:100%;width:340px" alt="Nova foto"></div>
      <form method="post" enctype="multipart/form-data" action="${base}">
        <label for="photoChoice">Escolher foto · JPG, PNG ou WebP até 8 MB</label>
        <input id="photoChoice" type="file" name="foto" required accept="image/jpeg,image/png,image/webp">
        <button class="btn green">Salvar foto</button>
      </form>
      <form method="post" action="${base}" onsubmit="return confirm('Remover a personalização e voltar ao padrão de cada formato?')">
        <input type="hidden" name="acao" value="restaurar"><button class="btn">Restaurar padrão</button>
      </form>
      <small>O modo somente texto continua sem imagem. Se faltar o banner padrão, o menu tradicional envia apenas o texto.</small>
      <script>(function(){
        const input=document.getElementById('photoChoice'),draft=document.getElementById('photoDraft');
        let url;
        input.addEventListener('change',()=>{
          if(url)URL.revokeObjectURL(url);
          const file=input.files[0];
          input.setCustomValidity(file&&file.size>8388608?'Escolha uma foto de até 8 MB.':'');
          draft.hidden=!file||!input.validity.valid;
          document.getElementById('photoCurrent').hidden=!draft.hidden;
          if(!draft.hidden){
            url=URL.createObjectURL(file);
            draft.querySelector('img').src=url;
          }
          input.reportValidity();
        });
      })()</script>
    </section>`;
  }
  return {current,save,mount,panel};
}
module.exports={createMenuPhoto};
