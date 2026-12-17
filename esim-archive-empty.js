'use strict';
const {bannerPath}=require('./esim-banner');
const {tx}=require('./esim-fulfillment');
const key='archive_empty_keep_claro20_20261217';

async function archiveEmpty(filename){
 return tx(filename,async({get,all,run})=>{
  if(await get('SELECT id FROM esim_menu_migrations WHERE id=?',[key]))return {already:true};
  const plans=await all(`SELECT p.*,
   EXISTS(SELECT 1 FROM esim_estoque e WHERE e.plano_id=p.id AND e.status='DISPONIVEL') stocked,
   EXISTS(SELECT 1 FROM esim_estoque e WHERE e.plano_id=p.id AND e.status='RESERVADO') reserved
   FROM esim_planos p ORDER BY p.id`);
  const matches=plans.filter(p=>String(bannerPath(p)).endsWith('/claro-20.png'));
  if(matches.length!==1)return {blocked:'banner',matches:matches.map(p=>p.id)};
  const keep=matches[0].id;
  const archived=[],protectedIds=[];
  for(const p of plans){
   if(!p.ativo||p.stocked||p.id===keep)continue;
   if(p.reserved||await get(`SELECT 1 WHERE
    EXISTS(SELECT 1 FROM esim38_checkouts WHERE plan_id=? AND state='held')
    OR EXISTS(SELECT 1 FROM esim_manual_fulfillment m JOIN pedidos o ON o.id=m.order_id
     WHERE m.plan_id=? AND o.status NOT IN ('CANCELADO','FINALIZADO'))
    OR EXISTS(SELECT 1 FROM esim_stock_drafts WHERE plan_id=? AND state='waiting' AND created_at>=datetime('now','-1 day'))`,[p.id,p.id,p.id])){
    protectedIds.push(p.id);
    continue;
   }
   await run('UPDATE esim_planos SET ativo=0 WHERE id=?',[p.id]);
   archived.push(p.id);
  }
  await run('UPDATE esim_planos SET ativo=1 WHERE id=? AND ativo=0',[keep]);
  await run('INSERT INTO esim_menu_migrations(id) VALUES(?)',[key]);
  const summary=await get(`SELECT COUNT(*) active,SUM(CASE WHEN NOT EXISTS(
   SELECT 1 FROM esim_estoque e WHERE e.plano_id=p.id AND e.status='DISPONIVEL') THEN 1 ELSE 0 END) empty
   FROM esim_planos p WHERE ativo=1`);
  return {keep,archived,protectedIds,...summary};
 });
}
module.exports=archiveEmpty;
