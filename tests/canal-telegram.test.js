const test=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {create,captions,GROUP}=require('../canal-telegram');
const art=require('../canal-telegram-art.json');
const url='https://t.me/+demonstracao1234';
function fixture(){
 const db=new DatabaseSync(':memory:'),sent=[];
 let time=100000;
 const bots=['CentralUnlocker_bot','ESIMQRCODE_bot'].map((username,i)=>({
 getMe:async()=>({username,id:70+i}),getChat:async id=>({id,title:'Centralunlocker Avisos',type:'group'})
 }));
 const d={art,now:()=>time,bots:async()=>bots,lists:async()=>[['1','2','2','-456','4503599627370499'],['2','3','3']],
 run:(q,p=[])=>db.prepare(q).run(...p),get:(q,p=[])=>db.prepare(q).get(...p),all:(q,p=[])=>db.prepare(q).all(...p),
 wait:async()=>{},photo:async(bot,id,b,opts)=>{sent.push({i:bots.indexOf(bot),id,b,opts});return {message_id:sent.length}}};
 return {d,sent,c:create(d),advance:n=>time+=n};
}
test('Sem ativação não envia. Uma rodada por dia e por ID, inclusive após reinício',async()=>{
 const {d,sent,c,advance}=fixture();await c.tick();assert.equal(sent.length,0);await c.activate(url);
 for(let i=0;i<6;i++){
   await Promise.all([c.tick(),c.tick()]);await create(d).tick();
   const batch=sent.slice(i*4);assert.deepEqual(batch.map(r=>r.id),[GROUP,'1','2','3']);
   assert.deepEqual(batch.map(r=>r.i),[0,0,0,1]);assert.equal(batch[0].opts.reply_markup.inline_keyboard.length,1);
   for(const x of batch){assert.equal(x.opts.caption,captions[i%5]);assert.ok(x.opts.caption.length<1024);assert.equal(x.b.toString('base64'),art[i%5]);assert.equal(x.opts.reply_markup.inline_keyboard[0][0].url,url)}
   advance(86399999);await c.tick();assert.equal(sent.length,(i+1)*4);advance(1);
 }
});
test('Pausa e cancelamento de convites nos dois bots',async()=>{
 const {c,sent}=fixture();await c.activate(url);await c.pause();await c.tick();assert.equal(sent.length,0);
 await c.stop({from:{id:2},message:{chat:{type:'private',id:2}},data:'canal_tg_stop'},{answerCallbackQuery:async()=>{}});
 await c.activate();await c.tick();assert.deepEqual(sent.map(x=>x.id),[GROUP,'1','3']);
});
test('Bot errado ou grupo incorreto impedem disparo',async()=>{
 const {c,d,sent}=fixture();const bots=await d.bots();bots[1].getMe=async()=>({username:'co1nsulta_bot'});
 await assert.rejects(c.activate(url),/bots/);await c.tick();assert.equal(sent.length,0);
});
test('Falha incerta não duplica. Recusa explícita permite usar o outro bot',async()=>{
 const {d,sent,c}=fixture(),original=d.photo;
 d.photo=async(bot,id,...rest)=>{if(id==='1')throw Error('timeout');if(id==='2'&&bot===(await d.bots())[0])throw {response:{body:{error_code:403}}};return original(bot,id,...rest)};
 await c.activate(url);await c.tick();await c.tick();assert.deepEqual(sent.map(x=>x.id),[GROUP,'2','3']);assert.equal(sent[1].i,1);
});
function nitro(d){
 const ids=Object.fromEntries(Object.keys(require('../telegram-alerts').keys).map((k,i)=>[k,String(100+i)]));
 d.run('CREATE TABLE configs(chave TEXT,valor TEXT)');
 d.run('INSERT INTO configs VALUES(?,?)',['central_nitro_emojis_v1',JSON.stringify({enabled:true,off:[],ids})]);
 return ids;
}
test('Nitro nos cinco convites, no grupo e nos dois bots',async()=>{
 const {d,c,sent,advance}=fixture(),ids=nitro(d);
 await c.activate(url);
 for(let n=0;n<5;n++){await c.tick();advance(86400000)}
 assert.equal(sent.length,20);
 for(const {opts} of sent){
   assert.ok(opts.caption.startsWith('<tg-emoji emoji-id="'+ids.horn+'">📣</tg-emoji> <b>'));
   assert.equal(opts.reply_markup.inline_keyboard[0][0].icon_custom_emoji_id,ids.rocket);
 }
});
test('Recusa explícita do emoji preserva o convite original',async()=>{
 const {d,c,sent}=fixture();nitro(d);
 const photo=d.photo;
 d.photo=async(...args)=>{
   if(args[3].caption.includes('<tg-emoji'))throw {response:{body:{error_code:400,description:'BUTTON_ICON_INVALID'}}};
   return photo(...args);
 };
 await c.activate(url);await c.tick();
 assert.equal(sent.length,4);
 for(const {opts} of sent){
   assert.equal(opts.caption,captions[0]);
   assert.equal(opts.reply_markup.inline_keyboard[0][0].icon_custom_emoji_id,undefined);
 }
});
