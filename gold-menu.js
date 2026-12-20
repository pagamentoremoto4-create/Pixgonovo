'use strict'
const {gzipSync}=require('node:zlib')
const {render}=require('./menu-art')
const gold='ffdf76',light='fff8d0',dark='382209'
const prop=k=>({a:0,k})
const tween=(values)=>({a:1,k:values.map((s,i)=>({t:120*i/(values.length-1),s,i:{x:[.7],y:[1]},o:{x:[.3],y:[0]}}))})
const turn=values=>({r:tween(values.map(v=>[v]))})
const move=values=>({p:tween(values.map(([x,y])=>[14*x,14*y]))})
const fade={o:tween([[15],[100],[15]])}
const xy=(x,y)=>[(x-18)*14,(y-18)*14]
const color=h=>prop(h.match(/../g).map(n=>parseInt(n,16)/255).concat(1))
function path(points,c=false){
 const v=points.map(p=>xy(...p)),z=v.map(()=>[0,0])
 return {ty:'sh',ks:prop({v,i:z,o:z,c})}
}
const circle=(x,y,r)=>({ty:'el',p:prop(xy(x,y)),s:prop([28*r,28*r]),d:1})
const box=(x,y,w,h)=>({ty:'rc',p:prop(xy(x,y)),s:prop([14*w,14*h]),r:prop(40),d:1})
function shape(parts,fill=null,stroke=gold,motion={}){
 const it=[...parts]
 if(stroke)it.push({ty:'st',c:color(stroke),o:prop(100),w:prop(40.26),lc:2,lj:2})
 if(fill)it.push({ty:'fl',c:color(fill),o:prop(100),r:1})
 it.push({ty:'tr',p:prop([0,0]),a:prop([0,0]),s:prop([100,100]),r:prop(0),o:prop(100),sk:prop(0),sa:prop(0),...motion})
 return {ty:'gr',it}
}
const line=(points,motion={},ink=light)=>shape([path(points)],null,ink,motion)
const body=points=>shape([path(points,true)],dark)
function sticker(key){
 const doc=render('crown'),layer=doc.layers[0]
 doc.op=layer.op=120
 const art={
  menu_esim:[line([[20,12],[24,13],[26,17]]),line([[21,7],[28,10],[31,17]],fade),
   shape([box(15,22,12,10),path([[15,17],[15,27]]),path([[9,22],[21,22]])],null,light),
   body([[5,5],[17,5],[25,14],[25,31],[5,31]])],
  hero_sms_apps:[
   shape([path([[11,10],[14,10],[16,15],[14,17],[16,20],[20,22],[22,19],[27,21],[26,25],[23,26],[19,25],[14,22],[10,17],[9,13]],true)],light,null),
   shape([circle(18,17.5,13)],dark),body([[7,23],[5.5,30.5],[14,29]])],
  menu_assinatura_premium:[shape([path([[0,-4],[1,-1],[4,0],[1,1],[0,4],[-1,1],[-4,0],[-1,-1]].map(([x,y])=>[x+18,y+18]),true)],light,null,{...move([[-10,-6],[0,1],[10,-6],[0,1],[-10,-6]]),...fade}),...layer.shapes.map((g,i)=>shape(g.it.filter(p=>p.ty==='sh'),i?dark:null,i?gold:light))],
  menu_servicos:[line([[18,21],[18,25]]),shape([box(18,23,23,15)],dark),
   line([[10,19],[10,12],[12,8],[16,6.5],[20,6.5],[24,8],[26,12],[26,17]],move([[0,0],[0,-2],[0,-2],[0,0]]),gold)],
  account:[shape([box(26,22,10,6)],dark,light),shape([box(17,22,25,16)],dark),
   shape([circle(19,8.5,4)],gold,light,move([[0,0],[0,0],[0,12],[0,12],[0,0]])),body([[5,15],[25,9],[25,17]])],
  menu_historico:[line([[12,7],[16,11],[25,4.5]],move([[0,3],[0,0],[0,3]])),
   line([[5,13],[18,19],[31,13]]),line([[18,19],[18,30.5]]),body([[5,13],[18,7],[31,13],[31,25],[18,30.5],[5,25]])],
  menu_suporte:[...[13,18,23].map((x,i)=>line([[x,16],[x,22]],move([[0,0],[0,i===1?-4:3],[0,0],[0,i===1?3:-4],[0,0]]))),...render('headset').layers[0].shapes.map(g=>shape(g.it.filter(p=>['sh','rc'].includes(p.ty)),null,gold))],
  channel:[line([[12,20],[24,13],[15,23]]),body([[5,16],[30,6],[25,30],[15,23],[12,27],[11,20]]),line([[5,27],[9,23]],fade)],
  admin_inicio:[line([[7,9],[29,9]],{...fade,...move([[0,0],[0,14],[0,0]])}),line([[12,18],[16,22],[24,13]]),body([[18,4],[30,9],[29,21],[25,27],[18,31.5],[11,27],[7,21],[6,9]])]
 }
 layer.shapes=art[key]
 if(!layer.shapes)throw Error('Unknown menu icon')
 const scale={menu_esim:119,hero_sms_apps:110,menu_assinatura_premium:116,
  menu_servicos:119,account:120,menu_historico:120,menu_suporte:120,channel:119,admin_inicio:117}[key]
 layer.ks.s=prop([scale,scale,100])
 if(key==='menu_suporte')layer.ks.p=prop([256,265,0])
 if(key==='hero_sms_apps')layer.shapes[0].it.at(-1).s=prop([119,119])
 if(key==='hero_sms_apps')Object.assign(layer.ks,turn([0,-9,8,-5,0,0,0,0,0]))
 if(key==='channel')Object.assign(layer.ks,{p:tween([[245,267,0],[267,245,0],[245,267,0]])})
 return gzipSync(JSON.stringify(doc))
}
module.exports=sticker
