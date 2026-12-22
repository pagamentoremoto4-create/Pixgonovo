'use strict';
const transient = e => [408,502,503,504,500].includes(e.httpStatus) ||
  ['ETIMEDOUT','ECONNABORTED','ECONNRESET','EAI_AGAIN'].includes(e.code);

// Only filtered price reads may be replayed. Never retry a payment or activation.
async function readQuote(request, sleep = ms => new Promise(resolve => setTimeout(resolve,ms))) {
  try { return await request(); }
  catch (error) {
    if (!transient(error)) throw error;
    await sleep(600);
    return request();
  }
}

function orderLabel(status) {
  return ({
    awaiting_payment:'Aguardando Pix', payment_creating:'Gerando Pix',
    payment_expired:'Pix expirado', payment_reconciliation:'Pix em análise',
    payment_failed:'Falha no Pix', insufficient_balance:'Saldo insuficiente',
    purchasing:'Solicitando número', paid:'Pago', uncertain:'Compra em análise',
    purchase_rejected:'Compra recusada', number_received:'Aguardando SMS',
    sms_received:'SMS recebido', finished:'Finalizado', canceled:'Cancelado',
    replace_pending:'Trocando número', replace_uncertain:'Troca em análise',
    cancel_pending:'Cancelamento em análise', finish_pending:'Finalizando',
    manual_delivered:'Entrega manual', test_closed:'Teste encerrado'
  })[status] || 'Em acompanhamento';
}
module.exports={readQuote,orderLabel};
