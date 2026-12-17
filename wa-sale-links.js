'use strict';
const countries=require('./hero-country-metadata.json');
const {bannerPath}=require('./esim-banner');
const {parsePurchasePhrase,purchasePhrase}=require('./purchase-short-links');
const {createHash}=require('node:crypto');
const plans={
 23648:['eSIM TIM Pré','TIM-PRE'],143700:['eSIM TIM Pré 6 GB','TIM-6GB'],
 151508:['eSIM Claro Pré','Claro-PRE'],101012:['eSIM Vivo 70 GB','Vivo-70GB'],
 45482:['eSIM Ativação IMEI 1','Ativacao-IMEI1']
};
const apps={wa:'WhatsApp',tg:'Telegram',ig:'Instagram',lf:'TikTok',go:'Google',fb:'Facebook'};
function clean(value){
 return String(value||'').replace(/https?:\/\/\S+|www\.\S+|\S+@\S+|R\$\s*[\d.,]+|(?:\d[ .()-]*){8,}/gi,' ')
  .replace(/[*_`~]/g,' ').replace(/\s+/g,' ').trim().slice(0,90);
}
function slug(name){
 let v=name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/AT&T/gi,'ATT')
  .replace(/^Desbloqueio\s+(?=ATT\b)/i,'').replace(/(\d+)\s*mes(es)?\b/gi,'$1M')
  .replace(/[^a-zA-Z0-9]+/g,'-').slice(0,36).replace(/^-+|-+$/g,'');
 if(!/[a-z]/i.test(v))v='Produto';
 if(!v.includes('-')||/^CV-/i.test(v))v='Oferta-'+v;
 return v;
}
function create(d){
 let ready;
 async function init(){
  if(!ready)ready=d.run('CREATE TABLE IF NOT EXISTS wa_sale_aliases(alias TEXT PRIMARY KEY COLLATE NOCASE,target TEXT NOT NULL)').catch(e=>{ready=null;throw e});
  await ready;
 }
 async function reserve(base,target){
  await init();
  const hash=createHash('sha256').update(target).digest('hex');
  for(const alias of [base,base+'-'+hash.slice(0,5),base+'-'+hash.slice(0,12)]){
   await d.run('INSERT OR IGNORE INTO wa_sale_aliases(alias,target) VALUES(?,?)',[alias,target]);
   const row=await d.get('SELECT * FROM wa_sale_aliases WHERE alias=?',[alias]);
   if(row?.target===target)return row.alias;
  }
  throw Error('Não foi possível reservar o link de venda');
 }
 async function resolve(input){
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)+$/i.test(input)&&!/^consultavip$/i.test(input))return null;
  if(input.length>64)return null;
  await init();
  const target=(await d.get('SELECT target FROM wa_sale_aliases WHERE alias=?',[input]))?.target;
  if(!target)return null;
  if(target==='consulta')return {type:'consulta'};
  const sms=target.match(/^sms:([a-z0-9]+):(\d{1,3})$/i);
  if(sms)return {type:'sms',service:sms[1],country:sms[2]};
  return parsePurchasePhrase(purchasePhrase(target));
 }
 async function describe(payload,order){
  if(payload==='consulta')return ['Assinatura ConsultaVIP','ConsultaVIP',payload];
  if(payload==='hero'){
   const code=String(order.service||''),country=String(order.country??'');
   if(!/^[a-z0-9]+$/i.test(code)||!/^\d{1,3}$/.test(country))return ['Número virtual SMS','Numero-SMS','hero'];
   const app=apps[code]||clean((await d.get('SELECT name FROM hero_sms_services WHERE code=?',[code]))?.name)||code;
   const meta=countries[country];
   return ['Número virtual '+app+' · '+(meta?.name||'País '+country),slug(app+'-'+(meta?.iso==='US'?'USA':meta?.iso||country)),'sms:'+code+':'+country];
  }
  const m=payload.match(/^(esim|servico|premium)_(\d+)$/);
  if(!m)return ['Serviço digital'];
  const id=Number(m[2]);
  if(m[1]==='esim'){
   const plan=await d.get('SELECT * FROM esim_planos WHERE id=? AND ativo=1',[id]);
   if(!plan)return ['eSIM'];
   const pair=bannerPath(plan)&&plans[id];
   return [...(pair||['eSIM '+clean(plan.nome_plano),slug(clean(plan.nome_plano))]),payload];
  }
  const row=await d.get('SELECT * FROM servicos_catalogo WHERE id=? AND ativo=1',[id]);
  if(!row)return ['Serviço digital'];
  const premium=['RENQIS','GGSOMA','PREMIUM'].includes(row.api_provider);
  const title=clean((premium&&await d.premiumTitle(id))||d.title(row));
  if(!title)return ['Serviço digital'];
  return [title,slug(title),(premium?'premium_':'servico_')+id];
 }
 async function notice(payload,order={}){
  const [title,base,target]=await describe(payload,order);
  const number=await d.number();
  let text='🔓 *CENTRALUNLOCKER*\n✅ *Nova venda realizada!*\n\n📦 Serviço: '+title;
  if(number&&target){
   const alias=await reserve(base,target);
   text+='\n\n🛒 *Solicite o seu também:*\nhttps://wa.me/'+number+'?text='+encodeURIComponent(alias);
  }
  return {text,waSaleVersion:1};
 }
 return {notice,resolve};
}
module.exports={create};
