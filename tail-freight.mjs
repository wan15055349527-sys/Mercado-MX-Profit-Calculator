const number = value => value !== null && value !== undefined && value !== '' && typeof value !== 'boolean' && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;
export function estimatePaidTail(product, settings) {
  const missing = [];
  const weight = number(product.weight_g);
  const dimensions = ['length_cm','width_cm','height_cm'].map(k=>number(product[k]));
  const factor = number(settings.volume_factor);
  if (!weight) missing.push('重量');
  if (dimensions.some(n=>!n)) missing.push('长宽高');
  if (!factor) missing.push('尾程体积重系数');
  const volumeWeight = dimensions.every(n=>n>0) && factor>0 ? dimensions.reduce((a,b)=>a*b,1)/1000000*factor*1000 : null;
  const billingWeight = weight>0 && volumeWeight!==null ? Math.ceil(Math.max(weight,volumeWeight)) : null;
  const sale = number(product.sale_usd), exchange = number(settings.mxn_per_usd);
  const saleMxn = sale!==null && exchange>0 ? sale*exchange : null;
  if (saleMxn===null) missing.push('售价及 MXN 汇率');
  const rule = billingWeight!==null && saleMxn!==null ? [...(settings.freight_rules||[])].filter(r=>number(r[0])!==null&&Number(r[0])<=billingWeight).sort((a,b)=>Number(a[0])-Number(b[0])).at(-1) : null;
  const freightMxn = rule ? number(rule[saleMxn<299?2:saleMxn<=499?3:4]) : null;
  if (billingWeight!==null && saleMxn!==null && freightMxn===null) missing.push('对应运费档位');
  const share=number(settings.seller_share);
  if (share===null||share>1) missing.push('卖家承担比例');
  const freightUsd=freightMxn!==null&&exchange>0 ? Math.round(freightMxn/exchange*100)/100 : null;
  const suggestedUsd=freightMxn!==null&&share!==null&&share<=1&&exchange>0 ? Math.round(freightMxn*share/exchange*100)/100 : null;
  const manual=product.tail_fee_mode==='manual';
  const manualUsd=number(product.paid_tail_usd);
  const legacyMxn=number(product.paid_tail_mxn);
  const adoptedUsd=manual ? manualUsd ?? (legacyMxn!==null&&exchange>0 ? legacyMxn/exchange : null) : suggestedUsd;
  return {weight,volumeWeight,billingWeight,factor,weightBand:rule?String(rule[1]):null,priceBand:saleMxn===null?null:saleMxn<299?'售价 <299 MXN':saleMxn<=499?'售价 299–499 MXN':'售价 >499 MXN',freightMxn,freightUsd,suggestedUsd,adoptedUsd,source:manual?'manual':'auto',missing};
}
