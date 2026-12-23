const inicio=Date.now()
const eventos=[]
function registrar(tipo){
 if(!['estoque','sqlite','whatsapp','telegram'].includes(tipo))return
 eventos.unshift({tipo,quando:Date.now()})
 if(eventos.length>50)eventos.pop()
}
module.exports={registrar,resumo:()=>({inicio,eventos:eventos.slice()})}
