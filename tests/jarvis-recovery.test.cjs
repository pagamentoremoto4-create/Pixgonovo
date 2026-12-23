const test=require('node:test')
const assert=require('node:assert/strict')
const service=require('../jarvis-eventos.cjs')
const latest=()=>service.resumo().eventos[0].estado
test('retries only busy statements', async()=>{
 let n=0
 const x=await service.tentar('sqlite',async()=>{if(!n++)throw {code:'SQLITE_BUSY'};return 4})
 assert.equal(x,4);assert.equal(n,2);assert.equal(latest(),'normalizado')
 n=0
 await assert.rejects(service.tentar('sqlite',async()=>{n++;throw Error('invalid')}))
 assert.equal(n,1);assert.equal(latest(),'revisar')
})
test('limits catalog retries and does not retry authentication failures',async()=>{
 for(const [status,count] of [[503,3],[401,1]]){
  let n=0
  await assert.rejects(service.tentar('estoque',async()=>{n++;throw {status}}))
  assert.equal(n,count);assert.equal(latest(),'revisar')
 }
})
test('confirms return only for matching source',async()=>{
 const bot={getUpdates:async()=>[]}
 service.telegram(bot)
 service.conexao('telegram',bot,false)
 service.conexao('whatsapp',{},true)
 assert.equal(latest(),'falha')
 await bot.getUpdates()
 assert.equal(latest(),'normalizado')
})
