'use strict';

const labels={
  whatsapp:'WhatsApp', primary:'Telegram principal', integrated:'Telegram integrado',
  vip:'Consulta VIP', official:'Canal Telegram'
};
const unknown='Sem confirmação';

function primarySignal(configured,bot,lastError,now){
  if(!configured)return 'Não configurado';
  if(lastError && now-lastError<300000)return 'Erro recente';
  if(!bot)return 'Configurado';
  try{
    if(typeof bot.isPolling!=='function')return 'Configurado';
    return bot.isPolling()?'Recepção iniciada':'Recepção parada';
  }catch{return unknown}
}
function integratedSignal(config,processActive){
  if(!config || typeof config!=='object')return unknown;
  if(config.mode==='off'||config.enabled===false)return 'Desativado';
  if(!config.token)return 'Não configurado';
  if(!['test','all'].includes(config.mode)||!config.enabled)return unknown;
  const mode=config.mode==='test'?'Teste':'Geral';
  return mode+(processActive?' · Processo ativo':' · Configurado');
}
function officialSignal(id,row){
  if(!id)return 'Não configurado';
  if(!row)return 'Configurado';
  return Object.assign(Object.create(null),{sent:'Última publicação enviada',failed:'Última publicação falhou',
    pending:'Publicação pendente',retry:'Nova tentativa pendente',
    sending:'Publicando',removed:'Publicação removida'})[row.state]||unknown;
}
async function collectChannels(d){
  const primary=primarySignal(d.configured,d.bot,d.lastError,Date.now());
  const vip=Object.assign(Object.create(null),{CONECTADO:'Inicialização confirmada',CONECTANDO:'Iniciando',
    DESCONECTADO:'Desconectado',ERRO:'Erro registrado'})[d.vip]||unknown;
  let integrated=unknown,official=unknown;
  try{
    const config=JSON.parse(await d.getConfig('mirror_settings','{"mode":"off"}'));
    integrated=integratedSignal(config,d.processActive);
  }catch{}
  try{
    const row=d.officialId && await d.get(
      "SELECT state FROM community_outbox WHERE slot='tg_official' AND destination=? ORDER BY updated_at DESC,id DESC LIMIT 1",
      [String(d.officialId)]);
    official=officialSignal(d.officialId,row);
  }catch{}
  return {whatsapp:d.whatsapp,primary,integrated,vip,official};
}

function channelCard(data){
  const rows=Object.entries(labels).map(([key,label])=>
    `<div class="pro-status-row"><span>${label}</span><b data-channel="${key}">${data[key]}</b></div>`).join('');
  return `<section class="card pro-status-panel" id="channelSignals">
    <h3>Status dos canais</h3><div class="pro-status-list">${rows}</div>
    <small>Sinais locais · Configuração e inicialização não garantem conexão atual.</small>
  </section>`;
}
module.exports={collectChannels,channelCard};
