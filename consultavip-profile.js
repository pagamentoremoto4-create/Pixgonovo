'use strict';
const START_COMMAND=/^\/start(?:@\w+)?(?:\s+([^\s]+))?\s*$/i;
const MENU_COMMAND=/^\/menu(?:@\w+)?\s*$/i;
const clean=(value,max)=>Array.from(String(value||'').replace(/\s+/g,' ').trim()).slice(0,max).join('');
function expiration(value){const s=String(value||'').trim();if(!s)return '—';const iso=s.replace(' ','T');const ms=Date.parse(/(?:Z|[+-]\d\d:\d\d)$/i.test(iso)?iso:iso+'Z');if(!Number.isFinite(ms))return '—';return new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo'}).format(new Date(ms));}
function render({id,name,license,status,linked,welcome}){
 const nome=clean(name,80)||'Cliente';
 const lines=['💎 CONSULTAVIP','','👋 Olá, '+nome+'!','','👤 Nome: '+nome,'🆔 Seu ID: '+clean(id,20),''];
 const states={ATIVA:'🟢 Plano: ativo',VENCIDA:'🟠 Plano: vencido',SUSPENSA:'⏸️ Plano: suspenso',SEM_PLANO:'💎 Nenhum plano ativo'};
 lines.push(states[status]||states.SEM_PLANO);
 if(license){const days=Number(license.dias||license.plano_dias||0);lines.push('💎 Assinatura: '+(clean(license.plano_nome,80)||(days>0?days+' dia(s)':'Plano cadastrado')),'📅 Vencimento: '+expiration(license.vencimento_em));}
 const uses=Number(license?.total_consultas||0);
 lines.push('🔎 Consultas realizadas: '+(Number.isFinite(uses)?Math.max(0,Math.trunc(uses)):0),'🔗 WhatsApp: '+(linked?'vinculado':'não vinculado'),'');
 const prefix=lines.join('\n'),tail='Escolha uma opção abaixo:';
 const budget=Math.max(0,1000-prefix.length-tail.length-2);
 const greeting=clean(welcome,500).slice(0,budget).replace(/[\uD800-\uDBFF]$/,'');
 return prefix+(greeting?greeting+'\n\n':'')+tail;
}
function create(d){return async function profile(chatId){const id=String(chatId);if(!/^\d{1,20}$/.test(id))return {text:'💎 CONSULTAVIP\n\nAbra o bot no privado para ver seu cadastro e consultar.',status:'SEM_PLANO'};
 const user=await d.get('SELECT nome FROM consultavip_usuarios WHERE telegram_user_id=?',[id]);
 const license=await d.license(id,{type:'private',id});
 const linked=await d.get('SELECT telegram_id FROM consultavip44_links WHERE telegram_id=?',[id]);
 const status=d.status(license);
 const text=render({id,name:user?.nome,license,status,linked:!!linked,welcome:await d.getConfig('consultavip45_welcome','Sua central de consultas no privado.')});return {text,status};};}
module.exports={create,render,expiration,START_COMMAND,MENU_COMMAND,isEntryCommand:text=>START_COMMAND.test(String(text||'').trim())||MENU_COMMAND.test(String(text||'').trim())};
