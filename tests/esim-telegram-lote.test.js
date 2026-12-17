'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {VALID,agreed,breakdown}=require('../esim-ddd-reader');
const source=require('fs').readFileSync(require.resolve('../index.js'),'utf8');
function section(start,end){
  const i=source.indexOf(start),j=source.indexOf(end,i);
  assert.ok(i>=0 && j>i);
  return source.slice(i,j);
}
test('Telegram: concurrent collection, review, invalid DDD, missing only and all',async()=>{
  const sessions=new Map([[1,{etapa:'estoque_lote_coleta',itens:[]}]]);
  const bot={sendMessage:async(id,text,options)=>({text,options})};
  const run=new Function('adminSessao','tgBot','validStockDdds','esimDddBreakdown40',`
    const msg={chat:{id:1}},adminKey=1,fromAdmin=1,chatId=1;
    const salvarArquivoTelegramEmEsim=async m=>({filePath:m.file});
    const prepararQrEsimParaEstoque=async hash=>({hash});
    const esimDddReader40={read:async file=>file==='a'?'11':''};
    ${section('async function limparDraftTelegram40','// V39:')}
    return async function(data,txt='',file){
      const sessAdmin=adminSessao.get(1),low=txt;
      msg.file=file;
      ${section("if(data==='admstock_lote_finalizar'","if(data==='admstock_lote_confirm'")}
      ${section("if(sessAdmin.etapa==='estoque_lote_coleta'","if(sessAdmin.etapa==='esimop_nova_nome'")}
    }
  `)(sessions,bot,VALID,breakdown);
  const uploads=['a','b'].map(file=>run('','',file));
  assert.match((await run('admstock_lote_finalizar')).text,/processando/);
  await Promise.all(uploads);
  const review=await run('admstock_lote_finalizar');
  const buttons=review.options.reply_markup.inline_keyboard.flat();
  await run(buttons.find(b=>b.text.includes('não identificados')).callback_data);
  assert.match((await run('','20')).text,/inválido/);
  assert.match((await run('','75')).text,/DDD 11: 1.*DDD 75: 1/s);
  await run(buttons.find(b=>b.text.includes('manual')).callback_data);
  assert.match((await run('','21')).text,/DDD 21: 2/);
  assert.deepEqual(sessions.get(1).itens.map(i=>i.arq.filePath),['a','b']);
});
test('DDD in parentheses still requires agreement',()=>{
  const sample={text:'DDD (75)',confidence:94};
  assert.equal(agreed(sample,sample),'75');
  assert.equal(agreed(sample,{...sample,text:'11'}),'');
});
