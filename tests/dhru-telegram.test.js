'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const dhruTelegram=require('../dhru-telegram');
const src=require('node:fs').readFileSync(require.resolve('../index.js'),'utf8');
const functions=['dhruCampoLabelPt','dhruChaveResultadoPt','limparResultadoDhru','consultaFormatarDhruPrivado','enviarTexto'].map(name=>{
  const i=src.search(new RegExp('(?:async )?function '+name+'\\('));
  assert.ok(i>=0);
  return src.slice(i,src.indexOf('\n}',i)+2);
}).join('\n');
function fixture(){
  const tg=[],wa=[];
  const ctx={dhruTelegram,tgBot:{sendMessage:async(id,text,opts)=>{tg.push({text,opts});return {message_id:1};}},
    isTgJid:x=>x.startsWith('tg:'),tgIdFromJid:x=>x.slice(3),enviarWhatsAppTexto:async(_,s)=>wa.push(s)};
  vm.runInNewContext(functions,ctx);
  return {tg,wa,format:ctx.consultaFormatarDhruPrivado,send:ctx.enviarTexto};
}
test('Short and multiline results in Portuguese without the supplier receipt',()=>{
  const {format}=fixture();
  assert.equal(format('Product: Demo\nOrder: XYZ\nQuantity: 1\nResult:\nUnlocked\n*Date: 2026*'),'Desbloqueado');
  assert.equal(format('Unpaid payments'),'Pagamentos pendentes');
  assert.equal(format('Wrong IMEI Or Service Down'),'IMEI incorreto ou serviço indisponível');
  assert.equal(format('Model: iPhone 15<br>IMEI Number: 000123<br>Serial: ON<br>iCloud Status: Clean'), 'Modelo: iPhone 15\nIMEI 1: 000123\nNúmero de série: ON\nStatus do iCloud: Limpo');
  assert.equal(format('Unlock Code: 001002\nSerial: CLEAN\nhttps://example.com/abc'),'Código de Desbloqueio: 001002\nNúmero de série: CLEAN\nhttps://example.com/abc');
});
test('Only Telegram gets a native copy block, with no wrapper, no financial metadata',async()=>{
  const {send,tg,wa}=fixture();
  const opts={dhruTelegramResult:'Unlocked'};
  await send('tg:123','pedido e saldo',opts);
  await send('wa:123','pedido e saldo',opts);
  await send('tg:123','menu');
  assert.deepEqual(wa,['pedido e saldo']);
  assert.equal(tg[0].text,'Desbloqueado');
  assert.equal(tg[1].text,'menu');
  assert.equal(tg[1].opts.entities,undefined);
  assert.equal(tg[0].opts.entities[0].type,'pre');
});
for(const size of [8,256,257,700,4095,4096,4097,12000]){
  test('Exact copy of '+size+' UTF16 units',async()=>{
    const input='X'.repeat(size);
    const {tg,send}=fixture();
    await send('tg:123','ignore',{dhruTelegramResult:input});
    assert.equal(tg.length,Math.ceil(size/4096));
    assert.equal(tg.map(x=>x.text).join(''),input);
    for(const {text,opts} of tg){
      assert.ok(text.length<=4096);
      assert.deepEqual(opts.entities,[{type:'pre',offset:0,length:text.length}]);
    }
  });
}
test('Emoji and line breaks survive multi-part results',()=>{
  const input='a'.repeat(4095)+'😀'+'\nModelo: & <> 🟩'.repeat(650);
  const parts=dhruTelegram.blocks(input);
  assert.equal(parts.map(p=>p.text).join(''),input);
  assert.ok(parts.every(p=>p.text.isWellFormed()));
});
