'use strict';
const {icon,variant}=require('./esim-menu');
const key='wa_esim_model_v1';
const models={
 padrao:'Padrão por categorias',
 caixas:'Caixas abertas',
 compacto:'Compacto em uma linha',
 destaque:'Disponibilidade em destaque',
 divisorias:'Divisórias por categoria',
 comercial:'Indicador de estoque baixo'
};
async function current(getConfig){
 const value=await getConfig(key,'caixas');
 return Object.hasOwn(models,value)?value:'padrao';
}
// Só abreviar nomes conhecidos para preservar qualificadores de outros planos.
const aliases=new Map([
 ['TIM PRE','TIM PRÉ'],
 ['TIM PRE • ESIM TIM PRE +6GB','TIM PRÉ 6GB'],
 ['CLARO PRE-PAGO • SEM INTERNET','CLARO PRÉ'],
 ['CLARO PRE 20GB','CLARO PRÉ 20GB'],
 ['VIVO 70GB','VIVO 70GB'],
 ['CHIP OCUPAR ESPACO','CHIP ATIVAÇÃO']
]);
function shortName(plan){
 const name=variant(plan).replace(/\s+/g,' ');
 const normalized=name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
 return aliases.get(normalized)||name;
}
function catalog(groups,model,brl,manual=false){
 const parts=['📱 *COMPRAR eSIM*'],choices={};
 let number=0;
 for(const group of groups){
  const plans=group.plans.filter(p=>Number(p.qtd)>0||(manual&&p.delivery_mode==='HYBRID'));
  if(!plans.length)continue;
  const title=icon(group.nome)+' *'+(group.nome==='CHIP DE ATIVAÇÃO'?'ATIVAÇÃO':group.nome)+'*';
  const lines=[model==='caixas'?'╭━━ '+title+' ━━━':model==='divisorias'?'━━━ '+title+' ━━━':title];
  for(const p of plans){
   number=number===8?10:number+1;
   choices[number]={id:p.id,category:group.id};
   const digit=number<9?number+'️⃣':number+'.';
   const name=shortName(p);
   const price=brl(p.preco_revenda);
   const qty=Number(p.qtd);
   const count=qty+(qty===1?' disponível':' disponíveis');
   const label=digit+' *'+name+' — '+price+'*';
   if(!qty&&manual){lines.push(label+' • 🕓 Entrega manual'+(Number(p.manual_minutes)>0?' em até '+Number(p.manual_minutes)+' min':''));continue;}
   switch(model){
    case 'caixas':lines.push('┃ '+label,'┃ └ ✅ '+count);break;
    case 'compacto':lines.push(label+' • ✅ '+count);break;
    case 'destaque':lines.push(label,'└ ✅ '+count);break;
    case 'divisorias':lines.push(digit+' *'+name+'*','💰 '+price+' • ✅ '+count);break;
    case 'comercial':lines.push(label,qty===1?'🔥 1 disponível • Última unidade':qty===2?'⚠️ 2 disponíveis':'✅ '+count);break;
   }
  }
  if(model==='caixas')lines.push('╰━━━━━━━━━━━━━━');
  parts.push(lines.join('\n'));
 }
 if(!number)parts.push('Nenhum plano disponível no momento.');
 parts.push('9️⃣ 📦 *Meus eSIMs*\n0️⃣ 🏠 *Menu principal*','👇 *Digite o número do plano desejado.*');
 return {text:parts.join('\n\n'),choices};
}
function form(selected,token,escape){
 const sample=[{nome:'TIM',plans:[{nome_plano:'Nome do plano',qtd:1}]}];
 return `<section class="card" id="esim"><h2>Comprar eSIM no WhatsApp</h2>
 <p>Modelo ativo: <strong>${models[selected]}</strong>. A mudança vale na próxima abertura do menu. O Telegram e o menu principal mantêm suas configurações.</p>
 <p>O padrão abre primeiro as categorias. Os outros modelos mostram apenas planos com estoque e permitem escolher direto pelo número. Prévia ilustrativa.</p>
 <form method="post" action="/admin/menu-whatsapp/modelos/esim">
 <input type="hidden" name="_token" value="${token}">
 <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,275px),1fr));gap:12px">
 ${Object.entries(models).map(([id,label])=>{
  const preview=id==='padrao'?'Selecione uma categoria abaixo.\n\n1️⃣ 🔵 TIM\n2️⃣ 🔴 CLARO\n3️⃣ 🟣 VIVO\n4️⃣ 📲 CHIP DE ATIVAÇÃO':catalog(sample,id,()=> 'R$ …').text.split('\n\n')[1];
  return `<label class="card" style="cursor:pointer"><input style="width:auto" type="radio" name="model" value="${id}" ${selected===id?'checked':''}> <strong>${label}</strong><div style="white-space:pre-wrap;margin-top:10px">${escape(preview.replaceAll('*',''))}</div></label>`;
 }).join('')}</div>
 <button type="submit">Salvar modelo de eSIM</button></form></section>`;
}
module.exports={key,models,current,shortName,catalog,form};
