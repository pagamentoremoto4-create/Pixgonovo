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
const button = (text,key)=>({text,callback_data:'yvip:'+key});
function rows(id) {
  return enabled(id) ? [[button('⚡ Consultas Premium','menu')]] : [];
}
function cancel(id) { pending.delete(String(id)); }
async function callback(bot,q,active) {
  const id=String(q.from.id);
  if(q.data?.startsWith('ypdf:')){await require('./premium-view').pdf(bot,q);return true;}
  cancel(id);
  if(!q.data?.startsWith('yvip:')) return false;
  await bot.answerCallbackQuery(q.id).catch(()=>{});
  if(q.message?.chat.type!=='private'||String(q.message.chat.id)!==id) return true;
  if(!enabled(id)||!await active(id,q.message.chat)){
    await bot.sendMessage(id,'Acesso indisponível. Verifique seu plano e autorização.');
    return true;
  }
  const key=q.data.slice(5);
  if(key==='menu'){
    const list=Object.entries(routes).filter(([k])=>panel.allowed(k)).map(([k,[name]])=>[button(name,k)]);
    list.push([{text:'⬅️ Voltar',callback_data:'cv_menu'}]);
    await bot.sendMessage(id,'⚡ Consultas Premium\n\nEscolha uma consulta autorizada. Mesmo sem resultado, a busca pode consumir saldo.',{reply_markup:{inline_keyboard:list}});
  } else if(Object.hasOwn(routes,key)&&panel.allowed(key)){
    const prompt=await bot.sendMessage(id,'Responda a esta mensagem com o '+routes[key][1]+'. Use apenas dados que você tem autorização para consultar. /cancelar',{reply_markup:{force_reply:true}});
    pending.set(id,{key,prompt:prompt.message_id,until:Date.now()+120000});
  }
  return true;
}
async function message(bot,msg,active,request=fetch){
  const id=String(msg.from?.id), state=pending.get(id);
  if(msg.chat.type!=='private'||String(msg.chat.id)!==id) return false;
  const txt=(msg.text||'').trim();
  if(txt.startsWith('/')){
    cancel(id);
    if(!state||txt!=='/cancelar') return false;
    await bot.sendMessage(id,'Consulta cancelada.');
    return true;
  }
  if(!state||msg.reply_to_message?.message_id!==state.prompt) return false;
  cancel(id);
  const send=async text=>{await bot.sendMessage(id,text);return true;};
  if(Date.now()>state.until||!enabled(id)||!await active(id,msg.chat)) return send('Acesso ou solicitação expirou. Abra o menu novamente.');
  if(!panel.allowed(state.key))return send('Módulo desativado.');
  const secret=panel.token();
  const {key}=state, [label,,pattern]=routes[key];
  let value=txt.normalize('NFC').replace(/\s+/g,' ');
  if(key==='placamob') value=value.toUpperCase().replace(/[- ]/g,'');
  else if(key!=='nome_basic') value=value.replace(/[(). -]/g,'');
  if(value.length>120||!pattern.test(value)) return send('Formato inválido. Selecione novamente a consulta no menu.');
  if(busy.has(id)||Date.now()<next) return send('Aguarde um instante e selecione a consulta novamente.');
  busy.add(id);
  next=Date.now()+250;
  let result;
  try{
    const url=new URL('https://api.yanbuscas.com/api.php');
    url.searchParams.set('token',secret);
    url.searchParams.set(key,value);
    const res=await request(url,{redirect:'error',signal:AbortSignal.timeout(15000),headers:{Accept:'application/json'}});
    await panel.record(res.status).catch(()=>console.warn('Falha no contador Premium'));
    if(res.status===429) next=Date.now()+60000;
    if(!res.ok) return await send('API indisponível. Verifique o saldo antes de tentar novamente.');
    const data=await res.json();
    if(data.status!==true||data.response==null) return await send('Sem resultado ou consulta recusada pela API.');
    result=JSON.stringify(data.response,null,2).replaceAll(secret,'[oculto]');
  }catch{
    return send('Falha na consulta. Confira o saldo antes de repetir.');
  }finally{busy.delete(id);}
  try{
    await require('./premium-view').deliver(bot,id,key,label,result,
      (uid,chat)=>enabled(uid)&&panel.allowed(key)&&active(uid,chat));
  }catch{return send('Não foi possível preparar o relatório. Contate o suporte antes de repetir a consulta.');}
  return true;
}
module.exports={routes,rows,callback,message,cancel};

