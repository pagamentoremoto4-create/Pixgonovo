'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create}=require('../consultavip-tech');
const buttons=['cv44_devices_0','cv_consultar','cv44_history_0','cv_status','cva_home'];
const markup={inline_keyboard:buttons.map(callback_data=>[{text:callback_data,callback_data}])};
function setup(code){
 const calls=[];
 const bot={async sendAnimation(id,path,opts){calls.push(['gif',id,opts]);if(code)throw Object.assign(new Error('rejected'),{response:{statusCode:code}})},async sendMessage(id,text,opts){calls.push(['text',id,opts])}};
 return {calls,menu:create({dataDir:__dirname,bot:()=>bot}).menu};
}
test('private home retains all routes and copies only the private ID',async()=>{
 const {calls,menu}=setup();await menu(321,markup,{text:'Perfil'});
 assert.equal(calls.length,1);assert.equal(calls[0][0],'gif');
 const opts=calls[0][2],items=opts.reply_markup.inline_keyboard.flat();
 assert.equal(opts.caption,'Perfil');assert.equal(items.find(x=>x.copy_text).copy_text.text,'321');
 assert.deepEqual(items.map(x=>x.callback_data).filter(Boolean),buttons);
});
test('group and plan link keep classic delivery',async()=>{
 const {calls,menu}=setup();await menu(-55,markup);await menu(321,{inline_keyboard:[]});
 assert.deepEqual(calls.map(x=>x[0]),['text','text']);
});
test('rejection falls back, uncertain sends never retry blindly',async()=>{
 const a=setup(400);await a.menu(321,markup);assert.deepEqual(a.calls.map(x=>x[0]),['gif','text']);
 const b=setup(502);await assert.rejects(b.menu(321,markup));assert.equal(b.calls.length,1);
});
