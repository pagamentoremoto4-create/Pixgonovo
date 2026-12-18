'use strict';
const menus = require('./wa-esim-models');
const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
const minutes = 30 * 60000;
const carriers = (s) => [
  ...new Set(
    (s.match(/\b(?:tim|claro|clro|vivon?|ativacao)\b/g) || []).map(
      (x) => ({ vivon: 'vivo', clro: 'claro' })[x] || x,
    ),
  ),
];
function local(text, last) {
  const t = norm(text).replace(/[!?.,]+$/g, '');
  if (/^(oi+|ola|bom dia|boa tarde|boa noite|opa|e ai)$/.test(t))
    return {
      area: 'geral',
      fala:
        (/^bo/.test(t) ? t[0].toUpperCase() + t.slice(1) : 'Olá') +
        '! 😊 Como posso ajudar?',
    };
  if (/^(valeu|obrigad[oa]|vlw)$/.test(t))
    return { area: 'geral', fala: 'Por nada! 😊' };
  if (
    /\b(sms|bloqueio|desbloqueio|imei|pedido|reembolso|paguei|cancelamento|suporte|instalar|ativar|erro|problema|compativel|netflix|premium|assinatura|consulta|spotify|pix|saldo)\b/.test(
      t,
    )
  )
    return;
  const brands = carriers(t);
  if (
    /\b(e-?sims?|chips?)\b/.test(t) ||
    brands.length ||
    (last &&
      (/^(?:\d+|(?:quero|qro|manda|vou levar|o|opcao|numero|plano|prefiro)\b.*|sim|ss|isso|esse|fechado|pode ser|dois|duas|um|uma|tres|quatro|cinco|nao|todos|aleatorio|ddd .+|mais barato|com internet|sem internet|o mesmo)$/.test(
        t,
      ) ||
        /\b(?:ddd|mais barato|mais em conta|mesmo de ontem|quantos gb|validade|detalhes|franquia)\b/.test(
          t,
        )))
  )
    return {
      area: 'esim',
      operadora: brands[0] || '',
      comprar: /\b(quero|qro|manda|vou levar|comprar)\b/.test(t),
    };
}
function number(s) {
  return (
    { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5 }[s] ??
    Number(s)
  );
}
async function catalog(d, client, text, a, prior, settings, now) {
  const t = norm(text).replace(/[!?.,]+$/g, ''),
    brands = carriers(t);
  const last = prior?.expires > now ? prior : null;
  const numeric = t.match(
    /^(?:(?:quero|qro|manda|prefiro|vou levar)\s+)?(?:(?:o|a|opcao|plano|numero)\s+)?(\d{1,4})$/,
  );
  const idNumber = numeric?.[1];
  const active = last?.stage;
  if (idNumber && !last)
    return {
      text: 'A lista expirou. Peça a lista de eSIMs atualizada para escolher novamente.',
    };
  if (t === 'nao' || /\b(nao quero|desisti|deixa pra la)\b/.test(t))
    return { text: 'Tudo bem! Se quiser ver outras opções, é só pedir.' };
  if (t === '0') return { nav: 'home' };
  if (active === 'list' && t === '9') return { nav: 'mine' };
  const all = await d.groups(await d.plans(client.id));
  const groups = all.map((g) => ({
    ...g,
    plans: g.plans.filter(
      (p) =>
        p.preco_revenda > 0 &&
        (Number(p.qtd) > 0 || p.delivery_mode === 'HYBRID'),
    ),
  }));
  const flat = groups.flatMap((g) =>
    g.plans.map((p) => ({ ...p, group: g.nome })),
  );
  const state = { expires: now + minutes, stage: 'list' };
  const list = async (plans, lead = '') => {
    const ids = new Set(plans.map((p) => p.id));
    const model = settings.layout || (await menus.current(d.getConfig));
    const r = menus.catalog(
      groups.map((g) => ({
        ...g,
        plans: g.plans.filter((p) => ids.has(p.id)),
      })),
      model === 'padrao' ? 'caixas' : model,
      d.brl,
      true,
    );
    return {
      text:
        lead +
        r.text.replace(
          'Digite o número do plano desejado.',
          'Digite o número ou diga qual plano você prefere.',
        ),
      state: { ...state, choices: r.choices },
    };
  };
  if (!flat.length) return list([]);
  if (active === 'alternatives' && /^(sim|isso|pode ser|todos)$/.test(t))
    return list(flat);
  const askAll = /\b(todos|todas|quais|lista|catalogo|opcoes|estoque)\b/.test(
    t,
  );
  const requestQty = t.match(
    /\b(?:quero|qro|manda|vou levar|comprar)\s+(\d{1,3}|um|uma|dois|duas|tres|quatro|cinco)\b(?!\s*(?:gb|mb|ddd))/,
  );
  const buy =
    !/[?]/.test(text) &&
    !/\b(nao|quanto|preco|valor|tem|se|talvez|ou|qual|quais|saber)\b/.test(t) &&
    (/\b(quero|qro|manda|comprar|levar|pego)\b/.test(t) || a.comprar === true);
  const byIndex =
    active === 'list' &&
    idNumber &&
    (!requestQty ||
      /^quero \d+$/.test(t) ||
      /\b(o|opcao|numero|plano)\b/.test(t));
  const ordinal =
    active === 'list' &&
    t.match(/^(?:quero )?(?:o |a )?(primeir|segund|terceir|quart|quint)[ao]$/);
  const choice = byIndex
    ? last.choices[idNumber]
    : ordinal
      ? Object.values(last.choices)[
          ['primeir', 'segund', 'terceir', 'quart', 'quint'].indexOf(ordinal[1])
        ]
      : null;
  if ((byIndex || ordinal) && !choice)
    return {
      text: 'Esse número não está na lista. Qual plano você prefere?',
      state: last,
    };
  const gb = t.match(/\b(\d+)\s*gb\b/);
  const network = /\b(sem (internet|net)|com (internet|net))\b/.test(t);
  const reuse =
    last?.plan &&
    !askAll &&
    !/^(?:esims?|chips?)$/.test(t) &&
    !brands.length &&
    !gb &&
    !network &&
    !/barato|em conta/.test(t);
  const target = choice?.id ?? (reuse ? last.plan : null);
  let plans = flat;
  if (target) {
    plans = flat.filter((p) => p.id === target);
    if (!plans.length)
      return list(
        flat,
        'Essa oferta saiu do estoque. Confira as opções atuais.\n\n',
      );
  } else {
    const brand = brands.length
      ? brands
      : !askAll && a.operadora
        ? carriers(norm(a.operadora))
        : [];
    if (brand.length)
      plans = plans.filter((p) => brand.some((b) => norm(p.group).includes(b)));
    if (gb)
      plans = plans.filter((p) =>
        new RegExp('(?:^|[^0-9])' + gb[1] + '\\s*gb').test(
          norm(p.nome_plano + ' ' + p.internet),
        ),
      );
    if (network)
      plans = plans.filter((p) => {
        const data = norm(p.internet);
        const has =
          Number(p.possui_internet) === 1 ||
          (!/sem internet/.test(data) &&
            /\d+\s*[gm]b/.test(norm(p.nome_plano + ' ' + data)));
        return has === /com (internet|net)/.test(t);
      });
    if (/mais barato|mais em conta/.test(t) && plans.length) {
      const min = Math.min(...plans.map((p) => Number(p.preco_revenda)));
      plans = plans.filter((p) => Number(p.preco_revenda) === min);
    }
  }
  if (!plans.length)
    return {
      text: 'Não encontrei essa opção disponível. Quer ver todos os eSIMs?',
      state: { ...state, stage: 'alternatives' },
    };
  if (
    plans.length !== 1 ||
    (!target &&
      !buy &&
      !brands.length &&
      !gb &&
      !network &&
      !/barato|em conta/.test(t))
  )
    return list(plans);
  const p = plans[0],
    options = await d.ddds(p);
  if (!options.length)
    return list(
      flat.filter((x) => x.id !== p.id),
      'Esse plano acabou de esgotar.\n\n',
    );
  const label = menus.shortName(p),
    price = Number(p.preco_revenda);
  const next = { ...state, plan: p.id, price, stage: 'offer' };
  const header = '📱 *' + label + '* • ' + d.brl(price);
  const describe = (o) =>
    (o.aleatorio ? 'DDD aleatório' : 'DDD ' + o.ddd) +
    (o.manual
      ? ' • manual em até ' + o.minutes + ' min'
      : ' • ✅ ' +
        o.qtd +
        (Number(o.qtd) === 1 ? ' disponível' : ' disponíveis'));
  const optionKey = (o) => (o.aleatorio ? 'aleatorio' : String(o.ddd));
  const yes = /^(sim|ss|isso|esse|pode ser|quero|fechado)$/.test(t);
  let q =
    !choice && requestQty && buy
      ? number(requestQty[1])
      : reuse
        ? last.q
        : null;
  if (
    active === 'quantity' &&
    reuse &&
    /^(\d{1,3}|um|uma|dois|duas|tres|quatro|cinco)$/.test(t)
  )
    q = number(t);
  if (yes && reuse && active === 'offer' && !q) q = 1;
  if (
    active === 'offer' &&
    reuse &&
    /^([1-9]\d?|um|uma|dois|duas|tres|quatro|cinco)$/.test(t)
  )
    q = number(t);
  if (reuse && last.price != null && last.price !== price)
    return {
      text: header + '\nO preço mudou. Deseja continuar com esse valor?',
      state: { ...next, ddd: last.ddd, q },
    };
  const specific =
    t.match(/\bddd\s*(\d{2}|aleatorio)\b/)?.[1] ||
    (reuse && active === 'ddd' && /^(\d{2}|aleatorio)$/.test(t) ? t : null);
  const wanted = specific || (reuse ? last.ddd : null);
  const opt = wanted
    ? options.find((o) => optionKey(o) === wanted)
    : options.length === 1
      ? options[0]
      : null;
  const info = /\b(internet|franquia|validade|quantos gb|detalhes)\b/.test(t)
    ? [p.internet, p.validade, p.descricao]
        .filter(Boolean)
        .join(' • ')
        .slice(0, 450)
    : '';
  if (!opt)
    return {
      text: [
        header,
        info,
        wanted ? 'Esse DDD está indisponível.' : '',
        ...options.map(describe),
        'Qual DDD você prefere?',
      ]
        .filter(Boolean)
        .join('\n'),
      state: { ...next, stage: 'ddd', q },
    };
  const selected = { ...next, ddd: optionKey(opt) };
  if (
    brands.length < 2 &&
    q &&
    Number.isSafeInteger(q) &&
    q > 0 &&
    !/\?|\b(nao|quanto|preco|valor|saber)\b/.test(text.toLowerCase()) &&
    (buy ||
      yes ||
      (['quantity', 'offer'].includes(active) && number(t) === q) ||
      (active === 'ddd' && specific))
  ) {
    if (q <= (opt.manual ? 100 : Number(opt.qtd)))
      return { checkout: [p, String(opt.ddd || ''), q] };
    return {
      text:
        describe(opt) +
        '\nEssa quantidade está indisponível. Quantas unidades você quer?',
      state: { ...selected, stage: 'quantity' },
    };
  }
  const quantity =
    !!choice || buy || !!specific || (active === 'quantity' && reuse);
  return {
    text: [
      header,
      info,
      '📍 ' + describe(opt),
      quantity ? 'Quantas unidades você quer?' : 'Quer uma unidade?',
    ]
      .filter(Boolean)
      .join('\n'),
    state: { ...selected, stage: quantity ? 'quantity' : 'offer' },
  };
}
module.exports = { catalog, local, norm };
