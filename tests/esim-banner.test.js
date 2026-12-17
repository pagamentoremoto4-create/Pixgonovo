const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs');
const show=require('../esim-banner');
for(const [id,nome_plano,gb,file] of [
 [23648,'TIM PRE',0,'tim-pre'],[101012,'VIVO 70Gb',70,'vivo-70'],
 [151508,'CLARO PRÉ-PAGO • Sem internet',0,'claro-pre'],
 [143700,'TIM PRÉ • eSIM TIM PRÉ +6Gb',6,'tim-6'],[45482,'CHIP OCUPAR ESPACO',0,'ativacao']
]) test(nome_plano,async()=>{
 const p={id,nome_plano,possui_internet:gb?1:0,internet:gb+'Gb'};
 for(const to of ['tg:1','wa:1']){
  let count=0;
  const send=(dest,path,caption)=>{assert.equal(caption,'menu');count++;assert.equal(dest,to);assert.ok(path.endsWith('/'+file+'.png'));assert.ok(fs.existsSync(path));return true};
  assert.equal(await show(to,p,[{qtd:1}],send,'menu'),true);
  for(const options of [[],[{qtd:0,manual:true}],[{qtd:0}]])await show(to,p,options,send,'menu');
  await show(to,{...p,id:999},[{qtd:3}],send,'menu');
  await show(to,{...p,nome_plano:'outro'},[{qtd:3}],send,'menu');
  await show(to,p,[{qtd:1}],send,'');
  assert.equal(count,1);
  assert.equal(await show(to,p,[{qtd:2}],()=>{throw Error()},'menu'),false);
 }
});
const source=fs.readFileSync(require.resolve('../index.js'),'utf8');
const section=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
for(const from of ['tg:10','wa:10'])for(const n of [1,2])test(from+' DDDs '+n+' mensagem única',async()=>{
 const p={id:23648,nome_plano:'TIM PRE',preco_revenda:50,possui_internet:0};
 const messages=[], opts=Array.from({length:n},(_,i)=>({ddd:String(71+i),qtd:2}));
 const ctx={showEsimBanner:show,fs:{createReadStream:file=>file},tgIdFromJid:()=>10,
 tgBot:{sendPhoto:async(id,file,data)=>messages.push({file,...data})},
 enviarImagem:async(id,file,caption)=>{messages.push({file,caption});return true},
 opcoesDddEsim:async()=>opts,getRevendaByJidOrNumber:async()=>({id:1}),salvarSessaoPedido:async()=>{},
 crypto:require('crypto'),esimMenu:{groups:async()=>[]},planosEsimDisponiveis:async()=>[],tgBtn:(text,callback_data)=>({text,callback_data}),brl:x=>'R$ '+x};
 const run=require('node:vm').runInNewContext;
 run(section('function enviarBannerTelegram','async function dddsEsimDisponiveis')+section('async function enviarEscolhaDddEsim','async function planosEsimDisponiveis'),ctx);
 const display=run('({'+section('show:async(jid,text,rows=[],messageId,banner)=>',' pix:(jid,s,c)')+'})',ctx);
 ctx.esim38Flow=require('../esim-bulk-flow').createEsimBulkFlow({get:async()=>p,available:async()=>2,price:async()=>50,save:async()=>{},show:display.show});
 if(from.startsWith('tg'))await ctx.mostrarModalidadesEsimTelegram(10,null,from,p);
 else await ctx.enviarEscolhaDddEsim(from,p,0);
 assert.equal(messages.length,1);
 assert.match(messages[0].caption,/50/);
 assert.match(messages[0].file,/tim-pre.png/);
 if(from.startsWith('tg'))assert.ok(messages[0].reply_markup.inline_keyboard.length);
 else assert.match(messages[0].caption,/1️⃣/);
});
