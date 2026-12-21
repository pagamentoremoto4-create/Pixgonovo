'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {list,details}=require('../consultavip-radar')
const rows=['check','xiaomi','converter','blacklist','icloud','simlock','tmobile','tcheck','teste','icloud1'].map((name,i)=>({
 id:i+1,comando:'/'+name,servico_id:[450,676,457,479,450,1180,462,450,451,450][i]
}))
const config={all:async()=>[{chave:'TG_ICON_WHATSAPP_SMS',valor:'123'},{chave:'TG_ICON_ADMIN',valor:'456'}]}
const sendAnimation=async(uid,file,options)=>options.reply_markup.inline_keyboard
test('seven distinct full-width services, correct routes and no unrelated icons',async()=>{
 const menu=await list({sendAnimation},config,'1',rows,0)
 const items=menu.slice(0,-1)
 assert.ok(items.every(r=>r.length===1&&!r[0].icon_custom_emoji_id))
 assert.deepEqual(items.map(([b])=>b.callback_data),[5,2,3,4,6,7,9].map(id=>'cv44_device_'+id))
 assert.deepEqual(items.map(([b])=>b.text.split(' ')[0]),['☁️','🟠','🔄','🛡️','🔒','📶','🔍'])
 assert.match(items[3][0].text,/BLACKLIST/)
 assert.match(items[6][0].text,/Modo perdido/)
 assert.ok(details(rows[7]).mismatch)
})
test('alternate route remains available and unknown services paginate',async()=>{
 const other=Array.from({length:10},(_,i)=>({servico_id:2000+i,id:20+i,comando:'/extra'+i}))
 const menu=await list({sendAnimation},config,'1',[rows[0],...other],0)
 assert.equal(menu[0][0].callback_data,'cv44_device_1')
 assert.equal(menu.at(-2)[0].callback_data,'cv44_devices_1')
})
test('only service-specific animation, native fallback on rejection',async()=>{
 let attempts=0
 const bot={sendAnimation:async(...args)=>{
  const menu=await sendAnimation(...args)
  if(!attempts++){
   assert.equal(menu[0][0].icon_custom_emoji_id,'789')
   throw Object.assign(new Error('invalid emoji'),{response:{statusCode:400}})
  }
  return menu
 }}
 const menu=await list(bot,{all:async()=>[{chave:'TG_ICON_CV_XIAOMI',valor:'789'}]},'1',[rows[1]],0)
 assert.match(menu[0][0].text,/^🟠 XIAOMI/)
})
test('rapid taps share one delayed text menu after Telegram 429',async()=>{
 let uploads=0,sends=0
 const limited={response:{statusCode:429,body:{parameters:{retry_after:0}}}}
 const bot={async sendAnimation(){uploads++;throw limited},async sendMessage(uid,text,options){
  if(++sends===1)throw limited
  return options.reply_markup.inline_keyboard
 }}
 const [a,b]=await Promise.all([1,2].map(()=>list(bot,config,'1',rows,0)))
 assert.equal(uploads,1)
 assert.equal(sends,2)
 assert.equal(a,b)
 assert.equal(a[0][0].callback_data,'cv44_device_5')
})
test('reuse Telegram file id within the same bot',async()=>{
 const files=[]
 const bot={async sendAnimation(uid,file){files.push(file);return {animation:{file_id:'cached'}}}}
 await list(bot,config,'1',rows,0)
 await list(bot,config,'2',rows,0)
 assert.equal(files[1],'cached')
})
test('buttons arrive before media and survive a rejected animation',async()=>{
 const calls=[]
 const bot={
  async sendMessage(uid,text,opts){calls.push('buttons');assert.equal(opts.reply_markup.inline_keyboard.length,8);return {message_id:88}},
  async editMessageMedia(media,opts){calls.push('gif');assert.equal(opts.message_id,88);throw Object.assign(new Error(),{response:{statusCode:429}})}
 }
 assert.equal((await list(bot,config,'1',rows,0)).message_id,88)
 assert.deepEqual(calls,['buttons','gif'])
})
