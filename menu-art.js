'use strict'
const emoji={phone:'📱',key:'🔑',sms:'💬',crown:'👑',user:'👤',orders:'📋',headset:'🎧',chip:'💳',shield:'🛡️'}
const prop=k=>({a:0,k})
const color=h=>prop(h.match(/../g).map(x=>parseInt(x,16)/255).concat(1))
const tween=(times,values)=>({a:1,k:times.map((t,i)=>({t,s:values[i],i:{x:[.7],y:[1]},o:{x:[.3],y:[0]}}))})
const xy=(x,y)=>[(x-32)*8,(y-32)*8]
const circle=(x,y,r)=>({ty:'el',p:prop(xy(x,y)),s:prop([16*r,16*r]),d:1})
const rect=(x,y,w,h,r)=>({ty:'rc',p:prop(xy(x,y)),s:prop([8*w,8*h]),r:prop(8*r),d:1})
function line(points,c=false){
 const v=points.map(p=>xy(...p)),i=points.map(p=>[8*(p[2]||0),8*(p[3]||0)]),o=points.map(p=>[8*(p[4]||0),8*(p[5]||0)])
 return {ty:'sh',ks:prop({i,o,v,c})}
}
function group(paths,stroke='ffffff',fill,width=5,motion={}){
 const it=[...paths]
 if(stroke)it.push({ty:'st',c:color(stroke),o:prop(100),w:prop(width*8),lc:2,lj:2})
 if(fill)it.push({ty:'fl',c:color(fill),o:prop(100),r:1})
 it.push({ty:'tr',p:prop([0,0]),a:prop([0,0]),s:prop([100,100]),r:prop(0),o:prop(100),sk:prop(0),sa:prop(0),...motion})
 return {ty:'gr',it}
}
function render(k){
 const mint='79ffe6',gold='ffdf76',white='ffffff'
 const fade={o:tween([0,30,60,108],[[20],[100],[100],[20]])}
 const wave=(x,y,r)=>line([[x-r,y,0,0,r*.6,-r*.8],[x+r,y,-r*.6,-r*.8]])
 const stroke=(...pairs)=>group(pairs.map(p=>line(p)))
 const drawings={
  phone:[group([wave(35,29,11),wave(35,36,5),circle(35,42,1),line([[33,18,0,0,9,-4],[55,24,-5,-6]])],mint,null,4.5,fade),stroke([[24,49],[33,49]]),group([rect(28.5,33,33,48,7)],white,'07374b')],
  key:[group([circle(45,19,2)],white,white,2),group([circle(42,22,12),line([[33,31],[13,51]]),line([[17,47],[11,41]]),line([[24,40],[19,35]])],gold,null,5.5),group([circle(42,22,11)],null,'714112')],
  sms:[group([circle(21,28,2.5),circle(32,28,2.5),circle(43,28,2.5)],null,mint,0,fade),group([line([[9,12],[55,12],[55,44],[31,44],[17,54],[17,44],[9,44]],true)],white,'144b75')],
  crown:[stroke([[18,54],[46,54]]),group([line([[9,17],[22,28],[32,11],[42,28],[55,17],[49,46],[15,46]],true)],gold,'b87100')],
  user:[group([circle(32,20,11),line([[11,54,0,0,0,-24],[53,54,0,-24]],true)],white,'9964ff')],
  orders:[group([line([[23,21],[41,21]]),line([[23,32],[41,32]]),line([[23,43],[33,43]])],mint,null,5,fade),group([rect(32,32,38,47,3)],white,'164374')],
  headset:[group([rect(14,37,8,14,2),rect(50,37,8,14,2)],mint,'164374'),stroke([[10,39],[10,29,0,0,0,-29],[54,29,0,-29],[54,44,0,0,0,9],[35,54,12,0]])],
  chip:[group([rect(32,36,19,20,4),line([[32,26],[32,46]]),line([[23,36],[41,36]])],mint,null,4),group([line([[15,9],[38,9],[50,21],[50,55],[15,55]],true)],white,'124b5d')],
  shield:[group([line([[22,31],[29,38],[43,23]])],gold),group([line([[32,7],[54,15],[54,29,0,0,0,12],[32,56,15,-8,-15,-8],[10,29,0,12],[10,15]],true)],white,'643249')]
 }
 const ks={o:prop(100),r:prop(0),p:prop([256,256,0]),a:prop([0,0,0]),s:prop([100,100,100])}
 if(k==='key'){
  ks.r=tween([0,36,56,90,108],[[0],[-38],[-38],[0],[0]])
  ks.s=prop([89,89,100])
 }else if(!['phone','sms','orders'].includes(k))ks.s=tween([0,22,40,58,108],[96,106,92,96,96].map(v=>[v,v,100]))
 return {tgs:1,v:'5.7.4',fr:60,ip:0,op:108,w:512,h:512,assets:[],layers:[{ty:4,ind:1,ddd:0,sr:1,ks,shapes:drawings[k],ip:0,op:108,st:0,bm:0}]}
}
module.exports={emoji,render}
