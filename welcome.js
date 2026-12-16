'use strict'
const path=require('node:path')
const channel='-1001923840588'
const caption=`🔓 BOAS-VINDAS À CENTRALUNLOCKER!

Aqui você acompanha as novidades da loja em primeira mão.

🔓 Desbloqueios de aparelhos
📱 Reposição de eSIMs
⭐ Assinaturas Premium
🌐 Serviços digitais
🔥 Promoções e vendas em tempo real

🔔 Ative as notificações para receber os avisos.

Para comprar ou pedir ajuda, toque em um dos botões abaixo.`

async function welcome(d,config){
 const c=await config()
 if(c.tg_ads!==channel)return
 const bot=d.bot()
 if(!bot)return
 await d.run('CREATE TABLE IF NOT EXISTS channel_welcome(channel TEXT PRIMARY KEY, message_id INTEGER, pinned INTEGER DEFAULT 0)')
 const row=await d.get('SELECT * FROM channel_welcome WHERE channel=?',[channel])
 if(row?.pinned)return 'done'
 if(row&&!row.message_id)return 'uncertain'
 const chat=await bot.getChat(channel)
 if(String(chat.id)!==channel||chat.type!=='channel'||chat.username?.toLowerCase()!=='centralunlockerupdates')return 'wrong_channel'
 const me=await bot.getMe()
 const member=await bot.getChatMember(channel,me.id)
 if(!me.username||!(member.status==='creator'||(member.can_post_messages&&member.can_edit_messages)))return 'permissions'
 let id=row?.message_id
 if(!id){
  const base='https://t.me/'+me.username
  const inline_keyboard=[
   [{text:'🛒 ACESSAR LOJA',url:base+'?start=loja'}],
   [{text:'🎧 ATENDIMENTO',url:base+'?start=canal_suporte'}]
  ]
  const photo=path.join(__dirname,'central-welcome.jpg')
  const claim=await d.run('INSERT OR IGNORE INTO channel_welcome(channel) VALUES(?)',[channel])
  if(!claim.changes)return
  const sent=await bot.sendPhoto(channel,photo,{caption,disable_notification:true,reply_markup:{inline_keyboard}})
  id=sent.message_id
  if(!id)throw Error('missing_id')
  await d.run('UPDATE channel_welcome SET message_id=? WHERE channel=?',[id,channel])
 }
 if(await bot.pinChatMessage(channel,id,{disable_notification:true})){
  await d.run('UPDATE channel_welcome SET pinned=1 WHERE channel=?',[channel])
  return 'pinned'
 }
}
async function support(bot,id){
 const inline_keyboard=[
  [['📱 eSIM','suporte_esim'],['💳 Pagamento','suporte_pagamento']],
  [['📦 Pedido','suporte_pedido'],['📲 Instalação','suporte_instalacao']],
  [['💬 Falar com atendente','suporte_atendente']]
 ].map(row=>row.map(([text,callback_data])=>({text,callback_data})))
 await bot.sendMessage(id,'🎧 Como podemos ajudar?',{reply_markup:{inline_keyboard}})
 return false
}
module.exports={welcome,support}
