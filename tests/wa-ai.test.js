const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createAI, offers } = require('../wa-ai');
process.env.OPENAI_API_KEY = 'mock';
const n = '5511111111111',
  client = { id: 7, bot_ativo: 1 };
function fake(mode = 'on') {
  const cfg = { wa_ai_v1: JSON.stringify({ mode, phone: n }) },
    sent = [],
    alerts = [],
    calls = [];
  const d = {
    getConfig: (k, v) => cfg[k] ?? v,
    setConfig: (k, v) => (cfg[k] = v),
    session: () => null,
    get: () => client,
    menu: () =>
      ['esim', 'suporte', 'conta'].map((id) => ({ id, nome: id, ativo: 1 })),
    send: (...args) => sent.push(args),
    alert: (x) => alerts.push(x),
    run: () => {},
    all: () => [],
    understand: (input) => {
      calls.push(input);
      return { area: 'geral', fala: 'Olá!' };
    },
    escape: (x) => x,
    page: (_, v) => v,
  };
  const ai = createAI(d);
  const reply = (text = 'Oi', phone = n) => ai.reply(phone, client, text);
  return { ai, d, sent, alerts, calls, cfg, reply };
}
test('off, teste, cliente desativado e comandos', async () => {
  const f = fake('off');
  assert.equal(await f.reply(), false);
  const t = fake('test');
  assert.equal(await t.reply('oi', '55'), false);
  await t.ai.reply(n, { bot_ativo: 0 }, 'Oi');
  for (const s of ['menu', '1', '/cpf', 'cancelar']) await t.reply(s);
  assert.equal(t.calls.length, 0);
  await t.reply();
  assert.equal(t.sent.length, 1);
});
test('pausa manual individual persiste, envio automatico não pausa', async () => {
  const { ai, reply, sent, d } = fake(),
    socket = { sendMessage: () => {} };
  ai.attach(socket, () => 'auto');
  socket.sendMessage('a', {});
  const manual = (id) =>
    ai.manual(
      {
        key: { id, remoteJid: n + '@s.whatsapp.net', fromMe: true },
        messageTimestamp: Date.now() / 1000,
        message: { conversation: 'oi' },
      },
      n,
    );
  await manual('auto');
  await reply();
  await manual('manual');
  await reply();
  await reply('oi', '55');
  await createAI(d).reply(n, client, 'oi');
  assert.equal(sent.length, 2);
});
test('descarta resposta pendente após desligar, intervenção ou início de compra', async () => {
  for (const action of ['off', 'cancel', 'pix']) {
    const { ai, reply, d, sent, cfg } = fake();
    d.understand = () => {
      if (action === 'cancel') ai.cancel(n);
      if (action === 'off') cfg.wa_ai_v1 = '{"mode":"off"}';
      if (action === 'pix') d.session = () => ({ etapa: 'pix' });
      return { area: 'geral' };
    };
    await reply();
    assert.equal(sent.length, 0);
  }
});
test('dados sensíveis não saem, pedido limitado ao titular', async () => {
  const { reply, d, calls, sent, alerts } = fake();
  await reply('meu CPF 12345678901');
  assert.equal(calls.length, 0);
  assert.equal(alerts.length, 1);
  d.understand = ({ mensagem }) => {
    assert(!mensagem.includes('321'));
    return { area: 'pedido' };
  };
  d.get = (sql, params) => {
    if (sql.includes('pedidos')) {
      assert.match(sql, /revenda_id=\?/);
      assert.deepEqual(params, [7, '321']);
      return null;
    }
    return client;
  };
  await reply('meu pedido #321');
  assert(!sent.at(-1)[1].includes('321'));
});
test('preço próprio, filtro DDD e entrega manual', async () => {
  const d = {
    plans: (id) => [{ nome_plano: 'Claro 20GB', preco_revenda: id * 10 }],
    brl: String,
    ddds: () => [
      { ddd: '11', qtd: 3 },
      { ddd: '21', manual: true, minutes: 30 },
    ],
  };
  const a = { area: 'esim', operadora: 'CLARO', termo: '20 GB', ddd: '21' };
  const result = await offers(d, 7, a);
  assert.match(result, /70/);
  assert.match(result, /manual até 30/);
  assert(!result.includes('DDD 11'));
});
test('painel exige token e permite desligar sem chave', async () => {
  const { ai, cfg } = fake();
  let get, post, html, status;
  ai.routes({ get: (_, f) => (get = f), post: (_, f) => (post = f) });
  const res = {
    set() {
      return this;
    },
    send: (x) => (html = x),
    sendStatus: (x) => (status = x),
    redirect: () => {},
  };
  await get({}, res);
  await post({ body: { mode: 'off' } }, res);
  assert.equal(status, 403);
  const csrf = html.match(/name="csrf" value="([^"]+)/)[1];
  delete process.env.OPENAI_API_KEY;
  await post({ body: { mode: 'off', csrf } }, res);
  assert.equal(JSON.parse(cfg.wa_ai_v1).mode, 'off');
  process.env.OPENAI_API_KEY = 'mock';
});
test('teste aceita celular brasileiro com e sem nono dígito e preserva destino', async () => {
  const short='551198765432', long='5511998765432';
  for(const [phone,sender] of [[short,long],[long,short],[long.slice(2),short],[short.slice(2),long]]){
    const f=fake('test');
    f.cfg.wa_ai_v1=JSON.stringify({mode:'test',phone});
    await f.reply('oi',sender);
    assert.equal(f.sent[0][0],'wa:'+sender);
    for(const other of ['552198765432','551198765433','5511898765432','351198765432']){
      await f.reply('oi',other);
    }
    assert.equal(f.sent.length,1);
  }
});
