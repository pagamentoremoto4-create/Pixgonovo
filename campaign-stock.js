'use strict';

module.exports = function campaignStock({get:read,all:list,run:write,type,product,providers,getConfig}) {
  const {tentar}=require('./jarvis-eventos.cjs');
  const retry=fn=>(...args)=>tentar('sqlite',()=>fn(...args));
  const get=retry(read), all=retry(list), run=retry(write);
  async function classify(c) {
    if (!c.premiumService && ['SERVICO','LEGACY_SERVICO'].includes(type(c))) {
      const id = Number(c.compra_ref || c.servico_id_compra);
      const row = await get('SELECT api_provider FROM servicos_catalogo WHERE id=?',[id]);
      if (['GGSOMA','RENQIS'].includes(row?.api_provider)) return { ...c, premiumService:id };
    }
    return c;
  }
  const managed = c => c.premiumService || ['ESIM','LEGACY_ESIM','PREMIUM'].includes(type(c));
  const unavailable = 'Estoque indisponível';
  const unknown = 'Estoque não confirmado pela API';
  const binding = 'id=? AND compra_tipo IS ? AND compra_ref IS ? AND produto_id IS ? AND servico_id_compra IS ?';
  const args = c => [c.id,c.compra_tipo??null,c.compra_ref??null,c.produto_id??null,c.servico_id_compra??null];

  async function reason(c,catalogs) {
    const id = Number(c.premiumService || c.compra_ref || c.produto_id);
    if (!Number.isSafeInteger(id) || id<=0) return unavailable;
    if (!c.premiumService && type(c)!=='PREMIUM') {
      const row = await get(`SELECT (SELECT COUNT(*) FROM esim_estoque WHERE plano_id=p.id AND status='DISPONIVEL') AS qty FROM esim_planos p WHERE p.id=? AND p.ativo=1 AND p.revisar_categoria=0
       `,[id]);
      c.liveStock = row?.qty || 0;
      return c.liveStock>0 ? null : unavailable;
    }
    const p = await product(id);
    if (!p || !p.slug || !providers[p.api_provider]) return unavailable;
    if (await getConfig(p.api_provider.toLowerCase()+'_enabled','0')!=='1') return unavailable;
    const api = providers[p.api_provider];
    try {
      let item;
      if (catalogs) {
        if (!catalogs.has(api)) catalogs.set(api,tentar("estoque",()=>api.readCatalog()).then(rows=>new Map(rows.map(r=>[r.slug,r]))));
        item = (await catalogs.get(api)).get(p.slug);
      } else {
        const data = await tentar("estoque",()=>api.readProduct(p.slug));
        item = data?.product || data;
      }
      if (!item || (item.slug!=null && item.slug!==p.slug)) return unknown;
      const stock = item.stock;
      if (stock?.inStock===false || stock?.count===0 || stock?.count==='0') return unavailable;
      if (stock?.inStock!==true || !Number.isSafeInteger(Number(stock.count)) || Number(stock.count)<=0) return unknown;
      if (!Number(p.present) || !Number(p.ativo)) return unavailable;
      c.liveStock = Number(stock.count);
      return null;
    } catch { return unknown; }
  }

  // Only consecutive successful sweeps count. A failed lookup blocks delivery
  // without changing campaign state or manufacturing a restock.
  const confirmations = new Map();
  async function check(c,catalogs) {
    c = await classify(c);
    if (!managed(c)) return null;
    const key = JSON.stringify(args(c));
    let why;
    try {
      why = await reason(c,catalogs);
      if (!why && catalogs && c.pausa_estoque && (c.premiumService || type(c)==='PREMIUM')) {
        why = await reason(c);
      }
    } catch (error) {
      confirmations.delete(key);
      throw error;
    }
    if (why || !c.pausa_estoque) confirmations.delete(key);
    if (why===unknown) return why;
    if (why) {
      const result = await run(`UPDATE campanhas_anuncios SET ativo=0,pausa_estoque=1,ultima_detalhes=?,
        atualizado_em=CURRENT_TIMESTAMP WHERE ativo=1 AND `+binding,[why,...args(c)]);
      if (result.changes) console.log('AD_STOCK paused',c.id,why);
    } else if (catalogs && c.pausa_estoque) {
      const count = (confirmations.get(key)||0)+1;
      if (count<3) {
        confirmations.set(key,count);
        return 'Aguardando confirmação de estoque';
      }
      confirmations.delete(key);
      const result = await run(`UPDATE campanhas_anuncios SET ativo=1,pausa_estoque=0,ultima_detalhes='Estoque confirmado',
        atualizado_em=CURRENT_TIMESTAMP WHERE ativo=0 AND pausa_estoque=1 AND `+binding,args(c));
      if (result.changes) console.log('AD_STOCK resumed',c.id);
    }
    return why;
  }

  async function guard(c) {
    try {
      const why = await check(c);
      if (why) throw Error(why);
    } catch (error) {
      error.stockBlocked = true;
      throw error;
    }
  }

  async function queued(key) {
    const match = /^ad:(\d+):/.exec(key);
    if (!match) return true;
    const c = await get('SELECT * FROM campanhas_anuncios WHERE id=?',[Number(match[1])]);
    return !!c && !c.pausa_estoque && !(await check(c));
  }

  let first = true;
  async function sweep() {
    const catalogs = new Map();
    const campaigns = (await all('SELECT * FROM campanhas_anuncios WHERE ativo=1 OR pausa_estoque=1'));
    let checked = 0, blocked = 0, errors = 0, premium = 0, unconfirmed = 0;
    for (const c of campaigns) {
      try {
        const campaign = await classify(c);
        if (!managed(campaign)) continue;
        checked++;
        if (campaign.premiumService || type(campaign)==='PREMIUM') premium++;
        const why = await check(campaign,catalogs);
        if (why) blocked++;
        if (why===unknown) unconfirmed++;
      }
      catch (error) { errors++; console.error('AD_STOCK error',c.id,error.message); }
    }
    if (first || errors) console.log('AD_STOCK audit',JSON.stringify({checked,premium,esim:checked-premium,blocked,unconfirmed,errors}));
    first = false;
  }
  async function mirror(key) {
    const match = /^(esim|servico):(\d+)$/.exec(key);
    if (!match) throw Error('Produto inválido');
    const c = {compra_tipo:match[1]==='esim'?'ESIM':'PREMIUM',compra_ref:Number(match[2])};
    const why = await reason(c);
    if (why===unknown) return null;
    return why ? 0 : c.liveStock;
  }
  return {guard,queued,sweep,mirror};
};
