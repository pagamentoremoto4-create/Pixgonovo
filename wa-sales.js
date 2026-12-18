'use strict';
const clean = (text) =>
  String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
const carrier = (text) =>
  clean(text).match(/\b(vivon?|claro|clro|tim)\b/g) || [];
const canonical = (s) => ({ vivon: 'vivo', clro: 'claro' })[s] || s;
const shopping = ['esim', 'premium', 'servicos', 'hero_whatsapp'];
function intent(raw, text, last) {
  const a = { ...raw };
  const t = clean(text);
  const brands = [...new Set(carrier(t).map(canonical))];
  const direct =
    /\b(quero|qro|vou levar|pode separar|vou querer|manda|comprar|fechar|pego|assinar)\b/.test(
      t,
    );
  const yes = /^(sim|ss|isso|pode ser|fechado|quero|esse|essa)[!. ]*$/.test(t);
  const ambiguous =
    /\b(nao|nunca|talvez|quanto|qual|quais|tem|preco|valor|cancelar|desisti|sera|se|ou)\b|\?/.test(
      t,
    ) || brands.length > 1;
  const follow =
    last?.selection &&
    (yes ||
      /^\d{1,3}$/.test(t) ||
      /^(quero|qro|vou levar) (um|uma|dois|duas|\d+)$/.test(t));
  a.follow = Boolean(follow);
  if (
    follow &&
    !ambiguous &&
    !['suporte', 'pedido', 'cancelamento'].includes(a.area)
  )
    Object.assign(a, last.selection);
  if (
    ['geral', 'esim'].includes(a.area) &&
    brands.length === 1 &&
    !/\b(bloqueio|desbloqueio|imei|sms)\b/.test(t)
  ) {
    a.area = 'esim';
    if (
      last?.selection?.operadora &&
      clean(last.selection.operadora) !== brands[0]
    ) {
      if (!/\d+\s*gb/.test(t)) a.termo = '';
      if (!/\b\d{2}\b/.test(t)) a.ddd = '';
    }
    a.operadora = brands[0];
  }
  if (a.area === 'esim') {
    if (brands.length > 1) a.operadora = '';
    if (
      /^(chip|esim|pre pago|plano)$/i.test(a.termo) ||
      carrier(a.termo).length
    )
      a.termo = '';
    const gb = t.match(/\b(\d+)\s*gb\b/);
    if (gb) a.termo = gb[1] + 'GB';
    if (clean(a.ddd) === 'aleatorio') a.ddd = 'aleatorio';
    if (last?.expectDdd && /^\d{2}$/.test(t)) a.ddd = t;
    if (last?.expectDdd && /^(ddd )?aleatorio$/.test(t)) a.ddd = 'aleatorio';
  }
  const explicit = t.match(
    /\b(?:quero|qro|vou levar|manda|comprar|pego)\s+(\d{1,3})(?!\d|\s*(?:gb|mb|ddd))/,
  );
  if (explicit) a.quantidade = Number(explicit[1]);
  if (last?.expectQuantity && /^\d{1,3}$/.test(t)) a.quantidade = Number(t);
  const choosingDdd = last?.expectDdd && /^(ddd )?(\d{2}|aleatorio)$/.test(t);
  if (choosingDdd) {
    Object.assign(a, last.selection);
    a.ddd = t.replace(/^ddd /, '');
    a.quantidade = last.quantity;
    a.follow = true;
  }
  if (
    yes &&
    last?.single &&
    last.area === 'esim' &&
    !last.expectQuantity &&
    !last.expectDdd
  )
    a.quantidade = 1;
  a.comprar = Boolean(
    !ambiguous &&
      (choosingDdd ||
        (direct &&
          (raw.comprar === true || !!explicit || (yes && last?.single))) ||
        (yes && last?.single) ||
        (/^\d{1,3}$/.test(t) && (last?.expectQuantity || last?.expectDdd))),
  );
  return a;
}
function safeSpeech(s) {
  if (
    !s ||
    /classific|contexto|intenç|a resposta|pergunta se|cliente|usuário|prompt|json|modelo de linguagem|instruç|mensagem|analisa|análise|^á!|[{}<>]/i.test(
      s,
    )
  )
    return '';
  return s;
}
module.exports = { shopping, intent, safeSpeech };
