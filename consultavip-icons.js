'use strict'
const {gzipSync}=require('node:zlib')
const packs=new WeakMap()
const designs={
 450:['☁️','238BEF',[[[156,350],[126,342],[99,312],[94,277],[106,245],[128,226],[157,219],[167,187],[188,160],[222,144],[261,143],[295,154],[323,181],[338,220],[373,230],[400,252],[410,290],[398,321],[377,343],[350,350],[156,350]]]],
 676:['🟠','FF6900',[[[126,342],[126,177],[257,177],[285,186],[304,210],[304,342]],[[215,247],[215,342]],[[377,177],[377,342]]]],
 457:['🔄','346BDA',[[[130,232],[145,193],[180,157],[224,134],[276,134],[319,150],[365,191],[377,221]],[[310,212],[377,221],[388,155]],[[382,280],[367,319],[332,355],[288,378],[236,378],[193,362],[147,321],[135,291]],[[202,300],[135,291],[124,357]]]],
 479:['🛡️','008F79',[[[256,101],[381,151],[374,262],[351,317],[314,359],[256,401],[198,359],[161,317],[138,262],[131,151],[256,101]],[[197,247],[239,289],[317,206]]]],
 1180:['🔒','9C55D5',[[[150,223],[362,223],[362,371],[150,371],[150,223]],[[185,223],[185,177],[199,145],[226,124],[256,118],[286,124],[313,145],[327,177],[327,223]],[[256,285],[256,315]]]],
 462:['📶','0983BC',[[[141,350],[141,311]],[[218,350],[218,247]],[[295,350],[295,183]],[[372,350],[372,119]]]],
 451:['🔍','1874B9',[[[318,221],[311,184],[291,154],[261,134],[223,127],[185,134],[155,154],[135,184],[128,221],[135,259],[155,289],[185,309],[223,316],[261,309],[291,289],[311,259],[318,221]],[[291,289],[383,381]]]]
}
const prop=k=>({a:0,k})
const motion=values=>({a:1,k:values.map((v,i)=>({t:Math.round(120*i/(values.length-1)),s:Array.isArray(v)?v:[v],i:{x:[0.65],y:[1]},o:{x:[0.35],y:[0]}}))})
function sticker(id){
 const [,color,paths]=designs[id]
 const transform={ty:'tr',p:prop([0,0]),a:prop([0,0]),s:prop([100,100]),r:prop(0),o:prop(100),sk:prop(0),sa:prop(0)}
 const groups=paths.map((path,i)=>{
  const zeros=path.map(()=>[0,0])
  const sh={ty:'sh',ks:prop({i:zeros,o:zeros,v:path.map(([x,y])=>[x-256,y-256]),c:false})}
  const stroke={ty:'st',c:prop([1,1,1,1]),o:prop(100),w:prop(id===462?49:36),lc:2,lj:2}
  const tr={...transform}
  if(id===462)tr.o=motion([0,1,2,3,4,5,0].map(n=>i<n?100:30))
  return {ty:'gr',it:[sh,stroke,tr]}
 })
 groups.push({ty:'gr',it:[{ty:'el',p:prop([0,0]),s:prop([448,448]),d:1},{ty:'fl',c:prop(color.match(/../g).map(x=>parseInt(x,16)/255).concat(1)),o:prop(100),r:1},transform]})
 const ks={o:prop(100),r:prop(0),p:prop([256,256,0]),a:prop([0,0,0]),s:prop([100,100,100])}
 if(id===450)ks.p=motion([[240,282,0],[272,230,0],[240,282,0]])
 if(id===451)ks.p=motion([[234,278,0],[278,234,0],[234,234,0],[278,278,0],[234,278,0]])
 if(id===457)ks.r=motion([0,360])
 if(id===1180)ks.r=motion([0,-18,18,-12,12,0,0,0])
 if([676,479].includes(id))ks.s=motion((id===676?[106,76,106]:[86,110,86]).map(x=>[x,x,100]))
 return gzipSync(JSON.stringify({tgs:1,v:'5.7.4',fr:60,ip:0,op:120,w:512,h:512,assets:[],layers:[{ty:4,ind:1,ddd:0,sr:1,ks,shapes:groups,ip:0,op:120,st:0,bm:0}]}))
}
async function register(bot,admin){
 const name='RadarVIP_v1_by_'+(await bot.getMe()).username
 let set
 try{set=await bot.getStickerSet(name)}catch(e){
  if(!/STICKERSET_INVALID|sticker set not found/i.test(e.response?.body?.description||''))throw e
  const formData={user_id:String(admin),name,title:'Consulta VIP • Radar 1',sticker_type:'custom_emoji'}
  formData.stickers=JSON.stringify(Object.entries(designs).map(([id,[emoji]])=>{
   const key='icon'+id
   formData[key]={value:sticker(Number(id)),options:{filename:key+'.tgs',contentType:'application/x-tgsticker'}}
   return {sticker:'attach://'+key,format:'animated',emoji_list:[emoji]}
  }))
  try{await bot._request('createNewStickerSet',{formData})}catch(err){
   if(!/STICKERSET_NAME_OCCUPIED|name is already occupied/i.test(err.response?.body?.description||''))throw err
  }
  set=await bot.getStickerSet(name)
 }
 const ids=new Map()
 for(const [id,[emoji]] of Object.entries(designs)){
  const item=set.stickers.find(x=>x.is_animated&&x.emoji?.replace(/️/g,'')===emoji.replace(/️/g,''))
  if(!item?.custom_emoji_id)throw Error('incomplete')
  ids.set(id,String(item.custom_emoji_id))
 }
 packs.set(bot,ids)
 console.info('CV_RADAR_ICONS_READY',ids.size)
}
function prepare(bot,admins){
 const admin=admins.find(x=>/^[1-9]\d*$/.test(String(x)))
 if(!admin||!bot?.getStickerSet)return
 const attempt=async n=>{
  try{await register(bot,admin)}catch(e){
   const body=e.response?.body
   console.warn('CV_RADAR_ICONS_ERROR',body?.error_code||0,String(body?.description||'').slice(0,90))
   if(n<2&&(!body||body.error_code===429||body.error_code>=500))setTimeout(()=>attempt(n+1),1000*(body?.parameters?.retry_after||10)).unref()
  }
 }
 return attempt(0)
}
module.exports={prepare,sticker,get:(bot,id)=>packs.get(bot)?.get(String(id))}
