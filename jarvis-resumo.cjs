const crypto=require('node:crypto')
const digest=Buffer.from('a512dbcf0df4e4cd88059273c88da678e0d88b86b7d3141adbedb91668f7302f','hex')
module.exports=async function resumo(req,res,get,context){
  res.set('Cache-Control','private, no-store')
  const supplied=crypto.createHash('sha256').update(req.get('Authorization')||'').digest()
  if(!crypto.timingSafeEqual(digest,supplied))return res.sendStatus(403)
  if(req.method==='POST')return require('./pixgo-oj.cjs').handle(req,res,context)
  const p=req.query.periodo
  if(p==='metricas'){try{return res.json(await require('./jarvis-metrics.cjs').report())}catch{return res.sendStatus(503)}}
  if(p==='eventos')return res.json(require('./jarvis-eventos.cjs').resumo())
  if(!['hoje','ontem','mes','todos'].includes(p))return res.sendStatus(400)
  const day="date('now','-3 hours')"
  const start=p==='mes'?"date('now','-3 hours','start of month')":p==='ontem'?"date('now','-3 hours','-1 day')":day
  const end=p==='ontem'?day:"date('now','-3 hours','+1 day')"
  const period=field=>p==='todos'?'1':field+" >= datetime("+start+",'+3 hours') AND "+field+" < datetime("+end+",'+3 hours')"
  try{
    const row=await get(`SELECT * FROM
      (SELECT count(*) pedidos, count(case when status='PENDENTE' then 1 end) pendentes,
       count(case when status='EM PROCESSO' then 1 end) processo,
       count(case when status='CANCELADO' then 1 end) cancelados,
       count(case when status='FINALIZADO' then 1 end) concluidos
       FROM pedidos WHERE ${period('criado_em')}),
      (SELECT count(*) vendas, round(coalesce(sum(valor),0),2) vendido FROM pedidos
       WHERE status='FINALIZADO' AND coalesce(estornado,0)=0 AND ${period('finalizado_em')}),
      (SELECT count(*) pagamentos, round(coalesce(sum(valor),0),2) recebido FROM pagamentos WHERE ${period('criado_em')})`)
    return res.json(row)
  }catch{return res.sendStatus(503)}
}
