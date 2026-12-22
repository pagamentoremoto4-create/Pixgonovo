'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {price,parse,fields}=require('../premium-pricing');
test('R$ 26 inclui a taxa uma única vez e arredonda para cima em centavos',()=>{
 assert.equal(price(2.001,5,null),36.01);
 assert.equal(price(2,5,''),36);
 assert.equal(price(2,6,'40,50'),52.50);
 for(const v of ['-1',25.99,'27.001','NaN','Infinity']) assert.throws(()=>parse(v));
 for(const v of [null,undefined,-1,'']) assert.throws(()=>price(v,5,26));
 assert.throws(()=>price(1,0,26));
});
test('painel exibe margem, preço e restauração',()=>{
 const form=fields({json:'{"yourPrice":2}',premium_margin:40},5);
 assert.match(form,/value="50.00"/);
 assert.match(form,/Restaurar padrão/);
 assert.match(form,/min="26"/);
});
