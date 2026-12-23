const fs=require('node:fs')
const {performance,monitorEventLoopDelay}=require('node:perf_hooks')
const read=file=>{try{return fs.readFileSync(file,'utf8').trim()}catch{return ''}}
const cg=(v2,v1)=>read('/sys/fs/cgroup/'+v2)||read('/sys/fs/cgroup/'+v1)
const mib=n=>Number.isFinite(n)&&n>=0?Math.round(n/1048576):null
const lag=monitorEventLoopDelay({resolution:25})
const buckets=new Map()
let dir,previous,latest={},pending=0
function sample(){
 const now=performance.now(),cpu=process.cpuUsage()
 const use=Number(cg('cpu.stat','').match(/^usage_usec (\d+)/m)?.[1]??(parseFloat(cg('cpuacct.usage','cpuacct/cpuacct.usage'))/1000))
 const [q,p]=cg('cpu.max','').split(' ').map(Number)
 const cores=q>0?q/p:parseFloat(cg('cpu.cfs_quota_us','cpu/cpu.cfs_quota_us'))/parseFloat(cg('cpu.cfs_period_us','cpu/cpu.cfs_period_us'))
 const net=read('/proc/net/dev').split('\n').filter(l=>l.includes(':')&&!l.includes('lo:')).map(l=>l.split(':')[1].trim().split(/\s+/).map(Number))
 const bytes=i=>net.length?net.reduce((a,v)=>a+v[i],0):NaN
 const current={now,use,node:cpu.system+cpu.user,rx:bytes(0),tx:bytes(8)}
 if(previous){
   const delta=k=>(current[k]-previous[k])/(now-previous.now)
   latest={cpu:cores>0?delta('use')/10/cores:null,cores:cores>0?cores:null,nodeCpu:delta('node')/10,
     rx:delta('rx'),tx:delta('tx'),lag:lag.max/1e6,seconds:(now-previous.now)/1000}
   lag.reset()
 }
 previous=current
}
function install(app,path){
 dir=path
 lag.enable();sample();setInterval(sample,10000).unref()
 app.use((req,res,next)=>{
   const start=performance.now()
   pending++
   res.once('close',()=>{
     pending--
     const t=Math.floor(performance.now()/1000)
     const b=buckets.get(t)||{requests:0,client:0,errors:0,aborted:0,ms:0,slow:0}
     b.requests++
     if(!res.writableFinished)b.aborted++
     else if(res.statusCode>=500)b.errors++
     else if(res.statusCode>=400)b.client++
     const ms=performance.now()-start
     b.ms+=ms
     if(ms>1000)b.slow++
     buckets.set(t,b)
     for(const key of buckets.keys()){if(key>t-300)break;buckets.delete(key)}
   })
   next()
 })
}
async function report(){
 const mem=process.memoryUsage()
 const limit=parseFloat(cg('memory.max','memory/memory.limit_in_bytes'))
 const usage=parseFloat(cg('memory.current','memory/memory.usage_in_bytes'))
 const stats=cg('memory.stat','memory/memory.stat')
 const cache=Number(stats.match(/^(?:total_)?inactive_file (\d+)/m)?.[1])
 const disk=await fs.promises.statfs(dir).catch(()=>null)
 const totals={requests:0,client:0,errors:0,aborted:0,ms:0,slow:0}
 for(const [key,b] of buckets)if(key>Math.floor(performance.now()/1000)-300)
   for(const k in totals)totals[k]+=b[k]
 const {ms,...http}=totals
 return {...latest,...http,mean:http.requests?ms/http.requests:null,pending:Math.max(0,pending-1),
   uptime:Math.floor(process.uptime()),at:Date.now(),rss:mib(mem.rss),heap:mib(mem.heapUsed),
   used:mib(usage),working:mib(usage-cache),limit:limit<2**60?mib(limit):null,
   free:disk?mib(disk.bavail*disk.bsize):null,size:disk?mib(disk.blocks*disk.bsize):null,
   revision:process.env.RENDER_GIT_COMMIT?.slice(0,7)||null}
}
module.exports={install,report}
