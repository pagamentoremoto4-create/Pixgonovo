const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path');
test('painel PixGo com APIs simuladas',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pixgo-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const env={PIXGO_VAULT_KEY:'x'.repeat(40)};
 let calls=[],get,post,html,csrf,code;
 const res={set(){},send(s){html=s},sendStatus(s){code=s},redirect(s){code=s}};
 const request=async(url,o)=>{
 calls.push([url,o.method]);
 return {ok:o.headers.Authorization==='Bearer test-only-secret',json:async()=>url.includes('github.com')?{sha:'a'.repeat(40)}:{id:'srv-d89nsp0jo6nc73e1e3c0',name:'Pixgonovo'}};
 };
 function start(){
 require('../pixgo-server')({get(_,f){get=f},post(_,f){post=f}},{dir,env,request});
 get({query:{}},res);csrf=html.match(/name="csrf" value="([^"]+)/)[1];
 }
 start();
 const run=(op,more={})=>post({body:{provider:'render',csrf,op,...more}},res);
 await run('test',{csrf:'wrong'});assert.equal(code,403);assert.equal(calls.length,0);
 for(const provider of ['render','github']){
 await run('save',{provider,value:'test-only-secret'});assert.match(html,/chave salva/);assert(!html.includes('test-only-secret'));
 assert(!fs.readFileSync(path.join(dir,'.pixgo-'+provider+'.enc')).includes('test-only-secret'));
 }
 await run('save',{value:'rejected-value'});assert.match(html,/Falha/);
 start();await run('test');assert.match(html,/respondeu/);
 await run('restart');assert.equal(code,400);
 await run('restart',{confirm:'REINICIAR'});assert.equal(code,303);
 await run('restart',{confirm:'REINICIAR'});assert.equal(calls.filter(c=>c[1]==='POST').length,1);
 assert.equal(calls.find(c=>c[1]==='POST')[0],'https://api.render.com/v1/services/srv-d89nsp0jo6nc73e1e3c0/restart');
});
