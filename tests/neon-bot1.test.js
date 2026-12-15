const test=require('node:test'),assert=require('node:assert/strict')
const install=require('../neon-bot1'),calls=[],app={get(){},post(){}}
const menu=install(app,71,'',()=>({answerCallbackQuery:async()=>{}}),{standard:id=>calls.push(id),customer:id=>({telegram_id:id,status:'ATIVA'})})
test('entrada e retorno usam o menu nativo para todos',async()=>{
 for(const id of [71,72,2**52+72])assert.equal(await menu.home(id),false)
 assert.equal(await menu.command({text:'/start',from:{id:72},chat:{id:72,type:'private'}}),false)
 assert.equal(await menu.command({text:'/menu',from:{id:72},chat:{id:72,type:'private'}}),false)
})
test('atalhos antigos voltam ao chat e o outro bot segue intacto',async()=>{
 assert(await menu.command({text:'/novo',from:{id:72},chat:{id:72,type:'private'}}))
 assert(await menu.callback({data:'nitro:premium',from:{id:71},message:{chat:{id:71,type:'private'}}}))
 assert.equal(await menu.command({text:'/novo',from:{id:2**52+72},chat:{id:2**52+72,type:'private'}}),false)
 assert.deepEqual(calls,[72,71])
})
