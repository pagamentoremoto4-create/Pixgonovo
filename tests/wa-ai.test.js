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

function shop(mode='test') {
  const f=fake(mode);
  f.orders=[];
  f.plan={id:9,nome_plano:'Claro 20GB',preco_revenda:25};
  f.intent={area:'esim',operadora:'Claro',termo:'20 GB',ddd:'71',comprar:true,quantidade:2};
  Object.assign(f.d,{
    plans:()=>[f.plan], ddds:()=>[{ddd:'71',qtd:3}], brl:String,
    checkout:(...args)=>f.orders.push(args),
    understand:(input,key,model)=>{f.calls.push({input,model});return f.intent;},
  });
  return f;
}
test('teste GPT-5.4 mantém oferta e só encaminha compra explícita',async()=>{
  const f=shop();
  f.intent.comprar=false;
  await f.reply('qnt ta clro 20gb 71?');
  assert.equal(f.orders.length,0);
  assert.equal(f.calls[0].model,'gpt-5.4');
  f.intent.comprar=true;
  await f.reply('qro dois');
  assert.match(f.calls[1].input.context[0].resposta,/Claro 20GB/);
  assert.deepEqual(f.orders,[['wa:'+n,client,f.plan,'71',2]]);
});
test('modo geral conserva mini e menu, teste permite 5.5',async()=>{
  const f=shop('on');
  await f.reply('quero dois');
  assert.equal(f.calls[0].model,'gpt-5.4-mini');
  assert.match(f.sent[0][1],/menu/);
  assert.equal(f.orders.length,0);
  f.cfg.wa_ai_v1=JSON.stringify({phone:n,mode:'test',testModel:'gpt-5.5'});
  await f.reply('quero dois');
  assert.equal(f.calls[1].model,'gpt-5.5');
});
test('não abre confirmação ambígua ou sem estoque',async()=>{
  for(const patch of [{ddd:''},{quantidade:0},{quantidade:4},{ddd:'11'}]){
    const f=shop();
    Object.assign(f.intent,patch);
    await f.reply('quero comprar');
    assert.equal(f.orders.length,0);
  }
  const f=shop();
  f.d.plans=()=>[f.plan,{...f.plan,id:10}];
  await f.reply('quero dois');
  assert.equal(f.orders.length,0);
});
test('pedido de humano no piloto pausa respostas',async()=>{
  const f=shop();
  await f.reply('quero atendente');
  await f.reply('oi');
  assert.equal(f.alerts.length,1);
  assert.equal(f.sent.length,1);
});
test('aceita número isolado só depois de pedir quantidade no piloto',async()=>{
  const f=shop();
  assert.equal(await f.reply('2'),false);
  f.intent.quantidade=0;
  await f.reply('quero comprar');
  f.intent.quantidade=2;
  await f.reply('2');
  assert.equal(f.orders.length,1);
});

test('nome do cadastro prevalece, fica local e não se repete',async()=>{
  const f=fake('test'), c={...client,nome:'  JOÃO DA SILVA '};
  await f.ai.reply(n,c,'boa noite','José');
  assert.match(f.sent[0][1], /^Boa noite, João!/);
  await f.ai.reply(n,c,'e aí?', 'José');
  assert.doesNotMatch(f.sent[1][1],/João|José/);
  assert.doesNotMatch(JSON.stringify(f.calls),/João|JOÃO|José|SILVA/);
});
test('usa perfil como alternativa e ignora nomes impróprios',async()=>{
  for (const profile of ['🌻 ÉRICA Souza','Cliente WhatsApp','Loja Brasil','5511999999999','contato@teste.com','Sem Nome','']){
    const f=fake('test');
    await f.ai.reply(n,{...client,nome:'Cliente WhatsApp'},'oi',profile);
    if(profile.startsWith('🌻')) assert.match(f.sent[0][1],/Olá, Érica!/);
    else assert.equal(f.sent[0][1],'Olá!');
  }
});
test('nome nas ofertas e confirmação do piloto, modo geral preservado',async()=>{
  const f=shop(), c={...client,nome:'Adriano Silva'};
  f.intent.comprar=false;
  await f.ai.reply(n,c,'tem eSIM?');
  assert.match(f.sent[0][1],/^Adriano, encontrei esta opção/);
  const g=shop();
  await g.ai.reply(n,c,'quero dois');
  assert.equal(g.orders[0].at(-1),'Adriano');
  const h=fake();
  await h.ai.reply(n,c,'boa noite');
  assert.equal(h.sent[0][1],'Olá!');
});
