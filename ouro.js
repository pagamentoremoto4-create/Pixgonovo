'use strict';
// Prévia isolada. Nenhuma dependência dos módulos de venda.
module.exports=function ouro(admin,bot,button,loadIcons){
 const owner=String(admin||''),allowed=(id,chat)=>/^[1-9]\d*$/.test(owner)&&String(id)===owner&&chat?.type==='private'&&String(chat.id)===owner;
 const catalog={esim:['eSIM Brasil • DDD 71',25],sms:['Pacote SMS',10],premium:['Premium • 30 dias',35],services:['Instalação assistida',15]};
 let active=false,page='home',product='esim',balance=150,orders=[],mid=null,busy=false,rev=0;
 const brl=v=>v.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 function render(){
  let title='Olá, Adriano!',detail='Escolha um serviço.',rows=[];
  const b=(name,key,emoji,icon='',style='')=>button(name,'ouro:'+rev+':'+key,style,icon,emoji);
  const home=b('Início','home','🏠'),exit=b('Sair da prévia','exit','↩️');
  const [name,price]=catalog[product];
  if(page==='home'){
   rows=[[b('Comprar eSIM','esim','📲','TG_ICON_ESIM','primary')],[b('Receber SMS','sms','💬','TG_ICON_WHATSAPP_SMS')],[b('Serviços','services','🛠','TG_ICON_SERVICOS')],[b('Premium','premium','💎','TG_ICON_PREMIUM')],[b('Meus pedidos','orders','📦','TG_ICON_PEDIDOS'),b('Adicionar saldo','wallet','💳','TG_ICON_PAGAR','success')],[b('Minha conta','account','👤'),b('Suporte','help','🎧','TG_ICON_SUPORTE')],[exit]];
  }else{
   if(page==='item'){
    title=name;detail='Preço fictício • '+brl(price);
    if(balance>=price){detail+='\nApós a compra • '+brl(balance-price);rows.push([b('Simular compra','buy','💳','','success')])}
    else rows.push([b('Adicionar saldo','wallet','💳')]);
    rows.push([b('Prévia do Pix','pix','💠')]);
   }else if(page==='pix'){title='Pix de teste';detail=name+' • '+brl(price)+'\nNenhuma cobrança gerada.';rows=[[b('Voltar','item','⬅️')]]}
   else if(page==='orders'){title='Meus pedidos';detail=orders.slice(0,6).join('\n')||'Nenhuma compra simulada.'}
   else if(page==='account'){title='Minha conta';detail='Administrador • '+orders.length+' pedidos simulados.';rows=[[b('Meus pedidos','orders','📦')]]}
   else if(page==='wallet'){title='Adicionar saldo';detail='Crédito apenas para esta demonstração.';rows=[[b('Simular + R$ 50','add','💳','','success')]]}
   else if(page==='help'){title='Suporte';detail='Na versão final, você poderá escolher entre pedido, instalação e pagamento. Nenhum atendimento foi aberto.'}
   else if(page==='done'){title='Compra simulada';detail=name+' • '+brl(price);rows=[[b('Meus pedidos','orders','📦')]]}
   rows.push([home,exit]);
  }
  return {text:'◆ PIXGO OURO  ·  TESTE PRIVADO\n\n'+title+'\n'+detail+'\n\nSaldo fictício • '+brl(balance),reply_markup:{inline_keyboard:rows}};
 }
 async function open(){
  rev++;const {text,reply_markup}=render();let msg;
  try{msg=await bot().sendAnimation(owner,require('node:fs').createReadStream(require('node:path').join(__dirname,'ouro.gif')),{caption:text,reply_markup})}
  catch{msg=await bot().sendMessage(owner,text,{reply_markup})}
  mid=msg.message_id;
 }
 async function command(msg){
  if(!allowed(msg?.from?.id,msg?.chat))return false;
  const cmd=(msg.text||'').trim().toLowerCase();
  if(!['/novo','/preview','/antigo'].includes(cmd))return false;
  if(busy)return true;
  busy=true;
  try{
   if(cmd==='/antigo'){active=false;mid=null;await bot().sendMessage(owner,'Prévia encerrada. Use /menu para abrir o menu original.');return true}
   if(!active){balance=150;orders=[]}
   await loadIcons();active=true;page='home';await open();return true;
  }finally{busy=false}
 }
 async function callback(q){
  if(!String(q.data||'').startsWith('ouro:'))return false;
  const [,v,key]=q.data.split(':');
  if(!allowed(q.from?.id,q.message?.chat)||!active||busy||q.message.message_id!==mid||v!==String(rev)){
   await bot().answerCallbackQuery(q.id,{text:'Prévia indisponível.'}).catch(()=>{});return true
  }
  busy=true;
  try{
   await bot().answerCallbackQuery(q.id).catch(()=>{});
   if(key==='exit'){active=false;mid=null;await bot().sendMessage(owner,'Prévia encerrada. Use /menu para abrir o menu original.');return true}
   if(Object.hasOwn(catalog,key)){product=key;page='item'}
   else if(key==='buy'&&page==='item'&&balance>=catalog[product][1]){balance-=catalog[product][1];orders.unshift(catalog[product][0]);page='done'}
   else if(key==='add'&&page==='wallet'){balance+=50;page='account'}
   else if(['home','account','orders','help','wallet','item','pix'].includes(key))page=key;
   else return true;
   rev++;const {text,reply_markup}=render(),opts={chat_id:owner,message_id:mid,reply_markup};
   try{if(q.message.animation)await bot().editMessageCaption(text,opts);else await bot().editMessageText(text,opts)}
   catch{await open()}
   return true;
  }finally{busy=false}
 }
 return {command,callback};
};
