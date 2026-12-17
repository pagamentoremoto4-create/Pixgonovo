'use strict';

// Telegram renders its own copy icon for a pre entity, including long results.
// JS string offsets are UTF-16, the unit used by Telegram entities.
function blocks(value,max=4096){
  let text=String(value??'');
  const out=[];
  while(text){
    let end=Math.min(max,text.length);
    if(end<text.length){
      const line=text.lastIndexOf('\n',end-1);
      if(line>=end/2)end=line+1;
      if(/[\uD800-\uDBFF]/.test(text[end-1]))end--;
    }
    const part=text.slice(0,end);
    out.push({text:part,entities:[{type:'pre',offset:0,length:part.length}]});
    text=text.slice(end);
  }
  return out;
}

const translations=new Map(Object.entries({
  'unlocked':'Desbloqueado','locked':'Bloqueado','already unlocked':'Aparelho já desbloqueado',
  'unpaid payments':'Pagamentos pendentes','past due':'Pagamento em atraso',
  'lost or stolen':'Perdido ou roubado','stolen or lost':'Perdido ou roubado',
  'lost':'Perdido','stolen':'Roubado','not unlocked':'Não desbloqueado',
  'denied':'Negado','rejected':'Rejeitado','order rejected':'Pedido rejeitado',
  'unlock denied':'Desbloqueio negado','resubmit please':'Envie novamente, por favor',
  "looks like the imei doesn't match an at&t device":'O IMEI não corresponde a um aparelho da AT&T',
  'wrong imei or service down':'IMEI incorreto ou serviço indisponível',
  'invalid imei':'IMEI inválido','imei not found':'IMEI não encontrado',
  'invalid serial number':'Número de série inválido','invalid serial':'Número de série inválido',
  'service unavailable':'Serviço indisponível','timeout':'Tempo de espera esgotado',
  'not found':'Não encontrado','device not supported':'Aparelho não compatível',
  'clean':'Limpo','blacklisted':'Bloqueado','blocked':'Bloqueado','unblocked':'Desbloqueado',
  'on':'Ativado','off':'Desativado','unknown':'Desconhecido','not available':'Indisponível',
  'out of warranty':'Fora da garantia','coverage expired':'Cobertura expirada',
  'expired':'Expirado','not registered':'Não registrado','not activated':'Não ativado',
  'sim locked':'Bloqueado pela operadora','no sim restrictions':'Sem restrições de SIM',
  'not blacklisted':'Sem registro na lista de bloqueio','not reported':'Sem registro',
  'not unlocked yet':'Ainda não desbloqueado','pending':'Pendente','processing':'Em processamento',
  'blacklisted device':'Aparelho bloqueado','not blacklisted by gsma':'Sem bloqueio na GSMA',
  'out of warranty (expired)':'Fora da garantia (expirada)','unregistered':'Não registrado',
  'supported':'Compatível','not supported':'Não compatível','not applicable':'Não se aplica',
  'in warranty':'Na garantia','no records found':'Nenhum registro encontrado',
  'eligible':'Elegível','not eligible':'Não elegível','failed':'Falha','cancelled':'Cancelado',
  'canceled':'Cancelado','success':'Sucesso','completed':'Concluído','request cancelled':'Solicitação cancelada'
}));
function translate(value){
  const raw=String(value||'').trim();
  const key=raw.toLowerCase().replace(/’/g,"'").replace(/[.!]$/,'');
  return translations.get(key)||raw;
}
function resultOnly(text){
  const raw=String(text||'').trim();
  // Strip a provider receipt only if the enclosing product and order are present.
  const m=raw.match(/^\*{0,2}Product:\*{0,2}[^]*?\n\s*Order:[^]*?\n\s*Result:\s*([^]*?)(?:\n\s*\*?Date:.*)?$/i);
  return m?m[1].trim():raw;
}
async function send(bot,chatId,body,options={}){
  let first;
  for(const {text,entities} of blocks(body)){
    const message=await bot.sendMessage(chatId,text,{...options,entities,disable_web_page_preview:true});
    first=first||message;
  }
  return first;
}
module.exports={blocks,translate,resultOnly,send};
