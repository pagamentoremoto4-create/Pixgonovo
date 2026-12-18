const test=require('node:test'), assert=require('node:assert/strict');
const {create}=require('./yan-vip');
const phone='5500000000000', env={YANBUSCAS_OPERADORES:phone,YANBUSCAS_TOKEN:'fake-key'};
for(const [cmd,route] of [['cpf 00000000000','cpf_pro'],['nome Teste Fictício','nome_basic'],['cnh 00000000000','cnh_simples'],['telefone 0000000000','telefone4'],['placa ABC1D23','placamob']]){
  test(route,async()=>{
    let url,msg;
    const handle=create(env,async u=>{url=u;return Response.json({response:{id:'ok',token:'fake-key'}})});
    await handle('/vipapi '+cmd,phone,()=>true,x=>msg=x);
    assert.equal(url.searchParams.get(route),cmd.slice(cmd.indexOf(' ')+1));
    assert.match(msg,/ok/);assert.doesNotMatch(msg,/fake-key/);
  });
}
test('bloqueia acesso e preserva atalhos',async()=>{
 let calls=0;
 const h=create(env,()=>calls++);
 assert.equal(await h('/cpf',phone,()=>true,()=>{}),false);
 for(const [p,active] of [[phone,false],['5500000000001',true]]) await h('/vipapi nome Teste Um',p,()=>active,()=>{});
 assert.equal(calls,0);
});
for(const [status,data,expected] of [[402,{},/Saldo/],[429,{},/60/],[200,[],/inesperada/],[200,{response:'sem resultado'},/Nada/]]){
 test(String(expected),async()=>{
 let msg;
 await create(env,async()=>Response.json(data,{status}))('/vipapi nome Teste Um',phone,()=>true,m=>msg=m);
 assert.match(msg,expected);
 });
}
