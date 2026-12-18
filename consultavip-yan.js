'use strict';
// YAN_VIP_IDS: IDs Telegram autorizados, separados por vírgula.
// YAN_VIP_TOKEN: segredo do pacote. Nunca registrar a URL da requisição.
const panel=require('./yan-panel');
const routes = {
  cpf_pro: ['CPF Pro', 'CPF com 11 dígitos', /^\d{11}$/],
  telefone4: ['Telefone', 'telefone com DDD', /^\d{10,11}$/],
  nome_basic: ['Nome Completo', 'nome completo', /^[\p{L}'-]+(?: [\p{L}'-]+)+$/u],
  placamob: ['Placa', 'placa do veículo', /^[A-Z]{3}\d[A-Z0-9]\d{2}$/],
  cnh_simples: ['CNH', 'número da CNH com 11 dígitos', /^\d{11}$/]
};
const pending = new Map(), busy = new Set();
let next = 0;
function enabled(id) {
  return !!panel.token() && Object.keys(routes).some(panel.allowed) && /^\d+$/.test(String(id)) &&
    (panel.allActive() || panel.ids().split(',').some(x=>x.trim()===String(id)));
}
const examples={
 cpf_pro:['🪪','Digite os 11 dígitos do CPF, com ou sem pontuação.','123.456.789-09'],
 telefone4:['📱','Digite o telefone com DDD. Use 11 dígitos para celular ou 10 para fixo.','(11) 91234-5678'],
 nome_basic:['👤','Digite o nome e pelo menos um sobrenome.','Maria da Silva Exemplo'],
 placamob:['🚘','Digite a placa antiga ou Mercosul.','ABC-1234 ou ABC1D23'],
 cnh_simples:['🪪','Digite os 11 dígitos do registro da CNH, incluindo zeros à esquerda.','01234567890']
};
const button=(text,key,style='primary')=>({text,callback_data:'yvip:'+key,style});
const home={text:'🏠 Menu principal',callback_data:'cv_menu'};
const back=button('⬅️ Voltar','menu');
const stop=button('❌ Cancelar','cancel','danger');
const options=keyboard=>({protect_content:true,reply_markup:{inline_keyboard:keyboard}});
function rows(id){return enabled(id)?[[button('⚡ Consultas Premium','menu')]]:[];}
function cancel(id){pending.delete(String(id));}
function keyboard(){
 const items=Object.keys(routes).filter(panel.allowed).map(k=>button(examples[k][0]+' '+routes[k][0],k));
 items.push(button('📚 Histórico','history','success'));
 const list=[];
 while(items.length)list.push(items.splice(0,2));
 list.push([{text:'⬅️ Voltar',callback_data:'cv_menu'},home]);
 return list;
}
function prompt(key){
 const [icon,hint,example]=examples[key];
 return icon+' '+routes[key][0]+'\n\n'+hint+'\nExemplo: '+example+'\n\nEnvie direto no chat em até 2 minutos. Consulte apenas dados autorizados.';
}
async function callback(bot,q,active){
 const id=String(q.from.id);
 cancel(id);
 if(q.data?.startsWith('ypdf:')){await require('./premium-view').pdf(bot,q);return true;}
 if(!q.data?.startsWith('yvip:'))return false;
 await bot.answerCallbackQuery(q.id).catch(()=>{});
 if(q.message?.chat.type!=='private'||String(q.message.chat.id)!==id)return true;
 const key=q.data.slice(5);
 if(key==='cancel'){
  await bot.sendMessage(id,'Consulta cancelada.',options([[back,home]]));return true;
 }
 if(!enabled(id)||!await active(id,q.message.chat)){
  await bot.sendMessage(id,'Acesso indisponível. Verifique seu plano e autorização.',options([[home]]));return true;
 }
 if(key==='menu'){
  await bot.sendMessage(id,'💎 Consultas Premium\n\nEscolha o que deseja consultar. Uma busca sem resultado também pode consumir saldo.',options(keyboard()));
 }else if(key==='history'){
  const list=require('./premium-view').recent(id,panel.allowed);
  await bot.sendMessage(id,'📚 Histórico Premium\n\n'+(list.length?'Até 10 resultados disponíveis dos últimos 15 minutos.':'Nenhum resultado disponível nos últimos 15 minutos.'),options([...list,[back,home]]));
 }else if(Object.hasOwn(routes,key)&&panel.allowed(key)){
  const state={key,until:Date.now()+120000};
  pending.set(id,state);
  try{
   const sent=await bot.sendMessage(id,prompt(key),options([[stop,back]]));
   state.prompt=sent.message_id;
  }catch(e){if(pending.get(id)===state)cancel(id);throw e;}
  setTimeout(()=>{if(pending.get(id)===state)cancel(id);},120000).unref();
 }
 return true;
}
function normalize(key,txt){
 let value=txt.normalize('NFC').replace(/\s+/g,' ');
 if(key==='placamob')value=value.toUpperCase().replace(/[- ]/g,'');
 else if(key!=='nome_basic')value=value.replace(/[(). -]/g,'');
 if(key==='telefone4')value=value.replace(/^\+55/,'');
 if(value.length>120||!routes[key][2].test(value))return '';
 if(key==='telefone4'&&!/^[1-9]\d(?:9\d{8}|[2-5]\d{7})$/.test(value))return '';
 if(key==='nome_basic'&&value.split(' ').some(w=>!/^\p{L}+(?:['’\-]\p{L}+)*$/u.test(w)))return '';
 if(['cpf_pro','cnh_simples'].includes(key)&&/^(\d)\1+$/.test(value))return '';
 if(key==='cpf_pro'){
  for(const n of [9,10]){
   let sum=0;
   for(let i=0;i<n;i++)sum+=Number(value[i])*(n+1-i);
   if((sum*10%11)%10!==Number(value[n]))return '';
  }
 }
 return value;
}
const errors={
 400:'A API recusou o formato enviado. Contate o suporte.',
 401:'A autorização do serviço expirou. Avise o suporte.',
 402:'O saldo do serviço acabou. Avise o suporte.',
 403:'A API bloqueou o acesso do serviço. Avise o suporte.',
 404:'Nenhum registro encontrado para os dados enviados.',
 429:'Limite de consultas atingido. Aguarde um minuto.'
};
async function message(bot,msg,active,request=fetch){
 const id=String(msg.from?.id),state=pending.get(id);
 if(msg.chat.type!=='private'||String(msg.chat.id)!==id)return false;
 const txt=(msg.text||'').trim();
 if(txt.startsWith('/')){
  cancel(id);
  if(!state||txt!=='/cancelar')return false;
  await bot.sendMessage(id,'Consulta cancelada.',options([[back,home]]));return true;
 }
 if(!state||!txt||(msg.reply_to_message&&msg.reply_to_message.message_id!==state.prompt))return false;
 const {key}=state,[label]=routes[key];
 const send=async(text,buttons=[[button('🔄 Nova consulta','menu'),home]])=>{await bot.sendMessage(id,text,options(buttons));return true;};
 if(state.checking)return true;
 state.checking=true;
 let valid;
 try{valid=enabled(id)&&panel.allowed(key)&&await active(id,msg.chat);}
 finally{state.checking=false;}
 if(pending.get(id)!==state)return true;
 if(!valid||Date.now()>state.until){cancel(id);return send('Acesso ou solicitação expirou. Abra o menu novamente.');}
 const value=normalize(key,txt);
 if(!value){
  const hint=key==='telefone4'?'Confira o DDD e o número. Se for celular, verifique o nono dígito.':'Confira os dados e tente novamente.';
  return send('⚠️ '+hint+'\nExemplo: '+examples[key][2]+'\nNenhuma consulta foi enviada.',[[stop,back]]);
 }
 if(busy.has(id)||Date.now()<next)return send('Aguarde '+Math.max(1,Math.ceil((next-Date.now())/1000))+' s e envie novamente.',[[stop,back]]);
 cancel(id);busy.add(id);next=Date.now()+250;
 const secret=panel.token();
 let result,progress;
 try{
  const url=new URL('https://api.yanbuscas.com/api.php');
  url.searchParams.set('token',secret);url.searchParams.set(key,value);
  progress=bot.sendMessage(id,'⏳ Consultando '+label+'…',{reply_markup:{inline_keyboard:[]}}).catch(()=>null);
  const res=await request(url,{redirect:'error',signal:AbortSignal.timeout(15000),headers:{Accept:'application/json'}});
  await panel.record(res.status).catch(()=>console.warn('Falha no contador Premium'));
  if(res.status===429)next=Date.now()+60000;
  if(!res.ok)return await send(errors[res.status]||'Serviço temporariamente indisponível. Tente mais tarde.');
  const data=await res.json();
  if(data.status!==true||data.response==null){
   const reason=String(data.message||data.error||data.response||'');
   return await send(/sem resultado|n[aã]o encontrad|not (found|exist)/i.test(reason)?errors[404]:'A API não retornou dados utilizáveis. Consulte o suporte antes de repetir.');
  }
  result=JSON.stringify(data.response,null,2).replaceAll(secret,'[oculto]');
 }catch{return send('Falha na comunicação. Verifique o histórico antes de repetir.');}
 finally{
  busy.delete(id);
  if(progress&&bot.deleteMessage)progress.then(m=>m&&bot.deleteMessage(id,m.message_id)).catch(()=>{});
 }
 try{
  await require('./premium-view').deliver(bot,id,key,label,result,
   (uid,chat)=>enabled(uid)&&panel.allowed(key)&&active(uid,chat));
 }catch{return send('Falha ao entregar o relatório. Confira o Histórico Premium antes de repetir.');}
 return true;
}
module.exports={routes,rows,callback,message,cancel,normalize};
