'use strict';
const {internetLabel,CHIP}=require('./esim-catalog');
const {heroCountryLabel}=require('./hero-sms-countries');
const defaults={
 esim:['🎉 VENDA REALIZADA COM SUCESSO!','📦 VER TODO O ESTOQUE','estoque','⚡ Escolha seu eSIM e confira o prazo de entrega.','📲 Encontre o plano ideal para você.','🔥 Garanta o seu eSIM agora mesmo!','🌎 Conheça os planos da CentralUnlocker.','🛒 Confira as opções de DDD disponíveis.'],
 stock:['🚨 ESTOQUE RENOVADO!','📦 VER TODO O ESTOQUE','estoque','🔥 Chegou reposição na CentralUnlocker!','⚡ Aproveite enquanto está disponível.','📦 Novas unidades disponíveis!','📲 Confira os DDDs deste plano.','🛒 Escolha seu eSIM agora.'],
 sms:['🎉 VENDA REALIZADA COM SUCESSO!','📲 VER TODOS OS NÚMEROS','hero','📲 Solicite seu número agora.','🌎 Confira os países disponíveis.','💬 Escolha o aplicativo para receber SMS.','🛒 Veja as opções de números.','📱 Confira o catálogo de SMS.'],
 service:['✅ SERVIÇO CONCLUÍDO!','🛠 VER TODOS OS SERVIÇOS','servicos','🛠 Precisa deste serviço? Solicite agora.','📋 Confira as condições do serviço.','🔎 Explore o catálogo de serviços.','⚡ Consulte os prazos disponíveis.','📲 Faça seu pedido na CentralUnlocker.'],
 premium:['💎 NOVA ASSINATURA PREMIUM!','💎 VER ASSINATURAS','assinaturas','⭐ Escolha sua assinatura.','💎 Conheça as opções Premium.','📲 Confira os planos disponíveis.','✨ Encontre a assinatura ideal.','🛒 Confira os detalhes e assine.'],
 vip:['⭐ NOVA ASSINATURA VIP!','⭐ VER PLANOS VIP','consulta','⭐ Conheça o ConsultaVIP.','📲 Confira os planos VIP.','🔎 Veja as opções de consulta.','✨ Escolha seu plano VIP.','🛒 Conheça as condições da assinatura.']
};
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function settings(input){
 const result={prices:!!input.cardPrices};
 for(const k of Object.keys(defaults)){
  const lines=String(input['card_'+k]||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  if(lines.length!==6||lines.some(s=>s.length>150))throw Error('Use um título e cinco frases por modelo, até 150 caracteres por linha.');
  result[k]=lines;
 }
 return result;
}
function form(cfg={}){
 return '<details><summary>Personalizar avisos públicos do Telegram</summary><input type="hidden" name="cardForm" value="1"><label><input type="checkbox" name="cardPrices" '+(cfg.prices!==false?'checked':'')+'> Exibir preços públicos de catálogo</label><p>Primeira linha para o título e cinco frases alternadas nas linhas seguintes. Até 150 caracteres por linha.</p>'+
 Object.entries(defaults).map(([k,[title,,, ...lines]],i)=>'<label>'+['eSIM','Reposição','SMS','Serviços','Premium','ConsultaVIP'][i]+'</label><textarea rows="7" name="card_'+k+'">'+escape((cfg[k]||[title,...lines]).join('\n'))+'</textarea>').join('')+'</details>';
}
const divider='━━━━━━━━━━━━━━━━━━━━';
function card(kind,cfg={},index,fields,price,qty=1,time){
 const [title,second,route,...lines]=defaults[kind];
 const [heading,...copy]=cfg[kind]||[title,...lines];
 const rows=['<b>'+escape(heading)+'</b>',divider];
 const add=(label,value)=>{if(value)rows.push('<b>'+label+':</b> '+escape(value));};
 for(const pair of fields)add(...pair);
 if(kind!=='stock')add('📦 Quantidade',qty+(qty===1?' unidade':' unidades'));
 if(cfg.prices!==false&&Number.isFinite(Number(price))&&Number(price)>0)
  add(kind==='stock'?'💰 Preço':'💰 Valor de catálogo','R$ '+(Math.round(price*100)*qty/100).toFixed(2).replace('.',','));
 if(time){
  const stamp=String(time).replace(' ','T');
  const date=new Date(/^\d{4}-\d\d-\d\dT[\d:.]+$/.test(stamp)?stamp+'Z':stamp);
  if(Number.isFinite(+date))add('🕐 Horário',date.toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'}).replace(', ',' às '));
 }
 rows.push(divider,escape(copy[index%5])+' 👇');
 return {text:rows.join('\n'),button:kind==='service'?'🛠 CONTRATAR AGORA':'🛒 COMPRAR AGORA',second,route,kind};
}
function branded(name,category){
 const icon={TIM:'🔵',CLARO:'🔴',VIVO:'🟣',[CHIP]:'📲'}[category];
 return icon&&!/[🔵🔴🟣📲]/u.test(name)?icon+' '+name:name;
}
function stockCard(cfg,e,p,stock){
 const fields=[['📡 Operadora',p.categoria!==CHIP&&branded(p.categoria||'',p.categoria)],['📱 Plano',p.nome_plano]];
 if(p.categoria!==CHIP)fields.push(['🌐 Internet',internetLabel(p).replace(/^Internet: /,'')]);
 fields.push(['📥 Novas unidades','+'+e.added],['📊 Estoque disponível',String(stock)]);
 return card('stock',cfg,e.model_index||0,fields,p.preco_cliente);
}
function keyboard(body,url,other){
 return {parse_mode:'HTML',reply_markup:{inline_keyboard:[[body.button,url],[body.second,other]].map(([text,url])=>[{text,url,style:'primary'}])}};
}
function country(id,name){return /^\d{1,3}$/.test(String(id))?heroCountryLabel(id,name).split(' (')[0]:'';}
module.exports={card,stockCard,keyboard,country,branded,settings,form};
