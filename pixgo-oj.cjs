const {execFile}=require('node:child_process')
const path=require('node:path')
const exe=path.join(__dirname,'.oj-env/bin/python')
let active=false
const calls=[]
function interpret(text){
 return new Promise((resolve,reject)=>{
  const child=execFile(exe,['-I',path.join(__dirname,'pixgo_oj.py')],{
   timeout:18000,maxBuffer:16384,env:{OPENAI_API_KEY:process.env.OPENAI_API_KEY,HOME:'/tmp',PYTHONUTF8:'1'}
  },(err,out,stderr)=>{
   if(err){
    const code=stderr?.match(/(?:AuthenticationError|RateLimitError|BadRequestError|APITimeoutError|APIConnectionError|ModuleNotFoundError)/)?.[0]
    console.warn('PIXGO_OJ',code||'engine unavailable')
    return reject(new Error('unavailable'))
   }
   try{resolve(JSON.parse(out))}catch{reject(new Error('invalid'))}
  })
  child.stdin.on('error',()=>{})
  child.stdin.end(text)
 })
}
async function handle(req,res,{get,run,getConfig}){
 const text=req.body?.pergunta
 if(typeof text!=='string'||!text.trim()||text.length>360||/\d(?:[ .-]*\d){5}|@|https?:|senha|token|chave pix/i.test(text))return res.sendStatus(400)
 if(!process.env.OPENAI_API_KEY)return res.sendStatus(503)
 while(calls.length&&calls[0]<Date.now()-60000)calls.shift()
 if(active||calls.length>=10)return res.sendStatus(429)
 active=true
 calls.push(Date.now())
 try{
  const limits=JSON.parse(await getConfig("wa_ai_v1","{}"))
  const result=await require("./wa-ai-desk").desk({get,run}).meter(interpret,text,null,"gpt-5.4-mini",limits)
  if(!result.plan)return res.sendStatus(429)
  return res.json(result.plan)
 }
 catch{return res.sendStatus(503)}
 finally{active=false}
}
module.exports={handle,interpret}
