'use strict';
const {normalize}=require('./consulta-status');
const footer='CENTRALUNLOCKER • Sistema automatizado';
const phases={
  pending:'🟡 *PENDENTE*\nSua consulta aguarda processamento.',
  processing:'🔵 *EM PROCESSO*\nSua consulta está sendo processada.',
  done:'🟢 *FINALIZADO*', failed:'🔴 *REJEITADO*'
};
function input(raw){
  try{
    const data=JSON.parse(raw);
    if(data && typeof data==='object')return Object.entries(data)
      .filter(([k,v])=>!(/token|password|senha|secret|api.?key/i.test(k)) && ['number','string'].includes(typeof v))
      .map(([k,v])=>(/imei.*serial/i.test(k)?'IMEI/Serial':k)+': '+v).join('\n').slice(0,300);
  }catch{}
  return 'Dado informado: '+String(raw||'').slice(0,300);
}
function card(row,phase,result){
  const name=String(row.nome_exibicao||row.comando||'Consulta').replace(/\bDHRU\b/gi,'').trim();
  const field=phase==='done'?'':input(row.entrada);
  return ['🛡️ *CENTRALUNLOCKER*\n_SERVIÇOS ONLINE_',
    '📋 *PEDIDO #'+row.id+'*\n🔐 Serviço: '+name+(field?'\n🔎 '+field:''),
    phases[phase],result].filter(Boolean).join('\n\n');
}
// Cabeçalho fixo, sem informações da consulta ou do cliente.
let banner;
async function copyHeader(){
  if(!banner)banner=await require('sharp')(Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="108" viewBox="0 0 600 108">'+
    '<rect width="600" height="108" fill="#0b2033"/><g fill="none" stroke="#5ae0bd" stroke-width="5" stroke-linejoin="round">'+
    '<rect x="275" y="22" width="40" height="51" rx="6"/><rect x="287" y="35" width="40" height="51" rx="6" fill="#0b2033"/>'+
    '<path d="M296 60l8 8 14-17M64 54h181m110 0h181"/></g></svg>'
  )).jpeg().toBuffer();
  return banner;
}
function observeButton(socket,key,id){
  const ev=socket.ev;
  if(!ev?.on||!ev.off)return ()=>{};
  const stop=()=>{clearTimeout(timer);ev.off('messages.update',onUpdate);};
  function onUpdate(items){
    for(const item of items||[]){
      if(item.key?.id!==key.id||/:\d+@/.test(item.key.remoteJid||''))continue;
      const status=item.update?.status;
      if(status===0||status>=3){
        console.info('DHRU_WA_BOTAO_STATUS',id,status);
        stop();return;
      }
    }
  }
  const timer=setTimeout(()=>{stop();console.info('DHRU_WA_BOTAO_SEM_CONFIRMACAO',id);},30000);
  timer.unref?.();
  ev.on('messages.update',onUpdate);
  return stop;
}
async function nativeCopy(socket,jid,body,result,sdk,mentions,id){
  const media=await sdk.prepareWAMessageMedia({image:await copyHeader()},{upload:socket.waUploadToServer});
  if(!media.imageMessage)throw Error('Cabeçalho indisponível');
  const button={name:'cta_copy',buttonParamsJson:JSON.stringify({display_text:'📋 Copiar resultado',copy_code:result})};
  const interactiveMessage={header:{hasMediaAttachment:true,imageMessage:media.imageMessage},body:{text:body},footer:{text:footer},
    ...(mentions.length?{contextInfo:{mentionedJid:mentions}}:{}),nativeFlowMessage:{buttons:[button],messageParamsJson:'{}'}};
  const content={viewOnceMessage:{message:{messageContextInfo:{deviceListMetadata:{},deviceListMetadataVersion:2},interactiveMessage}}};
  const envelope=sdk.generateWAMessageFromContent(jid,sdk.proto.Message.fromObject(content),{userJid:socket.user?.id});
  const stop=observeButton(socket,envelope.key,id);
  try{await socket.relayMessage(jid,envelope.message,{messageId:envelope.key.id,additionalNodes:[
    {tag:'biz',attrs:{},content:[{tag:'interactive',attrs:{type:'native_flow',v:'1'},content:[{tag:'native_flow',attrs:{name:'mixed',v:'9'}}]}]}]});
  }catch(e){stop();throw e;}
  return envelope.key;
}
// Experimento exclusivo do comando /icloud. O recibo comprova transporte,
// mas não garante que o aplicativo renderizou a edição do cartão.
async function singleCard({socket,jid,body,copy,phase,id,mentions,key,sdk,timeout}){
  const media=await sdk.prepareWAMessageMedia({image:await copyHeader()},{upload:socket.waUploadToServer});
  if(!media.imageMessage)throw Error('media');
  const final=phase==='done';
  const button={name:'cta_copy',buttonParamsJson:JSON.stringify({
    display_text:final?'📋 Copiar resultado':'📋 Copiar pedido',
    copy_code:final?copy:'Pedido #'+id
  })};
  const interactiveMessage={
    header:{hasMediaAttachment:true,imageMessage:media.imageMessage},
    body:{text:body},footer:{text:footer},
    ...(mentions.length?{contextInfo:{mentionedJid:mentions}}:{}),
    nativeFlowMessage:{buttons:[button],messageParamsJson:'{}'}
  };
  const message={viewOnceMessage:{message:{
    messageContextInfo:{deviceListMetadata:{},deviceListMetadataVersion:2},interactiveMessage
  }}};
  const content=key?{protocolMessage:{
    key:{remoteJid:jid,id:key.id,fromMe:true},
    type:sdk.proto.Message.ProtocolMessage.Type.MESSAGE_EDIT,
    timestampMs:Date.now(),editedMessage:message
  }}:message;
  const envelope=sdk.generateWAMessageFromContent(jid,sdk.proto.Message.fromObject(content),{userJid:socket.user?.id});
  const messageId=envelope.key.id;
  const ev=socket.ev;
  if(!ev?.on||!ev.off||!messageId)throw Error('receipts');
  let timer,onUpdate;
  const receipt=new Promise(resolve=>{
    onUpdate=items=>{
      for(const item of items||[]){
        if(item.key?.id!==messageId||/:\d+@/.test(item.key.remoteJid||''))continue;
        const status=item.update?.status;
        if(status===0||status>=3)resolve(status);
      }
    };
    ev.on('messages.update',onUpdate);
    timer=setTimeout(()=>resolve(-1),timeout);
  });
  try{
    await socket.relayMessage(jid,envelope.message,{
      messageId,...(key?{additionalAttributes:{edit:'1'}}:{}),
      additionalNodes:[{tag:'biz',attrs:{},content:[{tag:'interactive',attrs:{type:'native_flow',v:'1'},
        content:[{tag:'native_flow',attrs:{name:'mixed',v:'9'}}]}]}]
    });
    const status=await receipt;
    console.info('ICLOUD_CARTAO',id,phase,key?'editar':'criar',status);
    if(status<3)throw Error('unconfirmed');
    return {...envelope.key,icloudCard:true};
  }finally{
    clearTimeout(timer);
    ev.off('messages.update',onUpdate);
  }
}
function create(d){
  const queues=new Map();
  async function update(id,event){
    const prev=queues.get(id)||Promise.resolve();
    const current=prev.catch(()=>{}).then(()=>apply(id,event));
    queues.set(id,current);
    try{return await current;}finally{if(queues.get(id)===current)queues.delete(id);}
  }
  async function apply(id,event){
    const row=await d.load(id);
    if(!row||Number(row.resultado_entregue)||String(row.cliente_jid).startsWith('cvtg:'))return;
    const retry=['WA_FINAL','WA_REJEITADO'].includes(row.status);
    if(!retry && row.finalizado_em)return;
    let phase=retry?(row.status==='WA_FINAL'?'done':'failed'):normalize(event.status);
    if(!phase)return;
    let raw=retry?row.resultado:event.result;
    if(phase==='done'&&!String(raw||'').trim())phase='processing';
    if(phase==='pending'&&(row.status==='PROCESSANDO'||Number(row.aviso_processo)))phase='processing';
    const end=phase==='done'||phase==='failed';
    if(!retry){
      const state={pending:'PENDENTE',processing:'PROCESSANDO',done:'WA_FINAL',failed:'WA_REJEITADO'}[phase];
      await d.run("UPDATE consulta_dhru_execucoes SET status=?,order_uuid=COALESCE(NULLIF(?,''),order_uuid),resultado=CASE WHEN ? THEN ? ELSE resultado END,atualizado_em=CURRENT_TIMESTAMP WHERE id=?",
        [state,event.uuid||'',end?1:0,raw||'',id]);
    }
    if(!end&&(phase==='processing'?Number(row.aviso_processo):row.mensagem_key))return;
    const conn=await d.connect(row);
    if(!conn?.socket||!conn.jid)return;
    const {socket,jid}=conn;
    let key;
    try{key=JSON.parse(row.mensagem_key);}catch{}
    if(!key?.id||key.remoteJid!==jid)key=null;
    const mentions=row.grupo_whatsapp&&row.cliente_jid?[row.cliente_jid]:[];
    const result=phase==='done'?d.format(raw).trim():phase==='failed'?'⚠️ Motivo: '+(d.reason(raw)||'Consulta não atendida.'):'';
    if(phase==='done'&&!result)throw Error('Resultado vazio');
    const body=card(row,phase,result);
    const text=body+'\n\n_'+footer+'_';
    const copy=result.replace(/\r?\n+/g,' | ').replace(/[\r\t]/g,' ').trim();
    let sent,edited=false;
    const single=String(row.comando||'').trim().toLowerCase()==='/icloud';
    const interactive=single&&key?.icloudCard;
    const editable=interactive&&key.fromMe&&Date.now()-row.mensagem_enviada_em<840000;
    if(single&&(!key||editable)&&copy.length<=2048&&body.length<=3500){
      try{
        const ack=await singleCard({socket,jid,body,copy,phase,id,mentions,key,sdk:await d.sdk(),timeout:d.receiptTimeout??5000});
        if(key)edited=true;
        else sent=ack;
      }catch{
        console.warn('ICLOUD_CARTAO_TEXTO',id,phase);
      }
    }
    // O resultado deve continuar legível mesmo se o cliente descartar o cartão.
    if(!sent&&!edited&&!interactive&&key&&Date.now()-row.mensagem_enviada_em<840000&&text.length<=3500){
      try{edited=!!(await socket.sendMessage(jid,{text,edit:key,mentions}))?.key;}catch{}
    }
    if(!sent&&!edited){
      if(text.length>3500){
        sent=(await socket.sendMessage(jid,{document:Buffer.from(result),mimetype:'text/plain',
          fileName:'consulta-'+id+'.txt',caption:card(row,phase,'Resultado completo em anexo.'),mentions}))?.key;
      }else sent=(await socket.sendMessage(jid,{text,mentions}))?.key;
      if(!sent?.id)throw Error('Envio não confirmado');
    }
    if(end){
      await d.run('UPDATE consulta_dhru_execucoes SET status=?,resultado_entregue=1,erro=?,atualizado_em=CURRENT_TIMESTAMP,finalizado_em=CURRENT_TIMESTAMP WHERE id=?',
        [phase==='failed'?'ERRO':row.grupo_whatsapp?'FINALIZADA':'CONCLUIDA',phase==='failed'?raw||'Rejeitado':'',id]);
    }else{
      await d.run('UPDATE consulta_dhru_execucoes SET mensagem_jid=?,mensagem_key=?,mensagem_enviada_em=?,aviso_processo=? WHERE id=?',
        [jid,JSON.stringify(edited?key:sent),edited?row.mensagem_enviada_em:Date.now(),phase==='processing'?1:0,id]);
    }
    if(end){
      console.info('DHRU_WA_RESULTADO',id,phase,sent?.icloudCard?'cartao':edited?'edicao':text.length>3500?'arquivo':'texto');
      if(sent&&key&&!interactive&&sent.id!==key.id){
        try{await socket.sendMessage(jid,{text:'Pedido #'+id+' • '+phases[phase]+'\nConfira a resposta abaixo.',edit:key});}catch{}
      }
    }
    if(!single&&phase==='done'&&copy.length<=2048){
      // Botão opcional. Uma falha nunca deve repetir ou retirar o resultado.
      try{
        const button=await nativeCopy(socket,jid,'📋 Pedido #'+id+' • Toque para copiar o resultado.',copy,await d.sdk(),mentions,id);
        console.info('DHRU_WA_BOTAO_ENVIADO',id,button.id?.slice(-6));
      }catch{console.warn('DHRU_WA_BOTAO_INDISPONIVEL',id);}
    }
    if(end)await d.finish(row,phase);
  }
  return {update};
}
module.exports={create};
