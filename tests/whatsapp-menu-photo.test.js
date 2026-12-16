'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),sharp=require('sharp');
const {createMenuPhoto}=require('../whatsapp-menu-photo');
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wa-menu-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const map=new Map();
  const options={dir,sharp,getConfig:async k=>map.get(k),setConfig:async(k,v)=>map.set(k,v)};
  const input=fs.readFileSync(path.join(__dirname,'../media/menu-principal-centralunlocker.png'));
  return {dir,map,input,options,photo:createMenuPhoto(options)};
}
test('legacy photo survives until save, restart and reset to original cover',async t=>{
  const {dir,map,input,options,photo}=fixture(t);
  const legacy=path.join(dir,'entrada.png');
  fs.writeFileSync(legacy,input);
  map.set('menu_principal_foto',legacy);
  assert.equal((await photo.current()).classic,legacy);
  assert.equal((await photo.current()).visual,legacy);
  assert.match(await photo.panel({mode:'all',theme:'premium'}),/Foto atual/);
  await photo.save(input);
  const saved=await createMenuPhoto(options).current();
  assert.equal(saved.visual,saved.classic);
  assert.equal((await sharp(saved.visual).metadata()).format,'jpeg');
  await photo.save(null,true);
  assert.equal(require('node:crypto').createHash('sha256').update(fs.readFileSync((await photo.current()).visual)).digest('hex'),'c9d26aa6379486779cef01ed9f63c32ffa9ad5008681959d8be27313d03c218f');
  assert.equal(fs.existsSync(saved.visual),false);
  assert.ok(fs.existsSync(legacy));
});
test('invalid, large or unsaved files never replace the previous photo',async t=>{
  const {dir,input,options,photo}=fixture(t);
  await photo.save(input);
  const before=await photo.current();
  await assert.rejects(photo.save(Buffer.from('not an image')));
  await assert.rejects(photo.save(Buffer.alloc(8388609)));
  await assert.rejects(createMenuPhoto({...options,setConfig:async()=>{throw Error('offline')}}).save(input));
  assert.deepEqual(await photo.current(),before);
  assert.equal(fs.readdirSync(dir).length,1);
});
test('classic menu preserves caption and text fallback',async()=>{
  const src=fs.readFileSync(require.resolve('../index.js'),'utf8');
  const fn=src.slice(src.indexOf('async function enviarMenuWhatsApp('),src.indexOf('async function numeroPodeAdministrar'));
  const sent=[],caption='Olá! 1. eSIM 2. Suporte';
  const send=require('node:vm').runInNewContext(fn+'\nenviarMenuWhatsApp',{
    get:async()=>null,menuWhatsAppTexto:async()=>caption,whatsappMenu:{enabled:async()=>false},
    menuPhoto:{current:async()=>({classic:'local.jpg'})},fs:{existsSync:()=>true},
    enviarImagem:async(...args)=>{sent.push(args);return false},enviarTexto:async(...args)=>sent.push(args)
  });
  await send('wa:demo',{id:1});
  assert.deepEqual(sent,[['wa:demo','local.jpg',caption],['wa:demo',caption]]);
});

test('visual menu uses the selected file and keeps enabled choices and caption',async t=>{
  const {input,photo,dir}=fixture(t);
  await photo.save(input);
  const {visual}=await photo.current();
  const {createWhatsAppMenu,KEY}=require('../whatsapp-menu-premium');
  const uploads=[],messages=[];
  const config={mode:'all',theme:'premium',listFormat:'with_image'};
  const api=createWhatsAppMenu({
    getConfig:async(k,v)=>k===KEY?JSON.stringify(config):v,
    get:async()=>null,run:async()=>({changes:1}),all:async()=>[],assets:dir,
    defaultNames:{},brl:n=>'R$ '+n,resolve:async()=> '12345@lid',
    connection:async()=>({id:1,socket:{user:{id:'demo'},relayMessage:async(to,msg)=>messages.push(msg)}}),
    sdk:async()=>({proto:{Message:{fromObject:o=>o}},generateWAMessageFromContent:(to,message)=>({key:{id:'demo'},message}),
      prepareWAMessageMedia:async o=>{uploads.push(o.image);return {imageMessage:{}}}})
  });
  const send=()=>api.main('123',{nome:'Demo'},[{id:'esim',ativo:1,nome:'Escolha'},{id:'conta',ativo:0,nome:'Oculto'}],{etapa:'hub_menu'},visual);
  await send();
  assert.ok(uploads[0]?.equals(fs.readFileSync(visual)));
  assert.match(JSON.stringify(messages),/Escolha/);
  assert.match(JSON.stringify(messages),/Demo/);
  assert.doesNotMatch(JSON.stringify(messages),/Oculto/);
  config.listFormat='text_only';
  await send();
  assert.equal(uploads.length,1);
  assert.equal(messages.length,2);
});
