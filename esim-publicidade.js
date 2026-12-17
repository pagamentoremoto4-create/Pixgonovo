'use strict';
const fs=require('node:fs');
const {bannerPath}=require('./esim-banner');
const {purchasePhrase}=require('./purchase-short-links');

function resumo(rows){
 const disponiveis=rows.filter(r=>!r.manual && Number(r.qtd)>0);
 const total=disponiveis.reduce((n,r)=>n+Number(r.qtd),0);
 const linhas=disponiveis.map(r=>(/^\d{2}$/.test(r.ddd)?'DDD '+r.ddd:'DDD aleatório')+' · '+Number(r.qtd));
 return '📦 '+total+(total===1?' unidade disponível':' unidades disponíveis')+
  (linhas.length?'\n'+linhas.slice(0,8).join('  |  ')+(linhas.length>8?'\nMais DDDs no menu':''):'');
}

async function anuncio(plan,rows,base,numero){
 const disponivel=rows.some(r=>!r.manual&&Number(r.qtd)>0);
 const partes=[base,'📱 '+plan.nome_plano,resumo(rows)];
 if(disponivel&&numero){
  const frase=purchasePhrase('esim_'+plan.id);
  const bot=await numero();
  partes.push(bot?'🛒 *Compra rápida*\nhttps://wa.me/'+bot+'?text='+encodeURIComponent(frase):'Envie ao bot: '+frase);
 }
 return partes.filter(Boolean).join('\n\n');
}

function legenda(text,rows){
 const detalhes=resumo(rows).split('\n').slice(1).join('\n');
 return detalhes&&text.length+detalhes.length+2<=1024?text+'\n\n'+detalhes:text;
}
async function reposicao(bot,id,text,options,plan,rows){
 const path=bannerPath(plan);
 const caption=legenda(text,rows);
 if(!path||!fs.existsSync(path)||caption.length>1024)return bot.sendMessage(id,caption,options);
 try{return await bot.sendPhoto(id,fs.createReadStream(path),{...options,caption});}
 catch(e){
  // Only retry as text on a definite rejection of the media, never after a timeout.
  const body=e.response?.body;
  if(body?.error_code===400&&/photo|image|media|caption/i.test(body.description))return bot.sendMessage(id,caption,options);
  throw e;
 }
}
module.exports={anuncio,reposicao,resumo,legenda};
