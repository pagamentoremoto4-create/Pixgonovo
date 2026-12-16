'use strict';

const types = {
  TESTE:'Teste de aviso', NOVO_SERVICO:'Novo serviço', ESIM:'Pedido eSIM', PAGAMENTO:'Pagamento',
  FINALIZADO:'Serviço finalizado', CANCELADO:'Cancelamento', legacy:'Último registro anterior',
  ad:'Anúncio', pedido:'Venda', hero:'Venda SMS', consulta:'Consulta', stock:'Reposição eSIM'
};
const destinations = {
  TELEGRAM:'Telegram', WHATSAPP:'WhatsApp', admin:'Telegram · Administração',
  tg_official:'Telegram · Canal oficial', tg_ads:'Telegram · Anúncios',
  tg_public:'Telegram · Divulgação', tg_sales:'Telegram · Grupo de vendas',
  wa_sales:'WhatsApp · Grupo de vendas', wa_ads:'WhatsApp · Anúncios',
  group:'Telegram · Canal ou grupo', customer:'Telegram · Cliente'
};
const states = {
  sent:['Enviado','ok'], failed:['Falha','bad'], blocked:['Falha · bloqueado','bad'],
  pending:['Pendente','wait'], sending:['Em envio','wait'], retry:['Nova tentativa','wait'],
  uncertain:['Sem confirmação','check'], removed:['Removido','other'],
  destination_changed:['Destino alterado','other'], dismissed:['Ignorado','other']
};
const pick=(dict,key,fallback)=>Object.hasOwn(dict,key)?dict[key]:fallback;
const dateFormat=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Bahia',dateStyle:'short',timeStyle:'medium'});
function formatTime(value){
  const date=new Date(String(value).replace(' ','T')+'Z');
  return Number.isFinite(date.getTime())?dateFormat.format(date):'Sem horário';
}

function createNoticeHistory({run,all}){
  let ready;
  function init(){
    if(!ready)ready=(async()=>{
      await run(`CREATE TABLE IF NOT EXISTS admin_notice_history(
        id INTEGER PRIMARY KEY, recipient INTEGER, channel TEXT, kind TEXT, state TEXT,
        stamp TEXT DEFAULT CURRENT_TIMESTAMP)`);
      // One snapshot per recipient. Never import the provider error or message body.
      await run(`CREATE UNIQUE INDEX IF NOT EXISTS admin_notice_legacy
        ON admin_notice_history(recipient) WHERE kind='legacy'`);
      await run(`INSERT OR IGNORE INTO admin_notice_history(recipient,channel,kind,state,stamp)
        SELECT id,CASE WHEN canal IN ('TELEGRAM','WHATSAPP') THEN canal ELSE 'unknown' END,
        'legacy',CASE WHEN ultimo_status='SUCESSO' THEN 'sent'
          WHEN ultimo_status LIKE 'ERRO%' THEN 'failed' ELSE 'uncertain' END,ultimo_envio
        FROM destinatarios_avisos WHERE ultimo_envio IS NOT NULL AND ultimo_envio!=''
        AND NOT EXISTS(SELECT 1 FROM admin_notice_history h WHERE h.recipient=destinatarios_avisos.id)`);
    })().catch(err=>{ready=null;throw err});
    return ready;
  }
  async function record(recipient,channel,kind,state){
    try{
      await init();
      await run('INSERT INTO admin_notice_history(recipient,channel,kind,state) VALUES(?,?,?,?)',
        [Number.isSafeInteger(recipient)?recipient:null,
         Object.hasOwn(destinations,channel)?channel:'unknown',
         Object.hasOwn(types,kind)?kind:'unknown',
         Object.hasOwn(states,state)?state:'uncertain']);
    }catch{console.warn('NOTICE_HISTORY_WRITE_FAILED')}
  }
  async function read(){
    const rows=[], missing=[];
    async function source(label,query,prepare){
      try{
        if(prepare)await prepare();
        rows.push(...await all(query));
      }catch{missing.push(label)}
    }
    await source('Avisos privados',`SELECT 'private' AS scope,recipient,channel,kind,state,stamp,
      'Registro' AS clock FROM admin_notice_history ORDER BY id DESC LIMIT 200`,init);
    await source('Publicações',`SELECT 'public' AS scope,slot AS channel,
      CASE WHEN instr(event_key,':')>0 THEN substr(event_key,1,instr(event_key,':')-1) ELSE '' END AS kind,
      state,updated_at AS stamp,'Atualização' AS clock
      FROM community_outbox ORDER BY updated_at DESC,id DESC LIMIT 200`);
    await source('Reposições',`SELECT CASE WHEN o.kind='group' THEN 'public' ELSE 'private' END AS scope,
      o.kind AS channel,'stock' AS kind,o.state,e.created_at AS stamp,'Criação' AS clock
      FROM esim38_restock_outbox o JOIN esim38_restock e ON e.id=o.event_id
      ORDER BY o.id DESC LIMIT 200`);
    return {rows:rows.sort((a,b)=>String(b.stamp).localeCompare(String(a.stamp))),missing};
  }
  return {record,read};
}

function renderNoticeHistory({rows,missing=[]}){
  const entries=rows.map(r=>{
    const [label,tone]=pick(states,r.state,states.uncertain);
    const target=pick(destinations,r.channel,'Destino não identificado');
    const suffix=Number.isSafeInteger(r.recipient)?' · Cadastro '+r.recipient:'';
    const clock=['Criação','Atualização','Registro'].includes(r.clock)?r.clock:'Registro';
    const scope=r.scope==='public'?'public':'private';
    return `<tr data-scope="${scope}" data-tone="${tone}">
      <td>${formatTime(r.stamp)}<small>${clock}</small></td>
      <td>${target}${suffix}</td><td>${pick(types,r.kind,'Não informado')}</td>
      <td><b class="nh-state">${label}</b></td></tr>`;
  });
  return `<style>
  #nh{max-width:100%;min-width:0}#nh h1{font-size:clamp(24px,3vw,34px);margin:0 0 8px}
  #nh p,#nh small{color:#abb9b4;line-height:1.55}#nh small{display:block}
  #nh .nh-bar{display:flex;align-items:center;flex-wrap:wrap;gap:10px;margin:20px 0}
  #nh button,#nh select{width:auto;margin:0;padding:11px 14px;border-radius:10px;background:#111b1a;border:1px solid #45534e;color:white;cursor:pointer}
  #nh button[aria-pressed=true]{border-color:var(--accent,#8ded92);color:var(--accent,#8ded92)}
  #nh [hidden]{display:none!important}#nh .nh-scroll{overflow-x:auto}
  #nh table{width:100%;min-width:650px}#nh td,#nh th{padding:14px;text-align:left}
  #nh .nh-state{color:#cad5e2}#nh [data-tone=ok] b{color:#74eeac}
  #nh [data-tone=bad] b{color:#ff9999}#nh [data-tone=wait] b{color:#ffda86}
  #nh [data-tone=check] b{color:#a9caff}#nh a{color:inherit;text-decoration:underline}
  </style><section id="nh" class="card">
  <h1>Central de Avisos</h1><p>Horário da Bahia · Até 200 registros recentes por fonte</p>
  ${missing.length?'<p role="alert">Fontes indisponíveis: '+missing.join(', ')+'. Histórico parcial.</p>':''}
  <div class="nh-bar"><button type="button" data-tab="private" aria-pressed="true">Privados</button>
  <button type="button" data-tab="public" aria-pressed="false">Públicos</button>
  <select aria-label="Resultado"><option value="">Todos os resultados</option><option value="ok">Enviados</option>
  <option value="wait">Pendentes e em andamento</option><option value="bad">Falhas</option>
  <option value="check">Sem confirmação</option><option value="other">Outros</option></select>
  <span role="status"></span></div>
  <div class="nh-scroll"><table><thead><tr><th>Data e hora</th><th>Destino</th><th>Tipo</th><th>Resultado</th></tr></thead>
  <tbody>${entries.join('')}</tbody></table></div><p id="nhEmpty" hidden>Nenhum registro para esta seleção.</p>
  <p>Enviado indica sucesso informado pelo canal. A leitura pelo destinatário não é verificada.
  As filas mostram o último estado. Para reposições, o horário é o de criação do evento.</p>
  <div class="nh-bar"><a href="/admin/destinatarios-avisos">Destinatários de avisos</a>
  <a href="/admin/comunidade">Canais e vendas</a></div></section>
  <script>(function(){
    const root=document.getElementById('nh'),filter=root.querySelector('select');
    const tabs=root.querySelectorAll('button[data-tab]');
    let scope='private';
    function show(){
      let count=0;
      tabs.forEach(t=>t.setAttribute('aria-pressed',String(t.dataset.tab===scope)));
      root.querySelectorAll('tbody tr').forEach(row=>{
        row.hidden=row.dataset.scope!==scope || !!filter.value && row.dataset.tone!==filter.value;
        if(!row.hidden)count++;
      });
      root.querySelector('[role=status]').textContent=count+(count===1?' registro':' registros');
      root.querySelector('#nhEmpty').hidden=count>0;
    }
    tabs.forEach(t=>t.onclick=()=>{scope=t.dataset.tab;show()});
    filter.onchange=show;show();
  })()</script>`;
}
module.exports={createNoticeHistory,renderNoticeHistory};
