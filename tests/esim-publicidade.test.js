const test=require('node:test'),assert=require('node:assert/strict');
const {anuncio,reposicao}=require('../esim-publicidade');
const plan={id:23648,nome_plano:'TIM PRE',possui_internet:0};
const rows=[{ddd:'71',qtd:8},{ddd:'11',qtd:4},{ddd:'75',manual:true,qtd:9}];
test('estoque e compra rápida sem contar entregas manuais',async()=>{
 const text=await anuncio(plan,rows,'Oferta',async()=>'55710000');
 assert.match(text,/12 unidades/);assert.match(text,/DDD 71 · 8/);assert.doesNotMatch(text,/DDD 75/);
 assert.match(text,/wa.me\/55710000\?text=Comprar%20E23648/);
 assert.doesNotMatch(await anuncio(plan,[],'Oferta',async()=>'123'),/wa.me/);
});
test('foto, legenda e teclado na mesma mensagem',async()=>{
 const options={reply_markup:{inline_keyboard:[]}};
 await reposicao({sendPhoto(id,file,o){file.destroy();assert.match(file.path,/tim-pre.png/);assert.equal(o.reply_markup,options.reply_markup);assert.match(o.caption,/DDD 11 · 4/)}},1,'Reposição',options,plan,rows);
});
test('texto para plano sem arte ou legenda extensa',async()=>{
 const bot={sendMessage:()=>42};
 assert.equal(await reposicao(bot,1,'teste',{}, {...plan,id:1},rows),42);
 assert.equal(await reposicao(bot,1,'x'.repeat(1050),{},plan,rows),42);
});
test('timeout não gera mensagem duplicada',async()=>{
 await assert.rejects(reposicao({sendPhoto(id,f){f.destroy();throw Error('timeout')}},1,'teste',{},plan,rows),/timeout/);
});
