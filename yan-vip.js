'use strict';
// Somente no atendimento individual do WhatsApp.
const routes = new Map([
  ['cpf', ['cpf_pro', 'CPF', /^\d{11}$/]],
  ['telefone', ['telefone4', 'telefone com DDD', /^\d{10,11}$/]],
  ['nome', ['nome_basic', 'nome completo', /^\p{L}[\p{L}'’-]*(?: [\p{L}'’-]+)+$/u]],
  ['placa', ['placamob', 'placa', /^[A-Z]{3}\d[A-Z0-9]\d{2}$/]],
  ['cnh', ['cnh_simples', '11 dígitos', /^\d{11}$/]]
]);
const help = ['*Consulta VIP • API*', ...Array.from(routes, ([key,[,label]]) => '/vipapi '+key+' <'+label+'>')].join('\n');

function format(data, token) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 'Resposta inesperada.';
  if (['sem resultado','not exist'].includes(String(data.response).trim().toLowerCase())) return 'Nada encontrado.';
  if (data.status === false || data.error || data.erro) return 'Consulta recusada.';
  const value = data.response ?? data.dados ?? data.data;
  if (value == null || value === '' || !Object.keys(Object(value)).length) return 'Sem dados disponíveis.';
  const result = JSON.stringify(value, (k,v) => /token|senha|password|secret|api.?key|authorization/i.test(k) ? undefined : v, 2)
    .replaceAll(token,'[oculto]').replace(/https?:\/\/[^\s"]+/gi,'[link omitido]');
  if (result.length > 3300) return 'Resposta extensa demais para uma mensagem privada.';
  return '*Consulta VIP • API*\n'+result;
}

function create(env=process.env, request=globalThis.fetch) {
  let next = 0, busy = false;
  return async function handle(text, phone, active, send) {
    if (!/^\/vipapi(?:\s|$)/i.test(text)) return false;
    const reply = async msg => { await send(msg); return true; };
    const token = env.YANBUSCAS_TOKEN?.trim();
    if (!token || !/^\d{10,15}$/.test(phone) ||
        !env.YANBUSCAS_OPERADORES?.split(',').some(p=>p.trim()===phone) || !(await active()))
      return reply('API indisponível para esta conta.');
    const [,key,...args] = text.split(/\s+/);
    const route = routes.get(key?.toLowerCase());
    if (!route || !args.length) return reply(help);
    const [param,label,pattern] = route;
    const raw = args.join(' ').normalize('NFC');
    const input = param==='nome_basic' ? raw : raw.replace(/[ ().-]/g,'').toUpperCase();
    if (raw.length>120 || !pattern.test(input)) return reply('Confira o dado solicitado ('+label+').');
    if (busy || Date.now()<next) return reply('Aguarde antes de consultar novamente.');
    busy=true;
    next=Date.now()+250;
    let message;
    try {
      const url=new URL('https://api.yanbuscas.com/api.php');
      url.searchParams.set('token',token);
      url.searchParams.set(param,input);
      const res=await request(url,{headers:{Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(60000)});
      if (res.status===429) next=Date.now()+60000;
      if (res.status!==200) message=({401:'Token inválido ou expirado.',402:'Saldo insuficiente.',403:'Acesso negado.',429:'Limite atingido. Aguarde 60 segundos.'})[res.status] || 'Serviço indisponível.';
      else message=format(await res.json(),token);
    } catch { message='Não foi possível confirmar a resposta. Verifique o consumo antes de repetir.'; }
    finally { busy=false; }
    return reply(message);
  };
}
module.exports={create,handle:create()};
