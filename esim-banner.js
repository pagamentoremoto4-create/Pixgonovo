const { internetLabel } = require("./esim-catalog");
const path = require('node:path');
const banners = new Map([
  [23648, ['TIM PRE', 'tim-pre', 0]],
  [101012, ['VIVO 70GB', 'vivo-70', 70]],
  [151508, ['CLARO PRÉ-PAGO • SEM INTERNET', 'claro-pre', 0]],
  [143700, ['TIM PRÉ • ESIM TIM PRÉ +6GB', 'tim-6', 6]],
  [45482, ['CHIP OCUPAR ESPACO', 'ativacao', 0]]
]);

module.exports = async function showEsimBanner(to, plan, options, send, caption) {
  if (!caption?.trim()) return false;
  if (!options.some(row => Number(row.qtd) > 0 && !row.manual)) return false;
  const image=bannerPath(plan);
  if(!image)return false;
  try {
    return await send(to, image, caption, {keepCaption:true});
  } catch {
    console.warn('Banner de eSIM indisponível', plan.id);
    return false;
  }
};

function bannerPath(plan){
  const entry = banners.get(Number(plan.id)) ||
    (plan.categoria==='CLARO' && plan.tipo_plano==='Pré-pago' && ['CLARO PRÉ 20GB','claro-20',20]);
  if (!entry) return false;
  const [name, file, gb] = entry;
  if (String(plan.nome_plano).trim().toUpperCase() !== name) return false;
  const label = internetLabel(plan).replace(/\s/g,'').toUpperCase();
  if (label !== (gb ? 'INTERNET:'+gb+'GB' : 'SEMINTERNET')) return false;
  return path.join(__dirname,'assets','esim',file+'.png');
}
module.exports.bannerPath=bannerPath;
