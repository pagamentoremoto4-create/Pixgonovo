'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {keys,variant,themes,sizes,startEmoji}=require('../menu-library')
function fixture(){
 const sent=[],routes={},db={},admin=71
 const bot={
  sendMessage:async(id,text,o)=>{assert.equal(id,admin);sent.push({text,...o});return {message_id:sent.length}},
  answerCallbackQuery:async()=>{},getMe:async()=>({username:'CentralUnlocker_bot'}),
  getStickerSet:async()=>({stickers:Object.values(startEmoji).map((emoji,i)=>({emoji,is_animated:true,custom_emoji_id:String(10000+i)}))}),
  _request:async(method,opts)=>{
   assert.equal(method,'getCustomEmojiStickers')
   assert.equal(opts.form.custom_emoji_ids,'["987654321"]')
   return [{custom_emoji_id:'987654321'}]
  }
 }
 const dep={admin,bot:()=>bot,getConfig:async(k,d)=>db[k]??d,setConfig:async(k,v)=>{db[k]=v}}
 const editor=require('../menu-editor')(dep)
 editor.mount({get:(p,f)=>routes.get=f,post:(p,f)=>routes.post=f},(_,html)=>html)
 async function web(query,body){
  const res={set(){},status(n){this.code=n;return this},sendStatus(n){this.code=n},send(html){this.html=html},redirect(n){this.code=n}}
  await routes[body?'post':'get']({query,body},res)
  return res
 }
 const user=(id=admin,type='private')=>({from:{id},chat:{id,type}})
 const tap=(action,id,type)=>editor.callback({...user(id,type),message:user(id,type),data:'cuico:'+action})
 const save=()=>sent.at(-1).reply_markup.inline_keyboard.flat().find(b=>b.callback_data.startsWith('cuico:save:')).callback_data.slice(6)
 return {web,sent,tap,user,save,editor,dep,bot,read:()=>JSON.parse(db.bot1_menu_choices_v1||'{}')}
}
test('Only the private administrator can edit, with explicit confirmation',async()=>{
 const {editor,tap,sent,read,user,save}=fixture()
 await tap('reset',33);await tap('list',71,'group')
 assert.equal(await editor.command({...user(33),text:'/icones'}),false)
 assert.equal(sent.length,0)
 await editor.command({...user(),text:'/icones'})
 assert.equal(sent.at(-1).reply_markup.inline_keyboard.length,11)
 await tap('pick:1')
 await tap('preview:1:3:neon:normal')
 assert.deepEqual(read(),{})
 const action=save()
 await tap(action,33)
 assert.deepEqual(read(),{})
 await tap(action)
 assert.equal(read().hero_sms_apps.id,'10003')
 await tap('reset');await tap(save())
 await tap(action)
 assert.deepEqual(read(),{})
})
test('Custom reply is verified, saved and applied to one live menu button',async()=>{
 const {editor,user,save,tap,dep,bot}=fixture()
 await tap('own:1')
 const m={...user(),entities:[{type:'custom_emoji',custom_emoji_id:'987654321'}]}
 assert.equal(await editor.command(m),false)
 await editor.command({...m,reply_to_message:{message_id:1}})
 await tap(save())
 let buttons
 bot.sendAnimation=async(id,v,o)=>{buttons=o.reply_markup.inline_keyboard.flat()}
 const menu=require('../neon-bot1')({get(){},post(){}},71,'',()=>bot,{...dep,prepare:async()=>{},customer:async id=>({telegram_id:id,status:'ATIVA'}),button:(text,callback_data)=>({text,callback_data})})
 await menu.home(81)
 assert.equal(buttons[1].icon_custom_emoji_id,'987654321')
 assert.equal(buttons[1].callback_data,'nitro:hero_sms_apps')
 assert.equal(buttons.length,8)
 assert.equal(buttons[7].url,require('../official-channel').button.url)
})
test('Web preview, CSRF, invalid values, restore and persistence across channels',async()=>{
 const {web,read,tap,save}=fixture()
 const page=await web({})
 const csrf=page.html.match(/name="csrf" value="(.*?)"/)[1]
 assert.equal((await web({},{})).code,403)
 assert.equal((await web({},{csrf,op:'preview',i:'0',n:'1',theme:'__proto__',size:'large'})).code,400)
 for(let i=0;i<9;i++)assert.equal((await web({i:String(i)})).html.match(/<svg/g).length,9)
 const result=await web({},{csrf,op:'preview',i:'8',n:'2',theme:'premium',size:'small'})
 assert.deepEqual(read(),{})
 const nonce=result.html.match(/name="nonce" value="(.*?)"/)[1]
 await tap('save:'+nonce)
 assert.deepEqual(read(),{})
 assert.equal((await web({},{csrf,op:'save',nonce})).code,303)
 assert.equal(read().channel.theme,'premium')
 await tap('default:8');await tap(save())
 assert.deepEqual(read(),{})
})
test('All 81 generated stickers fit the Telegram size limit and render in the panel',()=>{
 for(const theme in themes)for(const size in sizes)for(const key of keys){
  assert(variant(key,theme,size).length<65536)
  assert.match(require('../menu-preview')(key,theme,size),/<animate/)
 }
})
