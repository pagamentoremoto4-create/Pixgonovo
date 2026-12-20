'use strict'
const {variant}=require('./menu-library')
const {gunzipSync}=require('node:zlib')
const color=x=>x?'rgb('+x.c.k.slice(0,3).map(v=>Math.round(v*255)).join(',')+')':'none'
function draw(g){
const st=g.it.find(x=>x.ty==='st'),fl=g.it.find(x=>x.ty==='fl')
return '<g stroke="'+color(st)+'" fill="'+color(fl)+'" stroke-width="'+(st?.w.k||0)+'">'+g.it.map(x=>{
if(x.ty==='sh'){
const {v,i,o,c}=x.ks.k,add=(p,q)=>p.map((z,j)=>z+q[j])
let d='M'+v[0]
for(let n=1;n<v.length+Number(c);n++){let j=n%v.length;d+=' C'+add(v[n-1],o[n-1])+' '+add(v[j],i[j])+' '+v[j]}
return '<path d="'+d+(c?'Z':'')+'"/>'
}
if(x.ty==='el')return '<circle cx="'+x.p.k[0]+'" cy="'+x.p.k[1]+'" r="'+x.s.k[0]/2+'"/>'
if(x.ty==='rc'){let [w,h]=x.s.k;return '<rect x="'+(x.p.k[0]-w/2)+'" y="'+(x.p.k[1]-h/2)+'" width="'+w+'" height="'+h+'" rx="'+x.r.k+'"/>'}
return ''
}).join('')+'</g>'
}
function motion(ks,base=0){
return ['p','r','o'].map(k=>{
let v=ks[k];if(!v?.a)return ''
let values=v.k.map(f=>k==='p'?f.s.slice(0,2).map(n=>n-base).join(' '):k==='o'?f.s[0]/100:f.s[0]).join(';')
return '<'+(k==='o'?'animate attributeName="opacity"':'animateTransform attributeName="transform" type="'+(k==='p'?'translate':'rotate')+'"')+' dur="2s" repeatCount="indefinite" values="'+values+'" keyTimes="'+v.k.map(f=>f.t/120).join(';')+'" calcMode="spline" keySplines="'+v.k.slice(1).map(()=>'.3 0 .7 1').join(';')+'"/>'
}).join('')
}
// Only render our own vector templates, never files supplied by users.
module.exports=function preview(key,theme,size){
 const layer=JSON.parse(gunzipSync(variant(key,theme,size))).layers[0]
 const shapes=layer.shapes.reverse().map(g=>{
  const tr=g.it.at(-1)
  return '<g transform="scale('+tr.s.k[0]/100+')"><g>'+motion(tr)+draw(g)+'</g></g>'
 }).join('')
 return '<svg width="38" height="38" viewBox="-256 -256 512 512" stroke-linecap="round" stroke-linejoin="round"><g>'+motion(layer.ks,256)+'<g transform="scale('+layer.ks.s.k[0]/100+')">'+shapes+'</g></g></svg>'
}
