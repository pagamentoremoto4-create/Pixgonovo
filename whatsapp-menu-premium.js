'use strict';
const crypto=require('crypto'),fs=require('fs'),path=require('path');
const esimModels=require('./wa-esim-models');
const KEY='whatsapp_menu_visual_v1';
const THEMES={elegante:'Luxo',technologico:'Tecnológico',leve:'Leve e moderno',premium:'Premium'};
const LABELS={consultas:'Consultas VIP',servicos:'Serviços e desbloqueios',hero_whatsapp:'Números WhatsApp',esim:'Comprar eSIM',premium:'Assinaturas digitais',conta:'Carteira e pedidos',cancelamento:'Solicitar cancelamento',suporte:'Central de atendimento'};
const NATIVE=/^cu_menu_([a-f0-9]{32})_(\d{1,3})$/;
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
function contextHash(session){if(!session)return hash('null');const copy={...session};delete copy.heroListReference;return hash(JSON.stringify(copy));}
function replyId(message){let m=message||{};for(let i=0;i<4;i++){const inner=m.deviceSentMessage?.message||m.ephemeralMessage?.message||m.viewOnceMessage?.message||m.viewOnceMessageV2?.message||m.viewOnceMessageV2Extension?.message;if(!inner)break;m=inner;}const ids=[m.buttonsResponseMessage?.selectedButtonId,m.listResponseMessage?.singleSelectReply?.selectedRowId,m.templateButtonReplyMessage?.selectedId];try{const raw=m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson;if(typeof raw==='string'&&raw.length<=8000){const p=JSON.parse(raw);ids.push(p.id,p.row_id,p.selected_id,p.button_id);}}catch(_){}return ids.find(x=>typeof x==='string'&&(NATIVE.test(x)||/^pix_check_[a-zA-Z0-9_-]{1,50}$/.test(x)))||'';}
const clean=s=>String(s||'').replace(/\*/g,'').trim();
const fold=s=>clean(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
function parseTextMenu(text){const lines=String(text||'').split('\n'),options=[],lead=[];let current=null;for(const line of lines){const m=line.match(/^\s*(?:[^\p{L}\p{N}]{0,8})?(\d{1,3})(?:\uFE0F?\u20E3|[.)])\s*(.+)$/u);if(m){current={command:m[1],title:clean(m[2]),description:''};options.push(current);}else if(!options.length)lead.push(line);else if(current&&line.trim()&&!/^(?:0|Digite|Escolha|Selecione|💬|🔎 Digite)/i.test(line.trim()))current.description=(current.description+' '+clean(line)).trim().slice(0,180);}return {body:lead.join('\n').trim(),options:options.filter((x,i,a)=>a.findIndex(y=>y.command===x.command)===i)};}
function knownStage(stage){return /^(?:hub_menu|menu|servicos_desbloqueios|desbloqueios_categoria|blacklist_|online_|servico_(?:escolha|categoria|oferta)|consulta_privada_|consulta_assinatura_|hero_(?:central_menu|paises|estimativa|oferta|pedidos_lista|acao_lista|pedido_menu|cancelar_confirmar|finalizar_confirmar|pedido_confirmar)|esim38_confirm$|esim_(?:escolha|ddd|confirmar|quantidade|entregue|instalacao)|premium_(?:list|product)|conta_(?:menu|dados)|historico_(?:menu|lista)|suporte_menu|pix_cadastro_menu|saldo_insuficiente_servico|confirmacao_servico|cancelamento_)/.test(stage||'');}
function createWhatsAppMenu(d){let ready,lastCleanup=0;const now=d.now||Date.now,csrf=crypto.randomBytes(32).toString('hex');
 async function init(){if(!ready)ready=(async()=>{await d.run(`CREATE TABLE IF NOT EXISTS whatsapp_menu_cards(token TEXT PRIMARY KEY,phone TEXT NOT NULL,session_id TEXT NOT NULL,context_hash TEXT NOT NULL,payload TEXT NOT NULL,created_ms INTEGER NOT NULL,expires_ms INTEGER NOT NULL,state TEXT NOT NULL DEFAULT 'ready',message_id TEXT,error TEXT)`);await d.run(`CREATE TABLE IF NOT EXISTS whatsapp_menu_search(phone TEXT PRIMARY KEY,token TEXT NOT NULL,created_ms INTEGER NOT NULL)`);await d.run('CREATE TABLE IF NOT EXISTS whatsapp_menu_compat(phone TEXT PRIMARY KEY)');await d.run(`CREATE TABLE IF NOT EXISTS whatsapp_menu_plain(phone TEXT PRIMARY KEY,until_ms INTEGER NOT NULL)`);})().catch(e=>{ready=null;throw e;});return ready;}
 async function settings(){let s={};try{s=JSON.parse(await d.getConfig(KEY,'{}'))||{};}catch(_){}return {mode:['off','test','all'].includes(s.mode)?s.mode:'off',theme:Object.hasOwn(THEMES,s.theme)?s.theme:'premium',phone:String(s.phone||''),listFormat:['with_image','separate','text_only'].includes(s.listFormat)?s.listFormat:'with_image',pixFormat:s.pixFormat==='compact'?'compact':'legacy',pixMode:['off','test','all'].includes(s.pixMode)?s.pixMode:(['off','test','all'].includes(s.mode)?s.mode:'off'),pixPhone:String(s.pixPhone??s.phone??'')};}
 async function enabled(phone){const c=await settings();if(!(c.mode==='all'||c.mode==='test'&&d.sameNumber(phone,c.phone)))return false;await init();return !((await d.get('SELECT until_ms FROM whatsapp_menu_plain WHERE phone=?',[phone]))?.until_ms>now());}
 async function pixEnabled(phone){const c=await settings();return c.pixMode==='all'||c.pixMode==='test'&&d.sameNumber(phone,c.pixPhone);}
 async function preferText(phone,value){if((await settings()).mode==='off')return;await init();if(value)await d.run('INSERT OR REPLACE INTO whatsapp_menu_plain VALUES(?,?)',[phone,now()+86400000]);else await d.run('DELETE FROM whatsapp_menu_plain WHERE phone=?',[phone]);}
 async function save(input){const mode=input.mode,theme=input.theme;if(!['off','test','all'].includes(mode)||!Object.hasOwn(THEMES,theme))throw Error('Escolha o modo e o modelo.');let phone=String(input.phone||'').trim();if(phone){if(/@|[A-Za-z]|^-/.test(phone))throw Error('Informe um telefone privado com DDI e DDD.');phone=phone.replace(/\D/g,'');if(!/^[1-9]\d{9,14}$/.test(phone))throw Error('Telefone de teste inválido.');}if(mode==='test'&&!phone)throw Error('Informe seu número para o teste restrito.');const previous=await settings();const listFormat=input.listFormat??previous.listFormat,pixFormat=input.pixFormat??previous.pixFormat;if(!['with_image','separate','text_only'].includes(listFormat)||!['legacy','compact'].includes(pixFormat))throw Error('Formato inválido.');const pixMode=input.pixMode??previous.pixMode;let pixPhone=String(input.pixPhone??previous.pixPhone).trim();if(pixPhone){if(/@|[A-Za-z]|^-/.test(pixPhone))throw Error('Telefone Pix inválido.');pixPhone=pixPhone.replace(/\D/g,'');if(!/^[1-9]\d{9,14}$/.test(pixPhone))throw Error('Telefone Pix inválido.');}if(!['off','test','all'].includes(pixMode)||pixMode==='test'&&!pixPhone)throw Error('Informe o modo e telefone de teste do Pix.');const saved={mode,theme,phone,listFormat,pixFormat,pixMode,pixPhone};await d.setConfig(KEY,JSON.stringify(saved));return saved;}
 const bannerFile=path.resolve(process.env.DATA_DIR || (fs.existsSync('/data')?'/data':__dirname),'wa-menu-inicial.jpg');
 function startImage(theme,cover){
   if(fs.existsSync(bannerFile))return bannerFile;
   const standard=path.join(__dirname,'media','menu-principal-centralunlocker.png');
   return cover&&fs.existsSync(cover)?cover:fs.existsSync(standard)?standard:image(theme);
 }
 function image(theme){const banner=path.join(__dirname,'wa-estilos',theme+'.png');if(fs.existsSync(banner))return banner;const file=path.join(d.assets,theme+'.png');return fs.existsSync(file)?file:null;}
 function diagnostic(event,data){try{(d.log||console.log)('WA_VISUAL',JSON.stringify({event,...data}));}catch(_){}}
 async function raw(phone,text){return d.rawText(phone,text);}
 async function native(phone,body,buttons,{imagePath=null,imageBuffer=null,context=null,payload=null,session=null,footer='Se a lista não aparecer, digite menu texto.'}={}){
  if(String(body||'').length>5000)return {handled:false};await init();session=session||await d.connection(phone);if(!session?.socket)return {handled:false};const sdk=await d.sdk(),destination=await d.resolve(phone,session.socket);if(!/^\d+(?::\d+)?@(?:lid|s\.whatsapp\.net)$/.test(destination||''))return {handled:false};
  const token=crypto.randomBytes(16).toString('hex'),stamp=now();
  if(stamp-lastCleanup>60000){await d.run('DELETE FROM whatsapp_menu_cards WHERE expires_ms<?',[stamp-86400000]);await d.run('DELETE FROM whatsapp_menu_search WHERE created_ms<?',[stamp-1800000]);await d.run('DELETE FROM whatsapp_menu_plain WHERE until_ms<?',[stamp]);lastCleanup=stamp;}
  if(payload)await d.run('INSERT INTO whatsapp_menu_cards(token,phone,session_id,context_hash,payload,created_ms,expires_ms) VALUES(?,?,?,?,?,?,?)',[token,phone,String(session.id),contextHash(context),JSON.stringify(payload),stamp,stamp+30*60*1000]);
  let header={hasMediaAttachment:false};if(imageBuffer||(imagePath&&fs.existsSync(imagePath))){try{const media=await sdk.prepareWAMessageMedia({image:imageBuffer||fs.readFileSync(imagePath)},{upload:session.socket.waUploadToServer});header={hasMediaAttachment:true,imageMessage:media.imageMessage};}catch(_){if(imageBuffer)return {handled:false};diagnostic('PHOTO_UNAVAILABLE',{kind:payload?'list':'copy'});}}
  const prepared=buttons(token);let content={viewOnceMessage:{message:{messageContextInfo:{deviceListMetadata:{},deviceListMetadataVersion:2},interactiveMessage:{header,body:{text:String(body).slice(0,5000)},footer:{text:footer},nativeFlowMessage:{buttons:prepared,messageParamsJson:'{}'}}}}};
  const iphone=context?.etapa==='hub_menu'&&prepared.length===1&&prepared[0].name==='single_select'&&
   !!await d.get('SELECT 1 AS active FROM whatsapp_menu_compat WHERE phone=?',[phone]);
  if(iphone){
   const params=JSON.parse(prepared[0].buttonParamsJson);
   for(const section of params.sections)for(const row of section.rows){
    if(row.description===row.title)delete row.description;
   }
   const flow=content.viewOnceMessage.message.interactiveMessage.nativeFlowMessage;
   // Keep the same business metadata as Android, but use a direct interactive message.
   content={interactiveMessage:content.viewOnceMessage.message.interactiveMessage};
   flow.messageVersion=1;
   flow.buttons=[{name:'single_select',buttonParamsJson:JSON.stringify(params)}];
  }
  const kind=iphone?'ios_direct':prepared.map(b=>b.name).join(',');diagnostic('SENDING',{kind,image:header.hasMediaAttachment,session:String(session.id)});
  const envelope=sdk.generateWAMessageFromContent(destination,sdk.proto.Message.fromObject(content),{userJid:session.socket.user?.id});
  let stop=()=>{};
  if(iphone&&session.socket.ev?.on){
   const ev=session.socket.ev;
   const pending=new Promise(resolve=>{
    let timer,serverAccepted=false;
    const update=changes=>{
     for(const item of changes){
      if(item.key?.id!==envelope.key.id)continue;
      const status=item.update?.status;
      if(status===0){stop();resolve(0);break;}
      if(status>=3&&/:\d+@/.test(item.key.remoteJid||'')){
       diagnostic('IOS_LINKED_ACK',{status});continue;
      }
      if(status>=3){stop();resolve(status);break;}
      if(status===2)serverAccepted=true;
     }
    };
    stop=()=>{clearTimeout(timer);ev.off('messages.update',update);};
    ev.on('messages.update',update);
    timer=setTimeout(()=>{stop();resolve(serverAccepted?2:null);},1500);

   });
   let receipt;
   try{await session.socket.relayMessage(destination,envelope.message,relayOptions());receipt=await pending;}catch(_){stop();receipt=0;}
   diagnostic('IOS_ACK',{status:receipt});
   if(receipt===0){
    await d.run("UPDATE whatsapp_menu_cards SET state='failed' WHERE token=? AND state='ready'",[token]);
    return {handled:false};
   }
  }
  function relayOptions(){return {messageId:envelope.key.id,additionalNodes:[{tag:'biz',attrs:{},content:[{tag:'interactive',attrs:{type:'native_flow',v:'1'},content:[{tag:'native_flow',attrs:{name:'mixed',v:'9'}}]}]}]};}
  try{if(!iphone||!session.socket.ev?.on)await session.socket.relayMessage(destination,envelope.message,relayOptions());if(payload)await d.run("UPDATE whatsapp_menu_cards SET state='sent',message_id=? WHERE token=? AND state='ready'",[envelope.key.id,token]);diagnostic(iphone?'IOS_RELAY':'SENT',{kind,image:header.hasMediaAttachment,id:envelope.key.id,edit:false});return {handled:true,reference:{transport:'whatsapp',key:envelope.key,sessionId:session.id,sentAt:stamp},token};}
  catch(_){diagnostic('SEND_FAILED',{kind,image:header.hasMediaAttachment});if(payload)await d.run("UPDATE whatsapp_menu_cards SET state='failed',error='Envio não confirmado; texto usado como alternativa.' WHERE token=?",[token]);return {handled:false};}
 }
 async function list(phone,{body,options,context,page=0,imagePath=null,search=true}){if(!await enabled(phone)||!options?.length)return {handled:false};const presentation=await settings();if(presentation.listFormat!=='with_image'){if(imagePath&&presentation.listFormat==='separate'){try{const c=await d.connection(phone),to=c&&await d.resolve(phone,c.socket);if(c?.socket&&to)await c.socket.sendMessage(to,{image:fs.readFileSync(imagePath)});}catch(_){diagnostic('SEPARATE_BANNER_FAILED',{});}}imagePath=null;}const root=context?.etapa==='hub_menu',back=options.find(o=>o.command==='0'),choices=back?options.filter(o=>o!==back):options;const size=root?10:6,pages=Math.max(1,Math.ceil(choices.length/size));page=Math.max(0,Math.min(Number(page)||0,pages-1));const rows=choices.slice(page*size,(page+1)*size).map(o=>({...o}));if(page>0)rows.push({title:'⬅️ Página anterior',internal:'page',page:page-1});if(page<pages-1)rows.push({title:'Próxima página ➡️',internal:'page',page:page+1});if(search&&choices.length>6)rows.push({title:'🔎 Pesquisar nesta lista',internal:'search'});if(back)rows.push({...back});const payload={body,options,page,imagePath,search,rows};const result=await native(phone,body+(pages>1?`\n\nPágina ${page+1}/${pages}`:''),token=>[{name:'single_select',buttonParamsJson:JSON.stringify({title:'📋 Ver opções',sections:(()=>{const output=rows.map((r,i)=>({id:`cu_menu_${token}_${i}`,title:Array.from(r.title).slice(0,24).join(''),description:clean(r.description||r.title).slice(0,72)}));if(root&&rows.every((r,i)=>!i||rows[i-1].group!== 'Sua conta e atendimento'||r.group==='Sua conta e atendimento'))return ['Produtos e serviços','Sua conta e atendimento'].map(title=>({title,rows:output.filter((_,i)=>rows[i].group===title)})).filter(s=>s.rows.length);return [{title:'Escolha uma opção',rows:output}];})()})}],{context,payload,imagePath});if(!result.handled&&String(context?.etapa||'').startsWith('ui_'))await raw(phone,'Não foi possível exibir as opções. Digite menu texto para continuar pelo menu numérico.');return result;}
 const pendingMenus=new Map();
 function cancelMenu(phone){
  clearTimeout(pendingMenus.get(phone));
  pendingMenus.delete(phone);
 }
 async function main(phone,customer,items,context,cover=null){cancelMenu(phone);if(!await enabled(phone))return {handled:false};const c=await settings(),options=items.filter(x=>x.ativo).map(x=>({title:c.theme==='premium'&&d.defaultNames[x.id]===x.nome?LABELS[x.id]:`${x.emoji||''} ${x.nome}`.trim(),action:{kind:'hub',id:x.id},group:['conta','cancelamento','suporte'].includes(x.id)?'Sua conta e atendimento':'Produtos e serviços'}));
  const result=await list(phone,{body:`🔓 CENTRALUNLOCKER\n\nOlá, ${String(customer.nome||'Cliente').split(' ')[0]}! 👋\n💳 Saldo disponível: *${d.brl(customer.saldo||0)}*\n\n${options.map(o=>o.title).join('\n')}\n\nToque em *Ver opções* para escolher.\n\n🎁 *Ofertas, novidades e reposições*\nEntre no canal oficial do Telegram\nhttps://t.me/CentralUnlockerupdates`,options,context,imagePath:startImage(c.theme,cover),search:false});
  if(!await d.get('SELECT 1 AS active FROM whatsapp_menu_compat WHERE phone=?',[phone]))return result;
  if(result.handled){
   if(!result.token)return result;
   const timer=setTimeout(async()=>{
    try{
     const row=await d.get("SELECT state FROM whatsapp_menu_cards WHERE token=? AND phone=?",[result.token,phone]);
     if(row?.state!=='sent'||contextHash(await d.loadSession('wa:'+phone))!==contextHash(context))return;
     if(pendingMenus.get(phone)!==timer)return;
     await fallback();
    }catch(_){diagnostic('IOS_FALLBACK_FAILED',{});}
    finally{if(pendingMenus.get(phone)===timer)pendingMenus.delete(phone);}
   },8000);
   timer.unref?.();
   pendingMenus.set(phone,timer);
   return result;
  }
  return fallback();
  async function fallback(){
  const caption=['🔓 *CENTRALUNLOCKER*','Olá, '+String(customer.nome||'Cliente').split(' ')[0]+'! 👋','💳 Saldo: '+d.brl(customer.saldo||0),'',...options.map((o,i)=>(i+1)+'. '+o.title),'','Digite o número da opção desejada.','','🎁 *Ofertas, novidades e reposições*\nEntre no canal oficial do Telegram\nhttps://t.me/CentralUnlockerupdates'].join('\n');
  diagnostic('IOS_FALLBACK',{});
  try{
   const conn=await d.connection(phone),banner=startImage(c.theme,cover);
   if(conn?.socket&&banner&&c.listFormat!=='text_only'){
    const to=await d.resolve(phone,conn.socket);
    if(to){await conn.socket.sendMessage(to,{image:fs.readFileSync(banner),caption});return {handled:true};}
   }
  }catch(_){}
  return {handled:!!await raw(phone,caption)};
  }
 }
 async function text(phone,text,options={}){if(options.messageReference||!await enabled(phone))return {handled:false};const context=await d.loadSession('wa:'+phone);if(!knownStage(context?.etapa)||context.etapa==='hub_menu')return {handled:false};let menu=parseTextMenu(text);
  if(['servico_oferta','premium_product','cancelamento_confirmar','confirmacao_servico'].includes(context.etapa)){const marker=context.etapa==='servico_oferta'?'1️⃣ 🛒 COMPRAR AGORA':context.etapa==='premium_product'?(String(text).includes('1️⃣ Comprar')?'1️⃣ Comprar':'0️⃣ Voltar'):context.etapa==='cancelamento_confirmar'?'Deseja cancelar':'1️⃣ ✅ CONFIRMAR';const index=String(text).lastIndexOf(marker);if(index<0)return {handled:false};const tail=parseTextMenu(String(text).slice(index));menu={body:String(text).slice(0,index)+tail.body,options:tail.options};}
  if(!menu.options.length)return {handled:false};const c=await settings();if(c.theme==='premium'){if(context.etapa==='conta_menu'){menu.body=menu.body.replace('MINHA CONTA','CARTEIRA E PEDIDOS');const titles={'1':'Saldo e cadastro','2':'Adicionar saldo','3':'Meus pedidos','4':'CPF/CNPJ do Pix'};menu.options=menu.options.map(o=>({...o,title:titles[o.command]||o.title}));}if(context.etapa==='premium_list')menu.body=menu.body.replace(/Assinaturas Premium/gi,'Assinaturas digitais');if(context.etapa==='hero_central_menu')menu.body=menu.body.replace('CENTRAL WHATSAPP SMS','NÚMEROS WHATSAPP');if(context.etapa==='pix_cadastro_menu')menu.body=menu.body.replace(/Cadastrar PIX/gi,'CPF/CNPJ do Pix');}
  if(context.etapa==='esim_confirmar')menu.options.push({title:'📦 Alterar quantidade',action:{kind:'esim_quantity'}});
  if(context.etapa==='hero_paises'&&d.countries){const countries=await d.countries(phone,context);menu.options=countries.map(r=>({title:r.name,description:r.description,action:{kind:'hero_country',country:String(r.country),service:context.heroApp||'wa'}}));menu.options.push({title:'⬅️ Voltar aos aplicativos',command:'0'});}
  return list(phone,{...menu,context,imagePath:options.imagePath||(['hero_central_menu','servicos_desbloqueios','premium_list','esim_escolha','consulta_privada_categorias'].includes(context.etapa)?image(c.theme):null)});
 }
 async function copyPix(phone,code){try{if(!await pixEnabled(phone))return false;code=String(code||'').replace(/[\r\n\t]/g,'').trim();if(!code||code.length>2048)return false;const r=await native(phone,'📋 Pix copia e cola\n\nToque no botão para copiar o código completo.\nPagamento ainda depende da confirmação do provedor.',()=>[{name:'cta_copy',buttonParamsJson:JSON.stringify({display_text:'📋 Copiar Pix',copy_code:code})}]);return r.handled;}catch(_){return false;}}

 const pixCards=require('./whatsapp-pix-card').createPixCard({
  ...d,now,enabled:pixEnabled,settings,init,diagnostic,
  sendNative:(phone,body,code,imageBuffer,_edit,paymentId)=>native(phone,body,()=>[{name:'cta_copy',buttonParamsJson:JSON.stringify({display_text:'📋 Copiar Pix',copy_code:code})},
    ...(paymentId&&/^[a-zA-Z0-9_-]{1,50}$/.test(paymentId)?[{name:'quick_reply',buttonParamsJson:JSON.stringify({display_text:'🔎 Já paguei',id:'pix_check_'+paymentId})}]:[])
  ],{imageBuffer,footer:'A confirmação do pagamento é automática.'})
 });
 async function consume({phone,text,sessionId}){
  cancelMenu(phone);
  const mode=String(text||'').trim().toLowerCase();
  if((mode==='menu iphone'||mode==='menu android')&&(await settings()).mode!=='off'){
   await init();
   await d.run(mode==='menu iphone'?'INSERT OR IGNORE INTO whatsapp_menu_compat(phone) VALUES(?)':'DELETE FROM whatsapp_menu_compat WHERE phone=?',[phone]);
   await d.run('DELETE FROM whatsapp_menu_search WHERE phone=?',[phone]);
   return {handled:false,command:'menu'};
  }
  const match=String(text||'').match(NATIVE);if(!match&&!await enabled(phone))return {handled:false};await init();
  if(match){const row=await d.get('SELECT * FROM whatsapp_menu_cards WHERE token=?',[match[1]]);const current=await d.loadSession('wa:'+phone);if(!row||!d.sameNumber(phone,row.phone)||(sessionId!=null&&String(sessionId)!==row.session_id))return {handled:true};if(row.state==='used')return {handled:true};if(!await enabled(phone)||row.expires_ms<now()||!['sent','ready'].includes(row.state)||row.context_hash!==contextHash(current)){await raw(phone,'Esta opção não está mais disponível. Digite menu para atualizar.');return {handled:true};}const payload=JSON.parse(row.payload),selected=payload.rows[Number(match[2])];if(!selected)return {handled:true};const claim=await d.run("UPDATE whatsapp_menu_cards SET state='used' WHERE token=? AND state IN ('sent','ready')",[row.token]);if(!claim.changes)return {handled:true};
   if(selected.internal==='page'){await list(phone,{...payload,context:current,page:selected.page});return {handled:true};}
   if(selected.internal==='search'){await d.run('INSERT OR REPLACE INTO whatsapp_menu_search VALUES(?,?,?)',[phone,row.token,now()]);await raw(phone,'🔎 Digite o nome que procura nesta lista.\n0 para voltar.');return {handled:true};}
   return {handled:false,command:selected.command,action:selected.action};
  }
  const pending=await d.get('SELECT * FROM whatsapp_menu_search WHERE phone=?',[phone]);if(!pending)return {handled:false};if(/^(menu|menu texto)$/i.test(String(text).trim())){await d.run('DELETE FROM whatsapp_menu_search WHERE phone=?',[phone]);return {handled:false};}const row=await d.get('SELECT * FROM whatsapp_menu_cards WHERE token=?',[pending.token]),current=await d.loadSession('wa:'+phone);if(!row||row.expires_ms<now()||row.context_hash!==contextHash(current)||!await enabled(phone)){await d.run('DELETE FROM whatsapp_menu_search WHERE phone=?',[phone]);return {handled:false};}const payload=JSON.parse(row.payload),options=String(text).trim()==='0'?payload.options:payload.options.filter(o=>fold(o.title+' '+(o.description||'')).includes(fold(text)));if(!options.length){await raw(phone,'Nenhum resultado. Digite outro nome ou 0 para voltar.');return {handled:true};}await d.run('DELETE FROM whatsapp_menu_search WHERE phone=?',[phone]);await list(phone,{...payload,options,context:current,page:0});return {handled:true};
 }
 async function explicit(phone,text){const context=await d.loadSession('wa:'+phone),m=parseTextMenu(text);return list(phone,{...m,context});}
 async function history(phone,customer,type=null,page=0){if(!await enabled(phone))return false;const stage={etapa:'ui_history',historyType:type,historyPage:page};await d.saveSession('wa:'+phone,stage);const context=await d.loadSession('wa:'+phone);
  if(!type){await list(phone,{body:'📦 MEUS PEDIDOS\n\nEscolha uma categoria:',context,options:[{title:'Serviços',action:{kind:'history',type:'services'}},{title:'eSIMs',action:{kind:'history',type:'esim'}},{title:'Números e SMS',action:{kind:'history',type:'hero'}},{title:'Assinaturas digitais',action:{kind:'history',type:'premium'}},{title:'⬅️ Carteira e pedidos',action:{kind:'account'}}],search:false});return true;}
  if(type==='hero'){await d.openHeroOrders('wa:'+phone);return true;}
  const clause=type==='esim'?"p.servico_nome LIKE 'eSIM %'":type==='premium'?"s.api_provider='GGSOMA'":"p.servico_nome NOT LIKE 'eSIM %' AND COALESCE(s.api_provider,'')!='GGSOMA'";
  const orders=await d.all(`SELECT p.id,p.servico_nome,p.status,p.valor FROM pedidos p LEFT JOIN servicos_catalogo s ON s.id=p.servico_id WHERE p.revenda_id=? AND ${clause} ORDER BY p.id DESC LIMIT 200`,[customer.id]);
  await list(phone,{body:'📦 MEUS PEDIDOS\n\n'+(orders.length?'Escolha o pedido para ver os detalhes.':'Nenhum pedido nesta categoria.'),context,page,options:[...orders.map(o=>({title:'Pedido #'+o.id,description:o.servico_nome+' • '+o.status,action:{kind:'order',id:o.id}})),{title:'⬅️ Categorias de pedidos',action:{kind:'history'}}]});return true;
 }
 async function order(phone,customer,id){const order=await d.get('SELECT p.*,s.api_provider FROM pedidos p LEFT JOIN servicos_catalogo s ON s.id=p.servico_id WHERE p.id=? AND p.revenda_id=?',[Number(id),customer.id]);if(!order){await raw(phone,'Pedido não encontrado.');return;}
  await d.saveSession('wa:'+phone,{etapa:'ui_order',orderId:order.id});const context=await d.loadSession('wa:'+phone);
  const text=`📦 PEDIDO #${order.id}\n\n${order.servico_nome}\n📍 ${order.status}\n💰 ${d.brl(order.valor)}${order.entrada_valor?'\n'+(order.entrada_label||'Dados')+': '+order.entrada_valor:''}${order.estornado?'\nCrédito devolvido conforme registro da carteira.':''}`;
  if(order.status==='FINALIZADO'&&d.delivery)await d.delivery(phone,customer,order);
  const options=[{title:'⬅️ Meus pedidos',action:{kind:'history'}},{title:'👨‍💻 Atendimento',action:{kind:'support'}}];await list(phone,{body:text,options,context,search:false});
 }
 async function cancellation(phone,customer,type=null){
  await d.saveSession('wa:'+phone,{etapa:'ui_cancel',type});const context=await d.loadSession('wa:'+phone);let options;
  if(!type)options=[{title:'Serviços por IMEI',action:{kind:'cancel_list',type:'services'}},{title:'Números WhatsApp',action:{kind:'cancel_list',type:'hero'}},{title:'⬅️ Menu principal',action:{kind:'home'}}];
  else if(type==='services'){
   const rows=await d.all("SELECT p.id,p.servico_nome,p.imei FROM pedidos p WHERE p.revenda_id=? AND UPPER(p.status)='PENDENTE' AND p.imei IS NOT NULL AND EXISTS(SELECT 1 FROM servicos_catalogo s WHERE s.cancelamento_permitido=1 AND (s.id=p.servico_id OR lower(trim(s.nome))=lower(trim(p.servico_nome)))) ORDER BY p.id DESC LIMIT 100",[customer.id]);options=rows.map(r=>({title:'Pedido #'+r.id,description:r.servico_nome+' • '+r.imei,action:{kind:'cancel_service',id:r.id}}));
  }else{
   if(d.heroReady)await d.heroReady();const rows=await d.all("SELECT * FROM hero_sms_orders WHERE customer_jid=? AND status='number_received' AND sms_received=0 AND sms_code IS NULL ORDER BY id DESC LIMIT 100",['wa:'+phone]);options=rows.filter(r=>d.heroCanCancel(r)).map(r=>({title:'Pedido #'+r.id,description:r.phone?'+'+r.phone:'Número WhatsApp',action:{kind:'cancel_hero',id:r.id}}));
  }
  if(type)options.push({title:'⬅️ Tipos de cancelamento',action:{kind:'cancel_list'}});
  await list(phone,{body:'↩️ SOLICITAR CANCELAMENTO\n\n'+(options.length>1?'Escolha o pedido ou o tipo. As condições serão conferidas novamente antes da confirmação.':'Nenhum pedido disponível para cancelamento nesta categoria.'),options,context});
 }
 function mount(app,page){const wrap=f=>async(req,res)=>{try{await init();await f(req,res);}catch(e){res.status(400).send(page('Modelos de menu',`<p>${d.html(e.message)}</p><a href="/admin/menu-whatsapp/modelos">Voltar</a>`));}};
  const home='/admin/menu-whatsapp/modelos', endpoint=home+'/banner-inicial';
  const upload=require('multer')({limits:{fileSize:5*1024*1024,files:1,fields:2,parts:4}}).single('banner');
  app.get(endpoint,wrap(async(req,res)=>{
   res.set('Cache-Control','no-store');
   const file=startImage((await settings()).theme,await d.getConfig("menu_principal_foto",""));
   if(!file)return res.status(404).end();
   res.sendFile(path.resolve(file));
  }));
  app.post(endpoint,wrap(async(req,res)=>{
   await new Promise((resolve,reject)=>upload(req,res,err=>err?reject(Error('Envie uma imagem de até 5 MB.')):resolve()));
   if(req.body?._token!==csrf)throw Error('Reabra a página antes de salvar.');
   if(req.body.action==='restore'){
    await fs.promises.rm(bannerFile,{force:true});
   }else{
    if(!req.file?.buffer)throw Error('Selecione uma imagem.');
    let data;
    try{
     const picture=require('sharp')(req.file.buffer,{limitInputPixels:25000000});
     const meta=await picture.metadata();
     if(!['png','jpeg','webp'].includes(meta.format)||meta.pages>1)throw Error();
     data=await picture.rotate().resize({width:1920,height:1920,fit:'inside',withoutEnlargement:true})
       .flatten({background:'#ffffff'}).jpeg({quality:90}).toBuffer();
    }catch{throw Error('Use JPG, PNG ou WebP estático de até 25 megapixels.');}
    const temp=bannerFile+'.'+crypto.randomBytes(12).toString('hex');
    try{
     await fs.promises.writeFile(temp,data,{flag:'wx'});
     await fs.promises.rename(temp,bannerFile);
    }finally{await fs.promises.rm(temp,{force:true});}
   }
   res.redirect(303,home+'#banner-inicial');
  }));
  app.post(home+'/esim',wrap(async(req,res)=>{
   const {model,_token}=req.body||{};
   if(_token!==csrf||typeof model!=='string'||!Object.hasOwn(esimModels.models,model))throw Error('Reabra a página e escolha um modelo válido.');
   await d.setConfig(esimModels.key,model);
   res.redirect(home+'#esim');
  }));
  app.get('/admin/menu-whatsapp/modelos',wrap(async(req,res)=>{const c=await settings();res.send(page('Modelos de menu',`<h1>🎨 Modelos do menu WhatsApp</h1>
${esimModels.form(await esimModels.current(d.getConfig),csrf,d.html)}
<section class="card" id="banner-inicial">
<h2>Banner do menu inicial</h2>
<p>${fs.existsSync(bannerFile)?'Imagem personalizada para os quatro estilos':'Usando a foto do menu principal'}</p>
<img style="width:100%;max-width:580px;display:block;border-radius:12px" src="${endpoint}" alt="Banner atual do menu inicial">
<p>JPG, PNG ou WebP de até 5 MB. A imagem aparece apenas no menu visual com banner. Os submenus mantêm o estilo escolhido.</p>
${c.mode==='off'||c.listFormat==='text_only'?'<p><strong>O banner está oculto.</strong> Para exibir, escolha Teste ou Ativado e um formato com banner abaixo.</p>':''}
<form method="post" action="${endpoint}" enctype="multipart/form-data">
<input type="hidden" name="_token" value="${csrf}">
<label>Escolher imagem<input required type="file" name="banner" accept="image/jpeg,image/png,image/webp"></label>
<button class="btn green">Salvar banner</button></form>
${fs.existsSync(bannerFile)?`<form method="post" action="${endpoint}" enctype="multipart/form-data"><input type="hidden" name="_token" value="${csrf}"><input type="hidden" name="action" value="restore"><button class="btn">Voltar à foto do menu principal</button></form>`:''}
</section><h2>Ativação e estilos</h2><p>Desativado é o padrão. Teste primeiro no seu número. Este teste usa sua conta real: confirmar compras segue as regras normais de cobrança. A demonstração sem compras continua disponível separadamente.</p><form method="post"><input type="hidden" name="_token" value="${csrf}"><label>Funcionamento</label><select name="mode">${[['off','Desativado — menu atual'],['test','Teste — somente o número informado'],['all','Ativado — todos os clientes']].map(([k,v])=>`<option value="${k}" ${c.mode===k?'selected':''}>${v}</option>`).join('')}</select><label>Seu telefone de teste com DDI e DDD</label><input name="phone" value="${d.html(c.phone)}"><h2>Escolha o estilo</h2><p>Com o menu desativado, o estilo fica salvo para depois. Para exibir a arte, escolha um formato com banner.</p>
<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr));gap:12px">
${Object.entries(THEMES).map(([k,v])=>`<label class="card" style="cursor:pointer;display:block"><input type="radio" name="theme" value="${k}" style="width:auto" ${c.theme===k?'checked':''}> <strong>${v}</strong><img alt="Banner ${v}" src="/admin/menu-whatsapp/modelos/${k}/banner" style="display:block;width:100%;margin-top:10px;border-radius:12px"></label>`).join('')}
</div><label>Formato da lista — teste iPhone</label><select name="listFormat">${[['with_image','Banner junto da lista (anterior)'],['text_only','Lista sem imagem — testar no iPhone'],['separate','Banner separado + lista sem imagem']].map(([k,v])=>`<option value="${k}" ${c.listFormat===k?'selected':''}>${v}</option>`).join('')}</select><h2>Pix independente do menu</h2><p>O menu principal pode ficar desativado (texto atual) e o Pix com botão continuar ativo. Não é necessário ativar listas.</p><label>Ativação do Pix com botão</label><select name="pixMode">${[['off','Desativado'],['test','Teste — somente o telefone Pix'],['all','Ativo — todos os clientes']].map(([k,v])=>`<option value="${k}" ${c.pixMode===k?'selected':''}>${v}</option>`).join('')}</select><label>Telefone de teste do Pix com DDI e DDD</label><input name="pixPhone" value="${d.html(c.pixPhone)}"><label>Apresentação do Pix</label><select name="pixFormat">${[['legacy','Formato anterior'],['compact','Cartão único com QR, código e Copiar Pix — experimental']].map(([k,v])=>`<option value="${k}" ${c.pixFormat===k?'selected':''}>${v}</option>`).join('')}</select><p>Imagem nativa fica acima do texto. Compatibilidade e edição do cartão precisam ser conferidas no celular. Status de entrega não comprova exibição.</p><button class="btn green">Salvar escolha</button></form><p>Salvar não envia mensagens. No telefone escolhido, envie menu ao bot para começar. Para receber a versão numérica, digite menu texto.</p><a href="/admin/menu-whatsapp">Editar nomes e ordem</a> · <a href="/admin/menu-whatsapp/testes">Demonstração sem compras</a>`));}));
  app.post('/admin/menu-whatsapp/modelos',wrap(async(req,res)=>{if(req.body._token!==csrf)throw Error('Reabra a página antes de salvar.');await save(req.body);res.redirect('/admin/menu-whatsapp/modelos');}));
  app.get('/admin/menu-whatsapp/modelos/:theme/banner',wrap(async(req,res)=>{if(!Object.hasOwn(THEMES,req.params.theme))return res.status(404).end();const file=image(req.params.theme);if(!file)return res.status(404).end();res.sendFile(path.resolve(file));}));
 }
 return {init,settings,enabled,pixEnabled,save,preferText,main,text,copyPix,pixBegin:pixCards.begin,pixReady:pixCards.ready,pixUpdate:pixCards.update,pixEndProgress:pixCards.endProgress,pixReference:pixCards.reference,pixLinkOrder:pixCards.linkOrder,pixDeliverOrder:pixCards.deliverOrder,consume,list,explicit,history,order,cancellation,mount};
}
module.exports={createWhatsAppMenu,replyId,parseTextMenu,contextHash,knownStage,KEY,THEMES,LABELS};
