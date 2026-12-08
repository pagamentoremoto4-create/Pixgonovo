'use strict';
// Local-only integration fixture. Provider and Telegram are simulated.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const project=process.env.HERO_CENTRAL_PROJECT||path.resolve(__dirname,'../../Pixgonovo-main');
const fromProject=name=>require(require.resolve(name,{paths:[project]}));
const sqlite=fromProject('sqlite3'),express=fromProject('express');
const {createSharedHeroService,mountSharedHeroRoutes}=require(path.join(project,'hero-sms-shared'));
const {createHeroLifecycle}=require(path.join(project,'hero-sms-lifecycle'));
const protocol=require(path.join(project,'hero-sms-protocol'));
const errors=require(path.join(project,'hero-sms-checkout-errors'));
const source=fs.readFileSync(path.join(project,'index.js'),'utf8');
const db=new sqlite.Database(process.env.HERO_FIXTURE_DB);db.configure('busyTimeout',10000);
const run=(sql,args=[])=>new Promise((resolve,reject)=>db.run(sql,args,function(e){e?reject(e):resolve({changes:this.changes,lastID:this.lastID});}));
const get=(sql,args=[])=>new Promise((resolve,reject)=>db.get(sql,args,(e,r)=>e?reject(e):resolve(r)));
const all=(sql,args=[])=>new Promise((resolve,reject)=>db.all(sql,args,(e,r)=>e?reject(e):resolve(r)));
const providers=new Map();let purchases=0,replacements=0,service,lifecycle;
const api=async(method,url,payload)=>{
 if(method==='POST'&&url==='/activations'){
  purchases++;const id=String(1000000+purchases),row={id,phone:'551199999'+String(1000+purchases),country:payload.country,price:1,currency:840,status:4,createdAt:new Date().toISOString(),expiredAt:new Date(Date.now()+20*60000).toISOString(),otpTotalCount:0,otpLast:null,sms:[]};providers.set(id,row);return {data:[row]};
 }
 if(method==='POST'&&url.endsWith('/replace')){
  const id=url.split('/')[2],row=providers.get(id);if(row.sms.length)throw new Error('OTP_RECEIVED');replacements++;row.phone='551188888'+String(1000+replacements);row.expiredAt=new Date(Date.now()+20*60000).toISOString();return {data:[row]};
 }
 if(method==='POST'&&url.endsWith('/finish')){const row=providers.get(url.split('/')[2]);if(!row.sms.length)throw new Error('NO_OTP');row.status=6;return;}
 if(method==='GET'&&url.includes('/otp?'))return {data:providers.get(url.split('/')[2])?.sms||[],meta:{hasMore:false}};
 if(url.startsWith('/activations/history?'))return {data:[...providers.values()].filter(p=>[6,8,10].includes(p.status)),meta:{hasMore:false}};
 if(url.startsWith('/activations?'))return {data:[...providers.values()].filter(p=>p.status===4),meta:{hasMore:false}};
 throw new Error('Unexpected fixture request '+method+' '+url);
};
const compat=async(action,args)=>{const row=providers.get(String(args.id));if(!row)return 'NO_ACTIVATION';if(action==='setStatus'){if(row.sms.length)return 'OTP_RECEIVED';row.status=10;return 'ACCESS_CANCEL';}return [8,10].includes(row.status)?'STATUS_CANCEL':row.sms.length?'STATUS_OK:'+row.sms[0].smsCode:'STATUS_WAIT_CODE';};
const ctx=vm.createContext({run,get,all,Date,Number,String,Set,Map,JSON,URLSearchParams,console,addColumnIfMissing:async()=>{},heroProtocol:protocol,heroValidCountry:require(path.join(project,'hero-sms-countries')).heroValidCountry,heroValidService:require(path.join(project,'hero-sms-commerce')).validService,checkoutDiagnostic:errors.checkoutDiagnostic,heroSmsV1:api,heroSmsApi:compat,heroLifecycle:()=>lifecycle,heroCreditConfirmedRefund:async(o,receipt)=>service.confirmRefund(o.id,receipt),brl:v=>'R$ '+v,enviarTexto:async()=>{throw new Error('External order must never message a native customer');},heroWhatsMenuPedido:async()=>{throw new Error('External order must not create a native message');}});
function section(start,end){const a=source.indexOf(start);return source.slice(a,source.indexOf(end,a));}
vm.runInContext(section('async function heroPedidosInit(){','async function heroCatalogInit(){'),ctx);
vm.runInContext(section('async function heroBuyPaid(','// Cancellation is only refunded'),ctx);
vm.runInContext(section('async function heroCancelOrder(','let heroOrderMessenger=null;'),ctx);
vm.runInContext(section('async function heroReplaceOrder(','async function heroOrderHistory('),ctx);
(async()=>{
 await ctx.heroPedidosInit();await run('CREATE TABLE revendas(id INTEGER PRIMARY KEY,saldo REAL,atualizado_em TEXT)');await run('INSERT INTO revendas(id,saldo) VALUES(77,123)');
 const catalog=async()=>[{country:'73',service:'wa',pais:'Brasil',stock:100,cost:1},{country:'52',service:'wa',pais:'México',stock:100,cost:1}];
 lifecycle=createHeroLifecycle({run,get,all,api,compat,credit:(o,receipt)=>service.confirmRefund(o.id,receipt)});
 service=createSharedHeroService({filename:process.env.HERO_FIXTURE_DB,run,get,all,ensureOrders:ctx.heroPedidosInit,catalog,purchase:ctx.heroBuyPaid,cancel:ctx.heroCancelOrder,replace:ctx.heroReplaceOrder,finish:(jid,id)=>lifecycle.finish(jid,id)});await service.init();
 const app=express();app.use(express.json());const authorized=async req=>req.get('x-shared-esim-key')==='integration-key';mountSharedHeroRoutes(app,{service,authorized,catalog});
 app.post('/test/:action',async(req,res)=>{
  if(!await authorized(req))return res.sendStatus(401);
  try{
   const id=Number(req.body.central_order_id),order=await get('SELECT * FROM hero_sms_orders WHERE id=?',[id]);
   if(req.params.action==='age'){await run("UPDATE hero_sms_orders SET number_received_at=datetime('now','-3 minutes') WHERE id=?",[id]);}
   if(req.params.action==='sms'){const p=providers.get(order.activation_id);const sms={id:'sms-'+p.sms.length,smsCode:String(req.body.code),type:'sms',receivedAt:new Date().toISOString()};p.sms.push(sms);p.otpLast=sms;p.otpTotalCount=p.sms.length;await lifecycle.otp(order);}
   if(req.params.action==='cancel'){providers.get(order.activation_id).status=10;await lifecycle.sync();}
   if(req.params.action==='expire'){await run('UPDATE hero_sms_orders SET expires_at=? WHERE id=?',[new Date(Date.now()-1000).toISOString(),id]);await lifecycle.poll();}
   res.json({ok:true,purchases,replacements,central_wallet:(await get('SELECT saldo FROM revendas WHERE id=77')).saldo});
  }catch(e){res.status(500).json({error:e.message});}
 });
 const server=app.listen(0,'127.0.0.1',()=>process.stdout.write(JSON.stringify({port:server.address().port})+'\n'));
 process.on('SIGTERM',()=>server.close(()=>db.close(()=>process.exit(0))));
})().catch(e=>{process.stderr.write(e.stack);process.exit(1);});
