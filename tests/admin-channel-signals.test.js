const test=require('node:test');
const assert=require('node:assert/strict');
const {collectChannels,channelCard}=require('../admin-channel-signals');
const base={
  configured:true,bot:{isPolling:()=>true},lastError:0,vip:'CONECTADO',
  whatsapp:'Conectado (1)',processActive:true,officialId:'PRIVATE',
  getConfig:async()=>JSON.stringify({token:'PRIVATE',mode:'test',enabled:true}),
  get:async()=>({state:'sent',body:'PRIVATE'})
};
test('five signals without emitting credentials or treating polling as connected',async()=>{
  const data=await collectChannels(base);
  const html=channelCard(data);
  assert.equal(html.match(/data-channel=/g).length,5);
  assert.equal(data.integrated,'Teste · Processo ativo');
  assert.equal(data.primary,'Recepção iniciada');
  assert.equal(data.vip,'Inicialização confirmada');
  assert.equal(data.official,'Última publicação enviada');
  assert.doesNotMatch(JSON.stringify(data)+html,/PRIVATE/);
});
test('degraded sources do not report successful connections',async()=>{
  const data=await collectChannels({...base,lastError:Date.now(),vip:'ERRO',
    getConfig:async()=>'{',get:async()=>{throw Error('db')}});
  assert.equal(data.primary,'Erro recente');
  assert.equal(data.vip,'Erro registrado');
  assert.equal(data.integrated,'Sem confirmação');
  assert.equal(data.official,'Sem confirmação');
});
test('configuration alone, disabled mirror and offline bot',async()=>{
  const data=await collectChannels({...base,configured:false,vip:null,
    getConfig:async()=>'{"mode":"off"}',get:async()=>null});
  assert.equal(data.primary,'Não configurado');
  assert.equal(data.integrated,'Desativado');
  assert.equal(data.official,'Configurado');
  assert.equal(data.vip,'Sem confirmação');
});
