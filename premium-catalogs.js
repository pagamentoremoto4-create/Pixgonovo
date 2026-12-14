'use strict';
const GROUPS=require('./premium-categories.json').map(g=>[g.name,g.icon,new RegExp(g.pattern)]);
function group(p){const text=String(p.custom_title||p.nome||'').toLowerCase();return GROUPS.find(x=>x[2].test(text))[0];}
function createCatalogs(d,premium){
 async function providers(){const list=[];for(const [code,key,label]of [['RENQIS','renqis_enabled','📦 Catálogo 1'],['GGSOMA','ggsoma_enabled','📦 Catálogo 2']])if(await d.getConfig(key,'0')==='1')list.push({code,label});return list;}
 async function rows(provider){return (await premium.products(true)).filter(p=>p.api_provider===provider);}
 async function screen(from,client,provider=null,cat=null,page=0,query=''){
  const available=await providers();if(provider&&!available.some(x=>x.code===provider))return screen(from,client);
  if(!provider&&available.length===1)provider=available[0].code;
  let buttons=[],text='⭐ ASSINATURAS PREMIUM',items=[];const prefix=provider==='RENQIS'?'r':'g';page=Math.max(0,Math.trunc(Number(page)||0));
  if(!provider){text+='\n\n'+(available.length?'Escolha o catálogo:':'Nenhum catálogo disponível no momento.');buttons=available.map(x=>[{text:x.label,callback_data:'cat37_store_'+(x.code==='RENQIS'?'r':'g')}]);}
  else{
   const all=await rows(provider);items=cat==='all'?all:query?all.filter(p=>String(p.custom_title||p.nome).toLowerCase().includes(query.toLowerCase())):cat?all.filter(p=>group(p)===cat):[];
   if(cat||query){page=Math.min(page,Math.max(0,Math.ceil(items.length/10)-1));text+='\n\n'+(query?'🔎 '+query:cat==='all'?'Todos os produtos':cat)+'\nPágina '+(page+1)+'/'+Math.max(1,Math.ceil(items.length/10));if(!items.length)text+='\nNenhum produto encontrado.';buttons=items.slice(page*10,(page+1)*10).map(p=>[{text:String(p.custom_title||p.nome).slice(0,43)+' • '+d.brl(p.preco_padrao),callback_data:'prem_show_'+p.id}]);const ci=query?'query':cat==='all'?'all':String(GROUPS.findIndex(x=>x[0]===cat));const nav=[];if(page>0)nav.push({text:'Anterior',callback_data:`cat37_page_${prefix}_${ci}_${page-1}`});if((page+1)*10<items.length)nav.push({text:'Próxima',callback_data:`cat37_page_${prefix}_${ci}_${page+1}`});if(nav.length)buttons.push(nav);buttons.push([{text:'⬅️ Categorias',callback_data:'cat37_store_'+prefix}]);}
   else{
    text+='\n\nEscolha uma categoria:';const cats=GROUPS.filter(g=>all.some(p=>group(p)===g[0]));let icons={};try{icons=JSON.parse(await d.getConfig('premium37_icons','{}'))}catch(_){};for(let i=0;i<cats.length;i+=3)buttons.push(cats.slice(i,i+3).map(g=>{const id=GROUPS.indexOf(g),icon=icons[id],b={text:icon?g[0]:g[1]+' '+g[0],style:'primary',callback_data:`cat37_page_${prefix}_${id}_0`};if(/^\d{5,30}$/.test(icon||''))b.icon_custom_emoji_id=icon;return b}));buttons.push([{text:'🔎 Buscar',callback_data:'cat37_search_'+prefix},{text:'🛍️ Todos os produtos',callback_data:`cat37_page_${prefix}_all_0`}]);if(available.length>1)buttons.push([{text:'⬅️ Catálogos',callback_data:'cat37_home'}]);
   }
  }
  buttons.push([{text:'⬅️ Menu principal',callback_data:'menu_voltar'}]);
  if(String(from).startsWith('tg:')){await d.salvarSessaoPedido(from,{etapa:'premium_catalog37',provider,cat,page,query});return d.bot().sendMessage(d.tgId(from),text,{reply_markup:{inline_keyboard:buttons}});}
  const choices=buttons.flat();await d.salvarSessaoPedido(from,{etapa:'premium_catalog37',provider,cat,page,query,choices:choices.map(b=>b.callback_data)});return d.enviarTexto(from,text+'\n\n'+choices.map((b,i)=>`${i+1}. ${b.text}`).join('\n'));
 }
 async function action(from,client,data){let m;if(data==='menu_premium'||data==='menu_assinatura_premium'||data==='cat37_home'){await screen(from,client);return true;}m=data.match(/^cat37_store_([rg])$/);if(m){await screen(from,client,m[1]==='r'?'RENQIS':'GGSOMA');return true;}m=data.match(/^cat37_page_([rg])_(all|query|\d+)_(\d+)$/);if(m){if(m[2]==='query'){const ss=await d.carregarSessaoPedido(from);await screen(from,client,m[1]==='r'?'RENQIS':'GGSOMA',null,Number(m[3]),ss?.query||'');return true;}const cat=m[2]==='all'?'all':GROUPS[Number(m[2])]?.[0];if(cat)await screen(from,client,m[1]==='r'?'RENQIS':'GGSOMA',cat,Number(m[3]));return true;}m=data.match(/^cat37_search_([rg])$/);if(m){await d.salvarSessaoPedido(from,{etapa:'premium_search37',provider:m[1]==='r'?'RENQIS':'GGSOMA'});await d.enviarTexto(from,'🔎 Digite o nome do produto para buscar.',{telegramMarkup:{inline_keyboard:[[{text:'⬅️ Voltar',callback_data:'cat37_store_'+m[1]}]]}});return true;}return false;}
 return {screen,action,providers,group,async message(from,client,sess,text){if(sess?.etapa==='premium_search37'){await screen(from,client,sess.provider,null,0,String(text).slice(0,80));return true;}if(sess?.etapa!=='premium_catalog37')return false;if(String(text)==='0'){await d.voltarWhatsApp(from,client);return true;}const data=sess.choices?.[Number(text)-1];if(data?.startsWith('prem_show_'))await premium.show(from,client,Number(data.split('_').pop()));else if(data==='menu_voltar')await d.voltarWhatsApp(from,client);else if(data)await action(from,client,data);else await d.enviarTexto(from,'Escolha uma opção da lista.');return true;}};
}
module.exports={createCatalogs,GROUPS,group};
