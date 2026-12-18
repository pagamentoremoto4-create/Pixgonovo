'use strict';
const crypto = require('crypto');
const { norm } = require('./wa-ai-catalog');
const { models } = require('./wa-esim-models');
const day = 86400000;
const tones = [
  'Natural e comercial',
  'Profissional',
  'Amigável',
  'Comercial',
  'Natural',
  'Personalizado',
];
const number = (v, max = 1e6) => Math.min(max, Math.max(0, Number(v) || 0));
const str = (v, max) =>
  String(v || '')
    .trim()
    .slice(0, max);
const styles = ['gpt-5.4-mini', 'gpt-5.4'];
function preferences(b) {
  return {
    legacy: b.legacy === '1',
    layout:
      Object.hasOwn(models, b.layout) && b.layout !== 'padrao' ? b.layout : '',
    tone: tones.includes(b.tone) ? b.tone : tones[0],
    voice: str(b.voice, 500),
    delay: b.delay == null ? 3 : number(b.delay, 6),
    pause: Math.max(1, number(b.pause || 30, 1440)),
    daily: number(b.daily),
    monthly: number(b.monthly),
    complex: styles.includes(b.complex) ? b.complex : styles[0],
    faq: str(b.faq, 12000),
    campaign: str(b.campaign, 1200),
    keep: b.keep === '1',
    names: b.names === '1',
    plain: b.plain === '1',
    services: Array.isArray(b.services)
      ? b.services.map(String)
      : b.services
        ? [String(b.services)]
        : [],
  };
}
function knowledge(c, t) {
  const question = norm(t).replace(/[!?.,]+$/, '');
  if (
    c.campaign &&
    /\b(promocao|ofertas de hoje|desconto|cupom|grupo oficial|canal oficial)\b/.test(
      question,
    )
  )
    return c.campaign;
  if (
    /\b(estoque|valor|preco|quanto custa|saldo|comprar|pedido)\b/.test(question)
  )
    return '';
  for (const line of (c.faq || '').split('\n')) {
    const [triggers, ...answer] = line.split('=>');
    if (
      answer.length &&
      triggers
        .split('|')
        .some((x) => norm(x).replace(/[!?.,]+$/, '') === question)
    )
      return answer.join('=>').trim();
  }
  return '';
}
async function schema(run) {
  await run(
    'CREATE TABLE IF NOT EXISTS wa_ai_memory (uid TEXT PRIMARY KEY,client INTEGER,until_ms INTEGER,summary TEXT)',
  );
  await run(
    'CREATE TABLE IF NOT EXISTS wa_ai_usage (ref TEXT PRIMARY KEY,at INTEGER,model TEXT,micro INTEGER,input INTEGER,output INTEGER)',
  );
  await run('CREATE INDEX IF NOT EXISTS wa_ai_usage_at ON wa_ai_usage(at)');
  await run(
    'CREATE TABLE IF NOT EXISTS wa_ai_questions(q TEXT PRIMARY KEY,hits INTEGER,at INTEGER)',
  );
  await run('DELETE FROM wa_ai_usage WHERE at<?', [Date.now() - 45 * day]);
  await run('DELETE FROM wa_ai_questions WHERE at<?', [Date.now() - 30 * day]);
  await run('DELETE FROM wa_ai_memory WHERE until_ms<?', [Date.now()]);
}
function desk(d) {
  const uid = (n, id) =>
    crypto
      .createHash('sha256')
      .update(n + ':' + id)
      .digest('hex');
  async function restore(n, id, c) {
    const row = await d.get(
      'SELECT summary FROM wa_ai_memory WHERE uid=? AND until_ms>?',
      [uid(n, id), Date.now()],
    );
    if (!row) return;
    const h = JSON.parse(row.summary);
    if (h.version !== c.version) return;
    if (h.until < Date.now())
      return c.keep
        ? { id, preference: h.preference, context: [], lastAt: 0 }
        : undefined;
    return { ...h, context: [{ assunto: h.area }] };
  }
  async function remember(n, h, c) {
    const { id, area, lastAt, until, cart, preference } = h;
    // Persist identifiers and workflow state only. No chat transcript or fulfillment data.
    const summary = JSON.stringify({
      id,
      area,
      lastAt,
      until,
      cart,
      version: c.version,
      preference: c.keep ? preference : null,
    });
    await d.run('INSERT OR REPLACE INTO wa_ai_memory VALUES(?,?,?,?)', [
      uid(n, id),
      id,
      c.keep ? lastAt + 30 * day : until,
      summary,
    ]);
  }
  const forget = (n, id) =>
    d.run('DELETE FROM wa_ai_memory WHERE uid=?', [uid(n, id)]);
  function periods() {
    const now = new Date(Date.now() - 3 * 3600000);
    return [
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 3),
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 3),
    ];
  }
  async function meter(call, input, key, model, c) {
    const [today, month] = periods(),
      ref = crypto.randomUUID();
    const [i, o] = {
      'gpt-5.4-mini': [0.75, 4.5],
      'gpt-5.4': [2.5, 15],
      'gpt-5.5': [5, 30],
    }[model] || [5, 30];
    const reserve = Math.ceil(
      (Buffer.byteLength(JSON.stringify(input)) + 4000) * i + 320 * o,
    );
    const daily = c.daily ? Math.round(c.daily * 1e6) : Number.MAX_SAFE_INTEGER;
    const monthly = c.monthly
      ? Math.round(c.monthly * 1e6)
      : Number.MAX_SAFE_INTEGER;
    await d.run(
      `INSERT INTO wa_ai_usage SELECT ?,?,?,?,0,0 WHERE
   (SELECT COALESCE(SUM(micro),0) FROM wa_ai_usage WHERE at>=?)+?<=? AND
   (SELECT COALESCE(SUM(micro),0) FROM wa_ai_usage WHERE at>=?)+?<=?`,
      [
        ref,
        Date.now(),
        model,
        reserve,
        today,
        reserve,
        daily,
        month,
        reserve,
        monthly,
      ],
    );
    if (!(await d.get('SELECT ref FROM wa_ai_usage WHERE ref=?', [ref])))
      return {
        area: 'geral',
        fala: 'O atendimento automático está limitado agora. Digite menu para continuar ou peça atendimento humano.',
      };
    let raw;
    try {
      raw = await call(input, key, model, true);
    } catch (e) {
      if (/^API 4/.test(e.message))
        await d.run('DELETE FROM wa_ai_usage WHERE ref=?', [ref]);
      throw e;
    }
    const count = raw.usage;
    if (count)
      await d.run(
        'UPDATE wa_ai_usage SET micro=?,input=?,output=? WHERE ref=?',
        [
          Math.ceil(count.input_tokens * i + count.output_tokens * o),
          count.input_tokens,
          count.output_tokens,
          ref,
        ],
      );
    return raw;
  }
  async function question(t) {
    if (
      !/^[\p{L} ?!,.-]{5,125}$/u.test(t) ||
      !/\?|^(como|quando|qual|onde|por que)/i.test(t) ||
      /nome|me chamo|moro|endereço|meu|minha|sou /i.test(t)
    )
      return;
    await d.run(
      'INSERT INTO wa_ai_questions VALUES(?,1,?) ON CONFLICT(q) DO UPDATE SET hits=hits+1,at=excluded.at',
      [norm(t), Date.now()],
    );
  }
  const e = d.escape;
  async function panel(c, csrf) {
    const [today, month] = periods();
    const cost = await d.get(
      'SELECT SUM(CASE WHEN at>=? THEN micro ELSE 0 END) today,SUM(micro) month FROM wa_ai_usage WHERE at>=?',
      [today, month],
    );
    const unanswered = await d.all(
      'SELECT q,hits FROM wa_ai_questions ORDER BY hits DESC,at DESC LIMIT 30',
    );
    const input = (k, label, v, type = 'number') =>
      `<label>${label}<input type="${type}" name="${k}" ${type === 'number' ? 'step="any" min="0"' : ''} value="${e(c[k] ?? v)}"></label>`;
    const select = (k, label, items) =>
      `<label>${label}<select name="${k}">${items.map(([v, title]) => `<option value="${v}" ${c[k] === v ? 'selected' : ''}>${title}</option>`).join('')}</select></label>`;
    const check = (k, label) =>
      `<label><input type="checkbox" name="${k}" value="1" ${c[k] ? 'checked' : ''}> ${label}</label>`;
    const box = (k, label) =>
      `<label>${label}<textarea name="${k}" rows="4">${e(c[k] || '')}</textarea></label>`;
    return `<div class="card"><h2>Atendimento e vendas</h2>
  ${check('legacy', 'Usar atendimento anterior (2.0)')}
  ${select('layout', 'Lista de eSIMs', [['', 'Seguir menu (padrão em caixas)'], ...Object.entries(models).filter(([k]) => k !== 'padrao')])}
  ${select(
    'tone',
    'Personalidade',
    tones.map((x) => [x, x]),
  )}
  ${box('voice', 'Estilo das respostas livres · sem dados pessoais')}
  ${check('names', 'Personalizar com primeiro nome no modo geral')} ${check('plain', 'Reduzir emojis nas respostas livres')}
  ${input('delay', 'Agrupar mensagens por segundos (0–6)', 3)}
  ${input('pause', 'Pausa humana em minutos (1–1440)', 30)}
  ${check('keep', 'Lembrar último plano por até 30 dias')}
  <p>Desmarcar um serviço abaixo desliga apenas a venda por conversa. Sem marcações, todos os serviços do menu ficam disponíveis.</p>
  ${[
    ['esim', 'eSIM'],
    ['servicos', 'Desbloqueios'],
    ['premium', 'Assinaturas'],
    ['hero_whatsapp', 'SMS'],
  ]
    .map(
      ([k, v]) =>
        `<label><input type="checkbox" name="services" value="${k}" ${!c.services?.length || c.services.includes(k) ? 'checked' : ''}> ${v}</label>`,
    )
    .join('')}
  <h3>Conhecimento aprovado</h3>
  ${box('faq', 'Uma linha por resposta. Exemplo «como instalar?|como instalo? => Abra os ajustes do celular…»')}
  ${box('campaign', 'Texto vigente para promoções, cupons e canais oficiais. Não aplica descontos.')}
  <h3>Custos estimados em US$</h3>
  <p>Hoje ${(Number(cost.today || 0) / 1e6).toFixed(4)} · Mês ${(Number(cost.month || 0) / 1e6).toFixed(4)} · Brasília</p>
  ${select(
    'complex',
    'Modelo para perguntas complexas no modo geral',
    styles.map((x) => [x, x]),
  )}
  ${input('daily', 'Limite diário em US$ (0 sem limite)', 0)}
  ${input('monthly', 'Limite mensal em US$ (0 sem limite)', 0)}
  <p>Estimativa local por tokens, sem descontos. Reservas preventivas podem antecipar o bloqueio. Confira a cobrança na OpenAI.</p>
  <details><summary>Perguntas para revisão</summary>${
    unanswered
      .filter((r) => !knowledge(c, r.q))
      .map((r) => '<p>' + e(r.q) + ' · ' + r.hits + '×</p>')
      .join('') || 'Nenhuma pendência'
  }</details></div>`;
  }
  async function extra(csrf) {
    const hidden = '<input type="hidden" name="csrf" value="' + csrf + '">';
    const sessions = await d.all(
      'SELECT client,summary FROM wa_ai_memory WHERE until_ms>? ORDER BY until_ms DESC LIMIT 25',
      [Date.now()],
    );
    return `<div class="card"><h2>Simulador privado</h2><p>Usa o catálogo e preço do cadastro escolhido. Sem pedidos, envios ou cobranças. Perguntas abertas podem usar a API.</p><form method="post" action="/admin/ia-whatsapp/simular">${hidden}<input required name="client" placeholder="ID do cliente"><textarea required rows="5" name="script" placeholder="Uma mensagem por linha, até 10"></textarea><button>Simular atendimento</button></form></div>
  <div class="card"><h2>Conversas recentes e memória</h2>${sessions
    .map((r) => {
      const h = JSON.parse(r.summary);
      return (
        '<p>#' +
        Number(r.client) +
        ' · ' +
        e(h.area) +
        ' · ' +
        e(
          new Date(h.lastAt).toLocaleString('pt-BR', {
            timeZone: 'America/Sao_Paulo',
          }),
        ) +
        ' · ' +
        e(h.cart?.stage || '') +
        '</p>'
      );
    })
    .join(
      '',
    )}<form method="post" action="/admin/ia-whatsapp/esquecer">${hidden}<input required name="client" placeholder="ID do cliente"><button>Apagar memória desse cadastro</button></form></div>`;
  }
  return { restore, remember, forget, meter, question, panel, extra };
}
module.exports = { desk, schema, preferences, knowledge };
