'use strict';
const minimum = 26;
function parse(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!raw) return null;
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(raw) || Number(raw) < minimum)
    throw Error('Informe pelo menos R$ 26,00 ou deixe em branco para restaurar o padrão.');
  return Number(raw);
}
function price(cost, rate, margin) {
  if (cost == null || String(cost).trim()==='' || !Number.isFinite(Number(cost)) || cost < 0 ||
      !Number.isFinite(Number(rate)) || rate <= 0) throw Error('Custo ou câmbio indisponível.');
  const cents = Math.ceil(Number(cost)*rate*100-1e-8) + Math.round((parse(margin) ?? minimum)*100);
  if (!Number.isSafeInteger(cents)) throw Error('Preço inválido.');
  return cents/100;
}
function fields(row, rate) {
  const cost = JSON.parse(row.json).yourPrice;
  const base = rate>0 && cost!=null && Number.isFinite(Number(cost)) && cost>=0 ? price(cost,rate,null)-minimum : null;
  const value = parse(row.premium_margin);
  return `<fieldset><legend>Preço por assinatura</legend>
    <p>Custo convertido ${base===null?'indisponível':'R$ '+base.toFixed(2).replace('.',',')}</p>
    <label>Margem personalizada em R$ (mínimo 26, inclui R$ 1 de taxa)</label>
    <input name="custom_profit" type="number" min="26" step="0.01" value="${value??''}" placeholder="26,00"
      oninput="this.form.elements.price.value=this.validity.valid && ${base!==null} ? (${base??0}+Number(this.value||26)).toFixed(2):''">
    <button type="button" onclick="const field=this.form.elements.custom_profit;field.value='';field.dispatchEvent(new Event('input'))">Restaurar padrão</button>
    <label>Preço final estimado em R$</label><input name="price" readonly value="${base===null?'':(base+(value??minimum)).toFixed(2)}">
    <small>Salve para aplicar. Campo vazio usa R$ 26,00.</small></fieldset>`;
}
module.exports={minimum,parse,price,fields};
