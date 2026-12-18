const test=require('node:test'),assert=require('node:assert/strict');
const panel=require('./yan-panel'),yan=require('./consultavip-yan');
test('painel, proteção do token, controle de acesso e saldo',async()=>{
 const db=new (require('node:sqlite').DatabaseSync)(':memory:');
 db.exec('CREATE TABLE configs(chave TEXT PRIMARY KEY,valor TEXT)');
 let get,post,html,code,url;
 const res={set(){},send(v){html=v},status(v){code=v;return this},redirect(_,v){url=v}};
 panel.mount({get:(_,f)=>get=f,post:(_,f)=>post=f},{
 getConfig:(k,d)=>db.prepare('SELECT valor FROM configs WHERE chave=?').get(k)?.valor??d,
 setConfig:(k,v)=>db.prepare('INSERT OR REPLACE INTO configs VALUES(?,?)').run(k,v),
 run:s=>db.exec(s),encrypt:v=>Buffer.from(v).toString('hex'),decrypt:v=>Buffer.from(v,'hex').toString(),
 escape:s=>s,page:(_,s)=>s,request:async(u,o)=>({status:o.method==='HEAD'&&!u.includes('?')?400:500})
 },yan.routes);
 await post({body:{}},res);assert.equal(code,403);
 const show=()=>get({query:{}},res);await show();
 const csrf=html.match(/name="csrf" value="(.*?)"/)[1],secret='a'.repeat(32);
 const body={csrf,secret,ids:'91',balance:'20',date:'2027-01-17',cpf_pro:'on'};
 await post({body},res);assert.match(url,/saved/);
 assert.equal(panel.token(),secret);assert.equal(yan.rows(91).length,1);
 assert.equal(yan.rows(92).length,0);
 let prompts=0;
 await yan.callback({answerCallbackQuery:async()=>{},sendMessage:async()=>{prompts++}},
 {data:'yvip:placamob',from:{id:91},message:{chat:{id:91,type:'private'}}},async()=>true);
 assert.equal(prompts,0);
 for(const n of [200,400,404,401,429])await panel.record(n);
 await post({body:{...body,secret:'',balance:''}},res);
 await show();assert.ok(!html.includes(secret));assert.match(html,/<b>17<\/b>/);
 assert.equal(panel.token(),secret);
 await post({body:{csrf,test:'1'}},res);assert.match(url,/msg=ok/);

 await post({body:{...body,ids:'',secret:'',balance:''}},res);
 await show();assert.match(html,/Todos os assinantes ativos/);
 assert.equal(yan.rows(92).length,1);
 const chat={id:92,type:'private'},from={id:92},q={data:'yvip:cpf_pro',from,message:{chat}};
 const messages=[],bot={answerCallbackQuery:async()=>{},sendMessage:async(id,t)=>{messages.push(t);return {message_id:12}}};
 await yan.callback(bot,q,async()=>false);
 assert.match(messages.pop(),/indisponível/);
 await yan.callback(bot,q,async()=>true);
 assert.match(messages.pop(),/CPF/);
 let calls=0;
 await yan.message(bot,{from,chat,text:'00000000000',reply_to_message:{message_id:12}},async()=>false,async()=>{calls++});
 assert.equal(calls,0);assert.match(messages.pop(),/expirou/);
 await post({body:{...body,ids:'91',secret:'',balance:''}},res);
 assert.equal(yan.rows(92).length,0);
});
