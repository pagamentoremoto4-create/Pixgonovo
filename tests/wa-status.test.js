'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {attachStatusAck}=require('../wa-recovery');
function fixture(){
  const sent=[];
  const sock={ws:new EventEmitter(),ev:new EventEmitter(),sendMessageAck:async n=>sent.push(n)};
  return {sock,sent};
}
test('ack de transporte único para Status de mídia e texto, sem afetar mensagens',async()=>{
  const {sock,sent}=fixture();
  attachStatusAck(sock);
  attachStatusAck(sock);
  const nodes=['media','text'].map(type=>({tag:'status',attrs:{type,id:type,from:'status@broadcast',participant:'test@lid'}}));
  for(const node of nodes)sock.ws.emit('CB:status',node);
  sock.ws.emit('CB:message',nodes[0]);
  sock.ws.emit('CB:status',{tag:'status',attrs:{}});
  assert.deepEqual(sent,nodes);
  sock.ev.emit('connection.update',{connection:'close'});
  assert.equal(sock.ws.listenerCount('CB:status'),0);
});
test('preserva listener nativo de versões futuras',()=>{
  const {sock,sent}=fixture();
  sock.ws.on('CB:status',()=>sent.push('native'));
  attachStatusAck(sock);
  assert.equal(sock.ws.listenerCount('CB:status'),1);
});
test('falha de transporte não gera rejeição sem tratamento',async()=>{
  const {sock}=fixture();
  sock.sendMessageAck=async()=>{throw Error('offline')};
  attachStatusAck(sock);
  await sock.ws.listeners('CB:status')[0]({tag:'status',attrs:{id:'1',from:'status@broadcast'}});
});
