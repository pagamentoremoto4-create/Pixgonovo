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
  const send=(dest,path)=>{count++;assert.equal(dest,to);assert.ok(path.endsWith('/'+file+'.png'));assert.ok(fs.existsSync(path));return true};
  assert.equal(await show(to,p,[{qtd:1}],send),true);
  for(const options of [[],[{qtd:0,manual:true}],[{qtd:0}]])await show(to,p,options,send);
  await show(to,{...p,id:999},[{qtd:3}],send);
  await show(to,{...p,nome_plano:'outro'},[{qtd:3}],send);
  assert.equal(count,1);
  assert.equal(await show(to,p,[{qtd:2}],()=>{throw Error()}),false);
 }
});
