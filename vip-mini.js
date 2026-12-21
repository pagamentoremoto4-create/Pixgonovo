'use strict'
const tg=window.Telegram?.WebApp, box=document.querySelector('#screenBox'), note=document.querySelector('#note'),home=document.querySelector('#home')
tg?.ready()
tg?.expand()
const catalog={
 450:[1,'☁️','ICLOUD','iCloud ON/OFF'],676:[2,'','XIAOMI','Mi Account ON/OFF'],
 457:[3,'🔄','CONVERTER','IMEI ↔ Serial'],479:[4,'🛡️','BLACKLIST','Restrição IMEI'],
 1180:[5,'🔒','SIMLOCK','Operadora e Garantia'],462:[6,'📶','T_MOBILE','T-Mobile USA'],
 451:[7,'🔎','ICLOUD','Modo perdido']
}
let timer,epoch=0,busy=false
function el(tag,text,cls){
 const node=document.createElement(tag)
 if(text!=null)node.textContent=text
 if(cls)node.className=cls
 return node
}
function button(text,action,cls='wide'){
 const b=el('button',text,cls)
 b.onclick=()=>run(action)
 return b
}
function reset(){
 clearTimeout(timer);epoch++;box.replaceChildren();note.textContent='Consulta VIP · Telegram'
}
function article(step,title){
 const a=el('article')
 a.append(el('em',step),el('h2',title))
 box.append(a)
 return a
}
async function run(action){
 if(busy)return
 busy=true;home.disabled=true;box.inert=true
 try{await action()}catch(e){note.textContent=e.message}
 finally{busy=false;home.disabled=false;box.inert=false}
}
async function api(action,data={}){
 try{
  const res=await fetch('/consulta-vip/radar/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...data,initData:tg?.initData}),signal:AbortSignal.timeout(30000)})
  const json=await res.json()
  if(json.error)throw Object.assign(new Error(json.error),{shown:true})
  return json
 }catch(e){if(e.shown)throw e;throw Error('Sem resposta. Confira o histórico no bot antes de reenviar.')}
}
function brand(s){
 const i=el('i',s.icon)
 if(s.art===2)i.append(document.querySelector('#mi').content.cloneNode(true))
 return i
}
async function menu(){
 reset()
 if(!tg?.initData){
  article('CONSULTA VIP','Abra pelo Telegram').append(el('p','No menu do Consulta VIP, toque em Radar 1.'))
  const link=el('a','Abrir Consulta VIP ↗');link.href='https://t.me/co1nsulta_bot';link.style.color='#58e8cb';box.append(link);return
 }
 note.textContent='Carregando serviços…'
 const {rows}=await api('menu')
 article('CONSULTA VIP','Escolha um serviço').append(el('span',rows.length?'Selecione uma consulta de aparelhos.':'Nenhum serviço disponível agora.'))
 const grid=el('div',null,'services')
 for(const row of rows){
  const [art,icon,name,sub]=catalog[row.key]||[7,'📱',row.title,'Consultar']
  const s={id:row.id,art,icon,name,sub}
  const b=button('',async()=>{const {fields}=await api('fields',{id:s.id});edit(s,fields,[])},'art'+art)
  b.append(brand(s),' '+name,el('small',sub));grid.append(b)
 }
 box.append(grid);note.textContent='Consulta VIP · Telegram'
}
function edit(s,fields,values){
 reset()
 const a=article('01 / IDENTIFICAÇÃO','')
 a.querySelector('h2').append(brand(s),' '+s.name);a.append(el('span',s.sub))
 const inputs=fields.map((f,i)=>{
  const label=el('label','📱 Informar '+f.label+(f.optional?' (opcional)':''))
  const input=el('input');input.value=values[i]||'';input.autocomplete='off';input.maxLength=2000
  if(/^imei$/i.test(f.label))input.inputMode='numeric'
  label.append(input);a.append(label);return input
 })
 const next=button('Continuar →',async()=>{
  const data=await api('review',{id:s.id,values:inputs.map(i=>i.value)})
  review(s,fields,data)
 },'wide go')
 inputs.at(-1).onkeydown=e=>{if(e.key==='Enter')next.click()}
 box.append(next,button('Cancelar',menu))
}
function info(a,s,fields,values){
 a.append(brand(s),' '+s.name)
 values.forEach((v,i)=>{if(v){const p=el('p','📱 '+fields[i].label+' · ');p.append(el('code',v));a.append(p)}})
}
function review(s,fields,data){
 reset()
 const a=article('02 / REVISÃO','🛡️ Confirmar consulta')
 info(a,s,fields,data.review);a.append(el('small','Ao confirmar, a consulta será enviada pelo seu plano VIP.'))
 const row=el('div')
 row.append(button('✏️ Corrigir',()=>edit(s,fields,data.review),''),button('❌ Cancelar',menu,''))
 box.append(button('✅ Confirmar',async()=>{
  reset()
  const pending=article('03 / ACOMPANHAMENTO','📡 CONSULTA VIP — RADAR')
  info(pending,s,fields,data.review);pending.append(el('aside'),el('strong','⚙️ Enviando solicitação…'))
  try{
   const {id}=await api('confirm',{id:s.id,ticket:data.ticket})
   watch(s,fields,data.review,id)
  }catch(e){reset();article('CONSULTA VIP','Confira o Telegram').append(el('p',e.message));box.append(button('Voltar ao menu',menu))}
 },'wide go'),row)
}
function watch(s,fields,values,id){
 reset()
 const version=epoch
 const a=article('03 / ACOMPANHAMENTO','📡 CONSULTA VIP — RADAR')
 info(a,s,fields,values);a.append(el('aside'))
 const progress=el('section')
 a.append(progress)
 note.textContent='Consulta #'+id+' · Verificando andamento…'
 const started=Date.now()
 async function update(){
  try{
   const {status,result}=await api('status',{id})
   if(version!==epoch)return
   if(['CONCLUIDA','ERRO'].includes(status)){
    reset()
    const r=article('04 / RESULTADO',status==='CONCLUIDA'?'✅ Consulta concluída':'⚠️ Consulta não concluída')
    info(r,s,fields,values)
    r.append(el('pre',result||'Confira os detalhes no Telegram.'))
    box.append(button('Nova consulta',menu,'wide go'),button('Voltar ao Telegram',()=>tg.close()))
    note.textContent='Consulta #'+id;return
   }
   const sent=['PENDENTE','PROCESSANDO','AGUARDANDO_FEEDBACK'].includes(status)
   progress.replaceChildren(...['🟢 Dados validados',sent?'🟢 Solicitação enviada':status==='INCERTA'?'🟡 Envio em conferência':'🟡 Enviando solicitação',sent?'🟡 Aguardando resposta da API':'⚪ Resposta da API','⚪ Resultado disponível'].map(line=>el('section',line)),el('p','⚙️ Processando consulta…'))
   note.textContent='Consulta #'+id+' · O resultado também chegará no bot.'
   if(status!=='INCERTA'&&Date.now()-started<120000){timer=setTimeout(update,3000);return}
   note.textContent='Confira o histórico no Telegram. Não envie novamente.'
  }catch(e){if(version!==epoch)return;note.textContent=e.message}
  box.append(button('Verificar andamento',()=>watch(s,fields,values,id)),button('Voltar ao Telegram',()=>tg.close()))
 }
 update()
}
home.onclick=()=>run(menu)
run(menu)
