const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { createAI } = require('../wa-ai');
const { schema } = require('../wa-ai-desk');
process.env.OPENAI_API_KEY = 'mock';
const client = { id: 42, bot_ativo: 1 };
async function setup(opts = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(
    "CREATE TABLE wa_ai_stats(at,area,tokens); CREATE TABLE revendas(id INTEGER,nome,bot_ativo); INSERT INTO revendas VALUES(42,'teste',1)",
  );
  const plans = Array.from({ length: 10 }, (_, i) => ({
    id: 100 + i,
    nome_plano:
      i === 8 ? 'VIVO 70GB' : i === 5 ? 'CLARO PRÉ 20GB' : 'Plano ' + i,
    preco_revenda: 30 + i,
    qtd: 4,
  }));
  const sent = [],
    actions = [],
    cfg = { wa_ai_v1: JSON.stringify({ mode: 'on', delay: 0, ...opts }) };
  const d = {
    getConfig: (k, v) => cfg[k] ?? v,
    setConfig: (k, v) => (cfg[k] = v),
    get: (s, p = []) => db.prepare(s).get(...p),
    run: (s, p = []) => db.prepare(s).run(...p),
    all: (s, p = []) => db.prepare(s).all(...p),
    plans: (id) => {
      assert.equal(id, 42);
      return plans;
    },
    groups: (rows) =>
      ['TIM', 'CLARO', 'VIVO', 'CHIP DE ATIVAÇÃO'].map((nome, i) => ({
        nome,
        id: i + 1,
        plans: rows.filter(
          (p) => (p.id < 105 ? 0 : p.id < 108 ? 1 : p.id === 108 ? 2 : 3) === i,
        ),
      })),
    session: () => null,
    menu: () => ['esim', 'suporte'].map((id) => ({ id, ativo: 1 })),
    brl: (v) => 'R$ ' + v,
    ddds: (p) =>
      p.id === 100
        ? [
            { ddd: '11', qtd: 2 },
            { ddd: '75', qtd: 2 },
          ]
        : [{ ddd: '', aleatorio: true, qtd: p.qtd }],
    send: (_, t) => sent.push(t),
    checkout: (_, c, p, ddd, q) => actions.push([p.id, ddd, q]),
    navigate: (_, c, k) => actions.push(k),
    alert: () => {},
    escape: String,
    page: (_, t) => t,
    understand: () => {
      throw Error('offline');
    },
  };
  await schema(d.run);
  await schema(d.run);
  const ai = createAI(d);
  const say = async (t, a = ai) => {
    await a.receive('abc', client, t);
    return sent.at(-1);
  };
  return { ai, d, sent, actions, plans, say };
}
test('todas as categorias, sem corte em cinco, retoma pelo ID após reinício', async () => {
  const { say, d, actions } = await setup();
  assert.match(
    await say('quais esim voce tem'),
    /TIM[^]*CLARO[^]*10\. .*VIVO 70GB — R\$ 38[^]*ATIVAÇÃO/,
  );
  const next = createAI(d);
  assert.match(await say('10', next), /Quantas/);
  await say('2', next);
  assert.deepEqual(actions, [[108, '', 2]]);
  assert.equal(d.all('SELECT * FROM wa_ai_memory').length, 0);
});
test('esgotado não troca de produto, 9 e 0 navegam', async () => {
  const { say, plans, actions } = await setup();
  await say('esims');
  plans[0].qtd = 0;
  assert.match(await say('1'), /saiu do estoque/);
  await say('9');
  await say('esims');
  await say('0');
  assert.deepEqual(actions, ['mine', 'home']);
});
test('DDD, quantidade e preço são revalidados', async () => {
  const { say, plans, actions } = await setup();
  await say('esim');
  assert.match(await say('1'), /75/);
  await say('75');
  assert.match(await say('3'), /indisponível/);
  plans[0].preco_revenda = 80;
  assert.match(await say('2'), /preço mudou/);
  assert.equal(actions.length, 0);
  await say('sim');
  assert.deepEqual(actions, [[100, '75', 2]]);
});
test('pedidos por texto e erros de digitação', async () => {
  const { say, actions } = await setup();
  await say('quero dois da claro 20GB');
  await say('quero 1 vivon');
  assert.deepEqual(actions, [
    [105, '', 2],
    [108, '', 1],
  ]);
});
test('FAQ, orçamento e pausa humana', async () => {
  const { say, sent } = await setup({
    faq: 'como instalar? => Vá aos ajustes',
    daily: 0.00001,
  });
  assert.match(await say('como instalar?'), /ajustes/);
  assert.match(await say('alguma novidade'), /limitado/);
  await say('atendente');
  await say('quero vivo');
  assert.equal(sent.length, 3);
});
test('mensagens rápidas agrupadas', async () => {
  const { say, sent } = await setup({ delay: 0.03 });
  await say('oi');
  await say('quais esim tem');
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(sent.length, 1);
  assert.match(sent[0], /VIVO/);
});
test('simulador com CSRF sem checkout ou mensagens', async () => {
  const { ai, d, sent, actions } = await setup();
  const routes = {};
  ai.routes({
    get: (k, f) => (routes[k] = f),
    post: (k, f) => (routes[k + 'post'] = f),
  });
  let result;
  const res = {
    set() {
      return this;
    },
    send: (t) => (result = t),
    sendStatus: (t) => (result = t),
  };
  const url = '/admin/ia-whatsapp';
  await routes[url]({}, res);
  const csrf = result.match(/name="csrf" value="([^"]+)"/)[1];
  const sim = routes[url + '/simularpost'];
  await sim({ body: {} }, res);
  assert.equal(result, 403);
  await sim({ body: { csrf, client: 42, script: 'esim\n10\n2\n1' } }, res);
  assert.match(result, /Prévia.*VIVO.*76/);
  assert.deepEqual(
    [actions, sent, d.all('SELECT * FROM wa_ai_memory')],
    [[], [], []],
  );
});
test('quero 2 após a lista escolhe o segundo plano, sem inferir duas unidades', async () => {
  const { say, actions } = await setup();
  await say('esim');
  assert.match(await say('quero 2'), /Quantas unidades/);
  assert.equal(actions.length, 0);
  await say('1');
  assert.deepEqual(actions, [[101, '', 1]]);
});
test('cancelar ou alterar a quantidade por texto não aciona pagamento', async () => {
  const { createEsimBulkFlow } = require('../esim-bulk-flow');
  let state = {
    etapa: 'esim38_confirm',
    plano: { id: 1 },
    quantidade: 1,
    ddd: '11',
    waPaymentMode: 'wallet',
  };
  const flow = createEsimBulkFlow({
    load: () => state,
    save: (_, s) => (state = s),
    available: () => 5,
    get: () => ({ id: 1, saldo: 100 }),
    price: () => 20,
    postpaid: () => false,
    show: () => {},
    cancel: () => (state = null),
  });
  await flow.message('wa:abc', client, 'quero duas unidades');
  assert.equal(state.totalPedido, 40);
  assert.equal(state.etapa, 'esim38_confirm');
  await flow.message('wa:abc', client, 'trocar quantidade');
  assert.equal(state.etapa, 'esim38_quantity');
  await flow.message('wa:abc', client, 'cancelar');
  assert.equal(state, null);
});
