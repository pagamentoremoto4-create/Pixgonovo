const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../index.js'),'utf8');
const start = source.indexOf('function proWhatsAppState');
const code = source.slice(start,source.indexOf('</html>',start)+11);
const sessions = new Map();
const {page,proWhatsAppState} = vm.runInNewContext(code+'\n;({page,proWhatsAppState})',{
  whatsappSessoes:sessions, TEMAS_PAINEL:{}, temaAtual:()=> 'command-blue',
  PAINEL_BG_MODE:'soft', PAINEL_EFEITOS:false, safeHtml:String
});
const html = page('Teste','');
const routes = [
  "/admin",
  "/admin/anuncios",
  "/admin/apis",
  "/admin/backup",
  "/admin/bot-telegram-integrado",
  "/admin/central-avisos",
  "/admin/comunidade",
  "/admin/config",
  "/admin/consultas-assinatura",
  "/admin/consultavip",
  "/admin/dados-internos-imei",
  "/admin/destinatarios-avisos",
  "/admin/diagnostico-trafego",
  "/admin/esim",
  "/admin/esim-compartilhado",
  "/admin/financeiro",
  "/admin/logout",
  "/admin/mensagens",
  "/admin/menu-whatsapp",
  "/admin/ofertas",
  "/admin/pagamentos-config",
  "/admin/pedidos",
  "/admin/premium",
  "/admin/relatorios",
  "/admin/revendas",
  "/admin/servicos",
  "/admin/temas",
  "/admin/whatsapp"
];
test('Pro preserves the 28 destinations across eight groups',()=>{
  const nav=html.match(/<nav class="pro-nav"[^>]*>([\s\S]*?)<\/nav>/)[1];
  assert.equal(nav.match(/class="nav-block"/g).length,8);
  assert.deepEqual([...nav.matchAll(/href="([^"]+)"/g)].map(m=>m[1]).sort(),routes);
  new vm.Script(html.split('<script>').at(-1).split('</script>')[0]);
});
test('WhatsApp requires a connected session with a socket',()=>{
  assert.equal(proWhatsAppState(),'Desconhecido');
  sessions.set(1,{conectado:true});
  assert.equal(proWhatsAppState(),'Desconectado');
  sessions.set(2,{conectado:true,socket:{}});
  assert.equal(proWhatsAppState(),'Conectado (1)');
  sessions.clear();
});
test('mobile search, accents, empty result, reset and logout guard',()=>{
  const groups=[...html.matchAll(/<div class="nav-block"><strong>(.*?)<\/strong>([\s\S]*?)<\/div>/g)].map(m=>{
    const links=[...m[2].matchAll(/title="([^"]+)" .*?href="([^"]+)"/g)].map(a=>({
      textContent:a[1],pathname:a[2],click(){selected=this.pathname;},setAttribute(){}
    }));
    return {links,querySelector:()=>({textContent:m[1]}),querySelectorAll:()=>links};
  });
  const links=groups.flatMap(g=>g.links);
  const visible=()=>links.filter(a=>!a.hidden);
  const nav={querySelectorAll:q=>q==='.nav-block'?groups:q==='a'?links:visible()};
  const handlers={},classes=new Set(['side-collapsed']);
  let selected=null;
  const input={closest:()=>nav,focus(){},select(){},addEventListener:(k,f)=>handlers[k]=f};
  const empty={};
  const document={getElementById:id=>id==='navEmpty'?empty:input};
  classes.remove=classes.delete;
  const script=html.slice(html.indexOf('const filter=document'),html.indexOf('function updateClock'));
  vm.runInNewContext(script,{document,layout:{classList:classes},innerWidth:390,location:{pathname:'/admin'}});
  handlers.click();
  assert.ok(classes.has('mobile-open')&&!classes.has('side-collapsed'));
  for(const [term,count] of [['naoexiste',0],['comunicacao',4],['sair',1],['trafego',1]]){
    input.value=term;
    handlers.input();
    assert.equal(visible().length,count);
    assert.equal(empty.hidden,count>0);
    handlers.keydown({key:'Enter'});
    assert.equal(selected,term==='trafego'?'/admin/diagnostico-trafego':null);
  }
  handlers.keydown({key:'Escape'});
  assert.equal(visible().length,28);
});
