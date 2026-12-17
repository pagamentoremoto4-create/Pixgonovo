'use strict';

// Bind once by original provider name, then keep the UUID across catalog syncs.
let uuid;
function matches(s){
  return !!uuid && s?.api_provider==='DHRU' && s.api_service_id===uuid;
}
async function install({run,all,get,addColumnIfMissing}){
  await addColumnIfMissing('pedidos','att_preco_original','REAL');
  await addColumnIfMissing('pedidos','att_taxa','REAL');
  await run('CREATE TABLE IF NOT EXISTS att_hot_offer (id INTEGER PRIMARY KEY CHECK(id=1), uuid TEXT NOT NULL UNIQUE)');
  await run(`CREATE TRIGGER IF NOT EXISTS att_snapshot AFTER INSERT ON pedidos
    WHEN NEW.tipo='REVENDA' AND NEW.revenda_id IS NOT NULL AND NEW.valor>=1 AND EXISTS(
      SELECT 1 FROM servicos_catalogo s JOIN att_hot_offer h ON h.uuid=s.api_service_id
      WHERE s.id=NEW.servico_id AND s.api_provider='DHRU')
    BEGIN UPDATE pedidos SET att_preco_original=NEW.valor WHERE id=NEW.id; END`);
  // The order and wallet change commit or roll back together.
  await run(`CREATE TRIGGER IF NOT EXISTS att_settle AFTER UPDATE OF att_taxa ON pedidos
    WHEN OLD.att_taxa IS NULL AND NEW.att_taxa IS NOT NULL
    BEGIN
      UPDATE revendas SET saldo=saldo+(CASE WHEN OLD.cobrado=1 THEN OLD.valor ELSE 0 END)-NEW.att_taxa,
        atualizado_em=CURRENT_TIMESTAMP WHERE id=OLD.revenda_id;
      SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Cliente AT&T ausente') END;
    END`);
  await run(`CREATE TRIGGER IF NOT EXISTS att_default AFTER INSERT ON att_hot_offer
    BEGIN UPDATE servicos_catalogo SET preco_padrao=100,api_manual_price=100,api_price_mode='MANUAL'
      WHERE api_provider='DHRU' AND api_service_id=NEW.uuid; END`);
  uuid=(await get('SELECT uuid FROM att_hot_offer'))?.uuid;
  if(uuid)return;
  const candidates=(await all(`SELECT api_service_id,nome FROM servicos_catalogo
    WHERE ativo=1 AND api_provider='DHRU' AND nome LIKE '%Genric%'`))
    .filter(s=>s.api_service_id && s.nome.toLowerCase().replace(/[^a-z0-9]/g,'')===
      'attusaattiphonegenricallmodelsupportcleanservicenorefundfordenialhotoffer');
  if(candidates.length!==1)return console.warn('AT&T Hot Offer: encontrados',candidates.length);
  await run('INSERT OR IGNORE INTO att_hot_offer(id,uuid) VALUES(1,?)',[candidates[0].api_service_id]);
  uuid=(await get('SELECT uuid FROM att_hot_offer')).uuid;
}
const photo=require('node:path').join(__dirname,'assets','att-usa-iphone.png');
function notice(s,price,brl){
  if(!matches(s))return '';
  const refund=price>1?' Se o valor integral já tiver sido cobrado, devolvemos '+brl(price-1)+' automaticamente em caso de negativa.':'';
  return [
    '📋 Requisitos',
    '• Aparelho quitado e sem débitos.',
    '• IMEI vinculado à AT&T USA.',
    '• Sem registro de perda, roubo ou fraude.',
    '',
    '💰 Valores por aparelho',
    '✅ Desbloqueado: '+brl(price),
    '❌ Negado: R$ 1,00',
    '',
    '⚠️ Aprovação sujeita à análise da operadora.'+refund
  ].join('\n');
}
function caption(s,price,brl){
  return ['🔓 AT&T USA – Desbloqueio iPhone','📱 Todos os modelos compatíveis',notice(s,price,brl)].join('\n\n');
}
function receipt(order,data,result,fee,brl){
  const success=fee===null;
  const reasons={'unpaid payments':'Pagamentos pendentes','past due':'Pagamento em atraso',
    'lost or stolen':'Aparelho registrado como perdido ou roubado',
    "looks like the imei doesn't match an at&t device":'IMEI não corresponde a um aparelho AT&T',
    'resubmit please':'O fornecedor solicitou um novo envio'};
  const reason=reasons[String(result).trim().toLowerCase().replace(/[.!]$/,'')];
  const lines=[success?'🟢 *DESBLOQUEADO COM SUCESSO*':fee?'🔴 *DESBLOQUEIO NEGADO*':'⚠️ *PEDIDO NÃO CONCLUÍDO*',
    '📋 Pedido #'+order.id,'🔓 AT&T USA – Desbloqueio',data,
    success?'📄 Resultado: Unlocked':'📄 Motivo: '+(reason?reason+' ('+result+')':result||'Não informado')];
  if(!success && Number(order.cobrado) && order.valor>fee){
    lines.push('💰 Valor inicial: '+brl(order.valor),'💸 Estorno automático no saldo: '+brl(order.valor-fee));
  }
  lines.push('💳 Total cobrado: '+brl(success?order.valor:fee));
  return lines.filter(Boolean).join('\n');
}
function outcome(status,reply,phase){
  if(!['CANCELADO','FINALIZADO'].includes(phase)&&!['denied','denied_by_carrier','negado'].includes(status))return null;
  // The notification may include the entire receipt instead of just the result.
  const text=String(reply||'').replace(/<br\s*\/?>/gi,'\n').replace(/<[^>]*>/g,' ')
    .replace(/&nbsp;/gi,' ').replace(/&amp;/gi,'&').replace(/&#0?39;|&apos;/gi,"'").replace(/\*/g,'').trim();
  const parts=text.split(/(?:^|\n)\s*Result\s*:\s*/i);
  if(parts.length>2)return 'review';
  const msg=(parts.length===2?parts[1].split(/\n\s*Date\s*:/i)[0]:text)
    .trim().replace(/\s+/g,' ').toLowerCase();
  if(msg==='unlocked')return phase==='FINALIZADO'?'success':'review';
  const result=msg.replace(/[.!]$/,'').replace(/’/g,"'");
  if(result==='resubmit please')return 'refund';
  if(['unpaid payments','past due','lost or stolen',
    "looks like the imei doesn't match an at&t device"].includes(result))return 'fee';
  if(['cancelled','canceled','cancelado'].includes(status))return 'refund';
  if(/server error|technical error|timeout|timed out|insufficient (funds|balance|credits?)|service unavailable|erro técnico|saldo insuficiente/i.test(msg))return 'refund';
  if(/^(?:unlock denied|denied|order rejected|rejected|not unlocked|negado|negada|rejeitado)[.!]?$/.test(msg))return 'fee';
  if(['rejected','reject','rejeitado','denied','denied_by_carrier','negado'].includes(status)&&!msg)return 'fee';
  if(['failed','failure'].includes(status))return 'refund';
  return reply?'review':null;
}
async function settle(run,id,fee,reason){
  return run(`UPDATE pedidos SET att_taxa=?, valor=?, cobrado=?, status='CANCELADO',
    estornado=CASE WHEN cobrado=1 AND valor>? THEN 1 ELSE 0 END,
    motivo_cancelamento=?, atualizado_em=CURRENT_TIMESTAMP
    WHERE id=? AND att_preco_original IS NOT NULL AND att_taxa IS NULL
    AND COALESCE(estornado,0)=0 AND status NOT IN ('FINALIZADO','CANCELADO','CONCLUIDO')`,
    [fee,fee,fee?1:0,fee,reason,id]);
}
module.exports={install,matches,notice,caption,photo,receipt,outcome,settle};
