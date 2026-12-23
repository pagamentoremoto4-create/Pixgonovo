'use strict'
const inicio=Date.now()
const eventos=[]
let seq=0
function registrar(tipo,estado='falha'){
 if(!['estoque','sqlite','whatsapp','telegram'].includes(tipo))return
 eventos.unshift({tipo,estado,quando:Date.now(),id:++seq})
 if(eventos.length>50)eventos.pop()
}
const incidentes=new Map()
function conexao(tipo,chave,ok){
 if(ok){
  if(!incidentes.has(chave))return
  clearTimeout(incidentes.get(chave))
  incidentes.delete(chave)
  registrar(tipo,'normalizado')
 }else if(!incidentes.has(chave)){
  registrar(tipo,'falha')
  const timer=setTimeout(()=>{
   registrar(tipo,'revisar')
  },120000)
  timer.unref()
  incidentes.set(chave,timer)
 }
}
function telegram(bot){
 const original=bot.getUpdates
 if(typeof original!=='function')return
 bot.getUpdates=function(...args){
  const result=original.apply(this,args)
  result.then(()=>conexao('telegram',bot,true),()=>{})
  return result
 }
}
function transitorio(e){
 const status=Number(e?.response?.status??e?.statusCode??e?.status)
 if(status)return [408,502,503,504].includes(status)
 return ['ETIMEDOUT','ECONNRESET','EAI_AGAIN','UND_ERR_CONNECT_TIMEOUT'].includes(e?.cause?.code||e?.code)
}
async function tentar(tipo,operacao){
 const delays=tipo==='sqlite'?[500]:[800,2400]
 for(let i=0;;i++){
  let valor
  try{valor=await operacao()}
  catch(e){
   const temporario=tipo==='sqlite'?e?.code==='SQLITE_BUSY':transitorio(e)
   if(!temporario||i>=delays.length){
    registrar(tipo==='sqlite'&&!i&&!temporario?'estoque':tipo,'revisar')
    throw e
   }
   if(!i)registrar(tipo,'tentando')
   await new Promise(resolve=>setTimeout(resolve,delays[i]))
   continue
  }
  if(i)registrar(tipo,'normalizado')
  return valor
 }
}
module.exports={registrar,conexao,telegram,tentar,resumo:()=>({inicio,eventos:eventos.slice()})}
