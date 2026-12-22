'use strict';
const crypto=require('crypto');
const path=require('path');
const fs=require('fs');

// Assinaturas Premium is now only a storefront for products enabled from GGSOMA.
// There is no local/manual stock and no customer broadcast when a product is enabled.
module.exports=function createPremium(d){
 const {run,get,all}=d;
 const descriptionFlights=new Map();
 async function init(){
  // Disable legacy PREMIUM catalog entries. Data is kept for audit/history; nothing is deleted.
  await run("UPDATE servicos_catalogo SET ativo=0 WHERE api_provider='PREMIUM'");
  await run(`CREATE TABLE IF NOT EXISTS premium_translation_cache(source TEXT PRIMARY KEY, translated TEXT NOT NULL, updated_at TEXT NOT NULL)`);
 }
 async function products(activeOnly=false){
  const rows=await all(`SELECT 'GGSOMA' api_provider,g.slug,g.catalogo_id,g.json,g.present,g.custom_title,g.custom_description,g.image_path,s.id,s.nome,s.preco_padrao,s.descricao,s.ativo,s.api_cost,s.api_service_id
              FROM ggsoma_products g JOIN servicos_catalogo s ON s.id=g.catalogo_id
              WHERE s.api_provider='GGSOMA' ${activeOnly?'AND s.ativo=1 AND g.present=1':''}
              ORDER BY s.nome COLLATE NOCASE`);
  if(!d.renqis)return rows;const ren=await all(`SELECT 'RENQIS' api_provider,g.slug,g.catalogo_id,g.json,g.present,g.custom_title,g.custom_description,g.image_path,s.id,s.nome,s.preco_padrao,s.descricao,s.ativo,s.api_cost,s.api_service_id FROM renqis_products g JOIN servicos_catalogo s ON s.id=g.catalogo_id WHERE s.api_provider='RENQIS' ${activeOnly?'AND s.ativo=1 AND g.present=1':''}`);return [...(activeOnly&&await d.getConfig('ggsoma_enabled','0')!=='1'?[]:rows),...(activeOnly&&await d.getConfig('renqis_enabled','0')!=='1'?[]:ren)];
 }
 async function product(id){
  const row=await get(`SELECT 'GGSOMA' api_provider,g.slug,g.catalogo_id,g.json,g.present,g.custom_title,g.custom_description,g.image_path,s.id,s.nome,s.preco_padrao,s.descricao,s.ativo,s.api_cost,s.api_service_id
              FROM ggsoma_products g JOIN servicos_catalogo s ON s.id=g.catalogo_id
              WHERE s.api_provider='GGSOMA' AND s.id=?`,[id]);
  if(row||!d.renqis)return row;return get(`SELECT 'RENQIS' api_provider,g.slug,g.catalogo_id,g.json,g.present,g.custom_title,g.custom_description,g.image_path,s.id,s.nome,s.preco_padrao,s.descricao,s.ativo,s.api_cost,s.api_service_id FROM renqis_products g JOIN servicos_catalogo s ON s.id=g.catalogo_id WHERE s.api_provider='RENQIS' AND s.id=?`,[id]);
 }
 function meta(p){try{return JSON.parse(p.json||'{}')}catch(_){return {}}}
 function builtinImage(p){
  const name=String(p?.custom_title||meta(p)?.name||p?.nome||p?.slug||'').toLowerCase();
  const rules=[
   ['adobe','adobe'],['airtable','airtable'],['prime video','prime'],['amazon prime','prime'],['arize','arize'],
   ['canva','canva'],['capcut','capcut'],['chatprd','chatprd'],['chatgpt','chatgpt'],['coursera','coursera'],
   ['crunchyroll','crunchyroll'],['cursor','cursor'],['descript','descript'],['duolingo','duolingo'],
   ['elevenlabs','elevenlabs'],['figma','figma'],['framer','framer'],['gemini','gemini'],['google ai','gemini'],
   ['granola','granola'],['gumloop','gumloop'],['higgsfield','higgsfield'],['ilovepdf','ilovepdf'],
   ['intercom','intercom'],['jam ','jam'],['linear','linear'],['lovable','lovable'],['magic patterns','magicpatterns'],
   ['manus','manus'],['microsoft 365','microsoft365'],['mobbin','mobbin'],['n8n','n8n'],['nord vpn','nordvpn'],
   ['nordvpn','nordvpn'],['notion','notion'],['pangram','pangram'],['posthog','posthog'],['proton','proton'],
   ['railway','railway'],['replit','replit'],['runway','runway'],['supergrok','supergrok'],['grok','supergrok'],
   ['telegram','telegram'],['wispr','wispr'],['youtube','youtube']
  ];
  let key='premium';for(const [term,k] of rules){if(name.includes(term)){key=k;break;}}
  const f=path.join(__dirname,'assets','premium',key+'.jpg');return fs.existsSync(f)?f:'';
 }
 function productImage(p){const custom=String(p?.image_path||'').trim();return custom&&fs.existsSync(custom)?custom:builtinImage(p);}
 function stock(p){const m=meta(p);return Number(m.stock?.count||0)}
 function deliveryLabel(p){const t=String(meta(p).deliveryType||'').toUpperCase();return t==='LINK'?'Link automático':t==='COUPON'?'Código automático':t==='READY_ACCOUNT'?'Conta automática':'Entrega digital'}
 function durationLabel(p){
  const days=Number(meta(p).durationDays||0);
  if(!days)return '';
  if(days%30===0)return `${days/30} ${days/30===1?'mês':'meses'}`;
  return `${days} ${days===1?'dia':'dias'}`;
 }
 function cleanCustomerText(value){
  return String(value||'').replace(/<br\s*\/?\s*>|<\/(?:p|div|li)>/gi,'\n').replace(/<[^>]*>/g,'').replace(/&amp;/gi,'&').replace(/&nbsp;/gi,' ').replace(/&quot;/gi,'"').replace(/&#39;/g,"'").replace(/\b(?:GGSOMA|RENQIS)\b(?!\.)/gi,'').replace(/\r/g,'').replace(/\n{3,}/g,'\n\n').trim();
 }
 function apiText(m){return cleanCustomerText(require('./premium-description').descriptionOf(m));}
 function customerTitle(p){
  const m=meta(p);let name=String(p.custom_title||m.name||p.nome||'Produto').trim();
  if(p.custom_title)return cleanCustomerText(name);
  name=name.replace(/^\s*(?:link\s+to\s+receive|receive|get)\s+/i,'').trim();
  name=name.replace(/\b(\d+)\s*months?\b/ig,(_,n)=>`${n} ${Number(n)===1?'Mês':'Meses'}`);
  name=name.replace(/\b(\d+)\s*days?\b/ig,(_,n)=>`${n} ${Number(n)===1?'Dia':'Dias'}`);
  const duration=durationLabel(p);
  if(duration&&!name.toLowerCase().includes(duration.toLowerCase()))name+=` — ${duration}`;
  return name;
 }
 function looksEnglish(text){
  const t=String(text||'').toLowerCase();
  if(!t)return false;
  const en=(t.match(/\b(the|and|with|you|your|can|add|storage|cloud|months?|days?|no|card|required|works?|country|warranty|link|account|family|private|shared|receive|important|after|purchase|within|hours?)\b/g)||[]).length;
  const pt=(t.match(/\b(o|a|e|com|você|seu|sua|pode|armazenamento|nuvem|meses?|dias?|cartão|funciona|país|garantia|link|conta|família|privado|compartilhado|recebe|importante|após|compra|horas?)\b/g)||[]).length;
  return en>=2 && en>pt;
 }
 async function translateToPortuguese(raw){
  raw=cleanCustomerText(raw);if(!raw||!looksEnglish(raw))return raw;
  const cached=await get('SELECT translated FROM premium_translation_cache WHERE source=?',[raw]);if(cached?.translated)return cached.translated;
  try{
   // Translation is presentation-only. If the service is unavailable, the original API text is kept.
   const r=await d.axios.get('https://translate.googleapis.com/translate_a/single',{params:{client:'gtx',sl:'auto',tl:'pt',dt:'t',q:raw},timeout:7000});
   const translated=cleanCustomerText((r.data?.[0]||[]).map(x=>Array.isArray(x)?x[0]:'').join(''));
   if(translated){await run(`INSERT INTO premium_translation_cache(source,translated,updated_at) VALUES(?,?,datetime('now')) ON CONFLICT(source) DO UPDATE SET translated=excluded.translated,updated_at=excluded.updated_at`,[raw,translated]);return translated;}
  }catch(_){ }
  return raw;
 }
 async function customerDescription(p){
  if(String(p.custom_description||'').trim())return cleanCustomerText(p.custom_description);
  let raw=apiText(meta(p));
  const adapter=p.api_provider==='RENQIS'?d.renqis:p.api_provider==='GGSOMA'?d.ggsoma:null,slug=String(p.api_service_id||p.slug||'');
  if(adapter?.readProduct&&slug){
   const key=p.api_provider+':'+slug;let work=descriptionFlights.get(key);
   if(!work){work=Promise.resolve().then(()=>adapter.readProduct(slug));descriptionFlights.set(key,work);work.finally(()=>{if(descriptionFlights.get(key)===work)descriptionFlights.delete(key);}).catch(()=>{});}
   try{const detail=await work;if(detail&&typeof detail==='object'&&String(detail.slug??slug)===slug){const fresh=apiText(detail);if(fresh)raw=fresh;}}
   catch(_){/* Keep only this product's saved description when supplier GET is unavailable. */}
  }
  return translateToPortuguese(raw);
 }

 async function card(p,client){
  const price=p._frozenPrice??await d.precoDaRevenda(client.id,p.id),qty=stock(p),description=await customerDescription(p);
  const title=customerTitle(p);
  let text=`⭐ *${title}*\n\n💰 *${d.brl(price)}* • 📦 *${qty} ${qty===1?'disponível':'disponíveis'}*\n⚡ *Entrega instantânea — ${deliveryLabel(p)}*`;
  if(description)text+=`\n\n📝 *Descrição*\n${description}`;
  return text;
 }
 async function list(from,client,telegram=false){
  if(catalogs)return catalogs.screen(from,client);
  const rows=await products(true);await d.salvarSessaoPedido(from,{etapa:'premium_list',ids:rows.map(x=>x.id)});
  if(telegram)return d.bot().sendMessage(d.tgId(from),'⭐ Assinaturas Premium\n\nEscolha um produto:',{reply_markup:{inline_keyboard:[...rows.map(p=>[{text:`${customerTitle(p)} · ${stock(p)>0?'Disponível':'Esgotado'}`,callback_data:'prem_show_'+p.id}]),[{text:'⬅️ Voltar',callback_data:'menu_voltar'}]]}});
  let text='⭐ *Assinaturas Premium*\n\n';
  for(let i=0;i<rows.length;i++){const p=rows[i];text+=`${i+1}️⃣ ${customerTitle(p)}\n💰 ${d.brl(await d.precoDaRevenda(client.id,p.id))} · 📦 ${stock(p)} disponíveis\n\n`;}
  await d.enviarTexto(from,text+(rows.length?'':'Nenhum produto ativado no momento.\n\n')+'0️⃣ Voltar');
 }
 async function show(from,client,id,telegram=false){
  const p=await product(id);if(!p?.ativo||!p.present){await d.enviarTexto(from,'Produto indisponível.');return;}
  if(d.getConfig&&await d.getConfig(p.api_provider==='RENQIS'?'renqis_enabled':'ggsoma_enabled','0')!=='1')return d.enviarTexto(from,'Catálogo indisponível.');
  const token=crypto.randomUUID();if(p.api_provider==='RENQIS')p._frozenPrice=await d.renqis.quote(client,p,from,token);
  else if(d.offers)p._frozenPrice=await d.offers.quote(client.id,'premium_'+p.id,token,await d.precoDaRevenda(client.id,p.id));
  await d.salvarSessaoPedido(from,{etapa:'premium_product',productId:p.id,token});const text=await card(p,client),available=stock(p)>0;
  if(telegram){const image=productImage(p),buttons=[...(available?[[{text:'🛒 Confirmar compra',callback_data:`prem_buy_${p.id}_${token}`}],...(p.api_provider==='RENQIS'?[[{text:'💠 Pagar com Pix',callback_data:`prem_pix_${p.id}_${token}`}]]:[])]:[]),[{text:'⬅️ Voltar',callback_data:'menu_premium'}]],plain=text.replace(/\*/g,'');if(image&&plain.length<=1024)return d.bot().sendPhoto(d.tgId(from),fs.createReadStream(image),{caption:plain,reply_markup:{inline_keyboard:buttons}});if(image)await d.enviarImagem(from,image,'');const parts=require('./consultavip-tech').chunks(plain);let sent;for(let i=0;i<parts.length;i++)sent=await d.bot().sendMessage(d.tgId(from),parts[i],{reply_markup:{inline_keyboard:i===parts.length-1?buttons:[]}});return sent;}
  const image=productImage(p);if(d.visual&&await d.visual(from,text+(available?(p.api_provider==='RENQIS'?'\n\n1️⃣ Confirmar compra\n2️⃣ Pagar com Pix\n0️⃣ Voltar':'\n\n1️⃣ Comprar\n0️⃣ Voltar'):'\n\n⛔ Esgotado\n0️⃣ Voltar'),image))return;
  if(image)await d.enviarImagem(from,image,'');
  await d.enviarTexto(from,text+(available?(p.api_provider==='RENQIS'?'\n\n1️⃣ Confirmar compra\n2️⃣ Pagar com Pix\n0️⃣ Voltar':'\n\n1️⃣ Comprar\n0️⃣ Voltar'):'\n\n⛔ Esgotado\n0️⃣ Voltar'));
 }
 async function confirm(from,client,id,token){
  await d.apagarSessaoPedido(from);const p=await product(id);if(!p?.ativo||!p.present)return d.enviarTexto(from,'Produto indisponível.');
  try{await (p.api_provider==='RENQIS'?d.renqis:d.ggsoma).purchase(client,p,from,token);}catch(e){
   const error=String(e.message||e);if(error.includes('_CUSTOMER_BALANCE')){
    const regular=await d.precoDaRevenda(client.id,p.id);
    const total=p.api_provider==='RENQIS'?await d.renqis.quotePrice(token,client.id,p.id):d.offers?await d.offers.claim(token,client.id,'premium_'+p.id,regular):regular;await d.salvarSessaoPedido(from,{etapa:'saldo_insuficiente_servico',servicoId:p.id,entradas:['Assinatura Premium'],totalPedido:total,ggsomaToken:token});
    await d.enviarTexto(from,d.textoSaldoInsuficiente(client,total,p.nome,['Assinatura Premium']));
   }else await d.enviarTexto(from,error,{telegramMarkup:{inline_keyboard:[[{text:'⬅️ Produtos',callback_data:'menu_premium'},{text:'🏠 Menu principal',callback_data:'menu_voltar'}]]}});
  }
 }
 async function waMessage(from,client,sess,text){
  if(catalogs&&await catalogs.message(from,client,sess,text))return true;
  if(sess?.etapa==='premium_list'){if(text==='0'){await d.apagarSessaoPedido(from);await d.voltarWhatsApp(from,client);return true;}const id=sess.ids?.[Number(text)-1];if(id)await show(from,client,id);else await d.enviarTexto(from,'Escolha um produto pelo número ou 0 para voltar.');return true;}
  if(sess?.etapa==='premium_product'){if(text==='0')await list(from,client);else if(text==='1')await confirm(from,client,sess.productId,sess.token);else if(text==='2'&&d.renqis)await pix(from,client,sess.productId,sess.token);else await d.enviarTexto(from,'Digite 1 para comprar ou 0 para voltar.');return true;}return false;
 }
 async function pix(from,client,id,token){const p=await product(id),ss=await d.carregarSessaoPedido(from);if(!p||p.api_provider!=='RENQIS'||ss?.productId!==id||ss.token!==token)return d.enviarTexto(from,'Oferta expirada. Abra o produto novamente.');const price=await d.renqis.quotePrice(token,client.id,id);const wallet=await get('SELECT saldo FROM revendas WHERE id=?',[client.id]);const debt=Math.max(0,-Number(wallet?.saldo||0));return d.startPayment(from,{tipo_pix:'SERVICO',servicoId:id,entradas:['Compra digital'],totalPedido:price,valor_pix:Math.round((price+debt)*100)/100,saldo_usado:-debt,ggsomaToken:token},client,m=>d.enviarTexto(from,m));}
 async function clientCallback(from,client,data){
  const delivery=data.match(/^prem_delivery_(\d+)$/);if(delivery){const o=await get("SELECT p.*,s.api_provider FROM pedidos p JOIN servicos_catalogo s ON s.id=p.servico_id WHERE p.id=? AND p.revenda_id=? AND p.status='FINALIZADO'",[Number(delivery[1]),client.id]);if(!o||!['GGSOMA','RENQIS'].includes(o.api_provider)){await d.enviarTexto(from,'Pedido indisponível.');return true;}const provider=o.api_provider==='RENQIS'?d.renqis:d.ggsoma,table=o.api_provider==='RENQIS'?'renqis_orders':'ggsoma_orders',receipt=await get('SELECT delivery_enc FROM '+table+" WHERE pedido_id=? AND state='COMPLETED'",[o.id]);if(receipt?.delivery_enc)await d.enviarTexto(from,'📦 Pedido #'+o.id+'\n\n'+provider.decrypt(receipt.delivery_enc),{telegramMarkup:{inline_keyboard:[[{text:'📦 Meus pedidos',callback_data:'menu_historico'},{text:'🏠 Menu',callback_data:'menu_voltar'}]]}});return true;}
  if(catalogs&&await catalogs.action(from,client,data))return true;
  if(data==='menu_premium'){await list(from,client,true);return true;}
  const pm=data.match(/^prem_pix_(\d+)_([a-f0-9-]{36})$/);if(pm){await pix(from,client,Number(pm[1]),pm[2]);return true;}
  let m=data.match(/^prem_show_(\d+)$/);if(m){await show(from,client,Number(m[1]),true);return true;}
  m=data.match(/^prem_buy_(\d+)_([a-f0-9-]{36})$/);if(m){const sess=await d.carregarSessaoPedido(from);if(sess?.productId!==Number(m[1])||sess.token!==m[2]){await d.enviarTexto(from,'Esta confirmação expirou. Escolha o produto novamente.');return true;}await confirm(from,client,Number(m[1]),m[2]);return true;}return false;
 }
 async function adminMenu(chat){return d.bot().sendMessage(chat,'⭐ Assinaturas Premium\n\nCatálogo 1: Renqis, com dólar automático + margem mínima de R$ 26 por unidade. Catálogo 2: GGSOMA. Configure os fornecedores e as imagens no painel. Uma fonte ativa abre direto as categorias; com duas, o cliente escolhe o catálogo.',{reply_markup:{inline_keyboard:[[{text:'⬅️ Painel',callback_data:'admin_inicio'}]]}});}
 async function adminCallback(chat,user,data){if(!data.startsWith('admpr_'))return false;if(String(user)!==String(d.adminId())||String(chat)!==String(user))throw new Error('Acesso somente pelo administrador no privado.');await adminMenu(chat);return true;}
 async function adminMessage(){return false;}
 function routes(app){
  if(d.renqis){const token=crypto.randomBytes(24).toString('hex');app.get('/admin/premium-catalogs',async(req,res)=>{let icons={};try{icons=JSON.parse(await d.getConfig('premium37_icons','{}'))}catch(_){}const groups=require('./premium-catalogs').GROUPS;res.send(d.page('Catálogos Premium',`<h1>Assinaturas Premium</h1><p>Catálogo 1: Renqis. Catálogo 2: GGSOMA. Os fornecedores ficam separados no painel; somente os nomes de catálogo aparecem ao cliente.</p><a href="/admin/renqis">Configurar Renqis</a> · <a href="/admin/ggsoma">Configurar GGSOMA</a><h2>Ícones das categorias</h2><p>Informe o ID do Custom Emoji do Telegram. Em branco, usa o emoji comum. O mesmo ícone aparece nos dois bots.</p><form method="post"><input type="hidden" name="csrf" value="${token}">${groups.map((g,i)=>`<label>${d.safeHtml(g[0])}</label><input name="icon_${i}" value="${d.safeHtml(icons[i]||'')}" inputmode="numeric">`).join('')}<button>Salvar ícones</button></form>`));});app.post('/admin/premium-catalogs',async(req,res)=>{if(req.body.csrf!==token)return res.sendStatus(403);const values={};for(let i=0;i<require('./premium-catalogs').GROUPS.length;i++){const value=String(req.body['icon_'+i]||'').trim();if(value&&!/^\d{5,30}$/.test(value))return res.status(400).send('ID de emoji inválido.');if(value)values[i]=value;}await d.setConfig('premium37_icons',JSON.stringify(values));res.redirect('/admin/premium-catalogs');});}

  app.get('/admin/premium',(req,res)=>res.redirect(d.renqis?'/admin/premium-catalogs':'/admin/ggsoma'));
 }
 const catalogs=d.renqis?require('./premium-catalogs').createCatalogs(d,{products,show}):null;
 return {init,routes,products,product,productImage,customerTitle,stock,card,list,show,confirm,waMessage,clientCallback,adminCallback,adminMessage};
};
