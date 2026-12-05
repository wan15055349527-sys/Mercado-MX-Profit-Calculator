import { calculateProduct } from './domain.mjs';

const present = value => value !== null && value !== undefined && value !== '';
const numeric = value => present(value) && typeof value !== 'boolean' && Number.isFinite(Number(value)) ? Number(value) : null;
const productFields = [
  ['sale_usd', '售价', false], ['purchase_cny', '采购成本', true], ['weight_g', '重量', false],
  ['length_cm', '长', false], ['width_cm', '宽', false], ['height_cm', '高', false],
  ['tail_usd', '包邮尾程费', true], ['paid_tail_usd', '手动尾程费', true], ['paid_tail_mxn', '旧版手动尾程费', true], ['commission_rate', '平台佣金率', true, 1],
  ['tax_rate', '税率', true, 1], ['ad_rate', '广告费率', true, 1],
];
const settingsFields = [
  ['cny_per_usd', '人民币汇率', false], ['mxn_per_usd', '墨西哥比索汇率', false],
  ['volume_factor', '尾程体积重系数', false], ['sea_per_m3', '海运单价', true], ['air_per_kg', '空运单价', true], ['seller_share', '卖家运费承担比例', true, 1],
];

/** Copy source values once. Effective fees become editable inputs; clearing one stays unknown. */
export function createSimulationInputs(product = {}, settings = {}) {
  return {
    product: { ...product, commission_rate: present(product.commission_rate) ? product.commission_rate : settings.commission_rate ?? null,
      tax_rate: present(product.tax_rate) ? product.tax_rate : settings.tax_rate ?? null },
    settings: { ...settings, commission_rate: null, tax_rate: null, freight_rules: structuredClone(settings.freight_rules || []) },
  };
}

const finiteTree = value => typeof value === 'number' ? (Number.isFinite(value) ? value : null)
  : Array.isArray(value) ? value.map(finiteTree)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key, finiteTree(child)])) : value;

/** Lowest USD-cent price satisfying the canonical calculator, across all MXN freight bands. */
function solvePrice(product, settings, mode, target) {
  const fees = [product.commission_rate, product.tax_rate, product.ad_rate];
  if (target === null || fees.some(value => value === null) || settings.cny_per_usd === null || product.purchase_cny === null || !product.delivery_mode) return null;
  const coefficient = 1 - fees.reduce((sum, value) => sum + value, 0) - target;
  if (coefficient < -1e-12) return null;
  const paid = product.delivery_mode === '不包邮';
  if (paid && settings.mxn_per_usd === null) return null;
  const mxn = settings.mxn_per_usd;
  const bands = paid ? [
    { minimum: 1, accepts: sale => sale * mxn < 299 },
    { minimum: Math.ceil(299 / mxn * 100 - 1e-9), accepts: sale => sale * mxn >= 299 && sale * mxn <= 499 },
    { minimum: Math.floor(499 / mxn * 100 + 1e-9) + 1, accepts: sale => sale * mxn > 499 },
  ] : [{ minimum: 1, accepts: () => true }];
  const candidates = [];
  for (const band of bands) {
    // Use a price inside this band to obtain its actual fixed costs from calculateProduct.
    let cents = Math.max(1, band.minimum);
    if (!band.accepts(cents / 100)) cents += 1;
    if (!band.accepts(cents / 100)) continue;
    const sample = finiteTree(calculateProduct({ ...product, sale_usd: cents / 100 }, settings));
    const firstLeg = sample[mode].firstLeg;
    const tail = sample.tailCny;
    if (firstLeg === null || tail === null) continue;
    const fixed = product.purchase_cny + firstLeg + tail;
    if (coefficient <= 1e-12 && fixed > 0) continue;
    const needed = coefficient > 1e-12 ? fixed / (settings.cny_per_usd * coefficient) : 0;
    cents = Math.max(cents, Math.ceil(needed * 100 - 1e-9));
    if (!Number.isSafeInteger(cents)) continue;
    // Floating point boundaries can land just short; validate the real result before accepting.
    for (let adjustment = 0; adjustment < 2; adjustment++, cents++) {
      const sale = cents / 100;
      if (!band.accepts(sale)) break;
      const result = calculateProduct({ ...product, sale_usd: sale }, settings)[mode];
      if (Number.isFinite(result.margin) && result.margin >= target - 1e-10) { candidates.push(sale); break; }
    }
  }
  return candidates.length ? Math.min(...candidates) : null;
}

export function simulateProfit(inputProduct, inputSettings, targetMargin = .2) {
  const missing = [], errors = [], warnings = [];
  const normalize = (source, fields) => Object.fromEntries(fields.map(([key, label, allowZero, maximum]) => {
    const raw = source[key], value = numeric(raw);
    const applicable = key === 'paid_tail_usd' ? inputProduct.delivery_mode !== '包邮' && inputProduct.tail_fee_mode === 'manual' && !present(inputProduct.paid_tail_mxn) : key === 'paid_tail_mxn' ? inputProduct.delivery_mode !== '包邮' && inputProduct.tail_fee_mode === 'manual' && !present(inputProduct.paid_tail_usd) : key === 'tail_usd' ? inputProduct.delivery_mode === '包邮' : key === 'volume_factor' ? inputProduct.delivery_mode !== '包邮' && inputProduct.tail_fee_mode !== 'manual' : true;
    if (value === null || value < 0 || (!allowZero && value === 0) || (maximum !== undefined && value > maximum)) {
      if (applicable) {
        if (present(raw)) errors.push(`${label}需填写${allowZero ? '非负' : '大于 0 的'}数字${maximum === 1 ? '，且不能超过 100%' : ''}`);
        else missing.push(label);
      }
      return [key, null];
    }
    return [key, value];
  }));
  const product = { ...inputProduct, ...normalize(inputProduct, productFields) };
  const settings = { ...inputSettings, ...normalize(inputSettings, settingsFields), commission_rate: null, tax_rate: null };
  const rules = Array.isArray(inputSettings.freight_rules) ? inputSettings.freight_rules : [];
  settings.freight_rules = rules.filter(row => Array.isArray(row) && numeric(row[0]) !== null && Number(row[0]) >= 0)
    .map(row => [Number(row[0]), String(row[1] ?? ''), ...[2, 3, 4].map(index => numeric(row[index]) !== null && Number(row[index]) >= 0 ? Number(row[index]) : NaN)])
    .sort((a, b) => a[0] - b[0]);
  if (!['包邮', '不包邮'].includes(product.delivery_mode)) { product.delivery_mode = null; missing.push('配送方式'); }
  const target = numeric(targetMargin);
  const validTarget = target !== null && target >= 0 && target < 1;
  if (!validTarget) errors.push('目标净利润率需填写 0% 至小于 100% 的数字');
  const calculation = finiteTree(calculateProduct(product, settings));
  if (!product.delivery_mode) {
    calculation.tailCny = null;
    for (const mode of ['sea', 'air']) Object.assign(calculation[mode], { totalCost: null, profit: null, margin: null });
  }
  if (product.delivery_mode === '不包邮' && product.tail_fee_mode !== 'manual' && calculation.freightMxn === null) missing.push('当前重量及售价对应的尾程运费档位');
  const rates = [product.commission_rate, product.tax_rate, product.ad_rate];
  const feeRate = rates.every(value => value !== null) ? rates.reduce((sum, value) => sum + value, 0) : null;
  if (feeRate !== null && feeRate >= 1) warnings.push('费率合计已达到或超过 100%，有固定成本时无法保本。');
  else if (validTarget && feeRate !== null && feeRate + target >= 1) warnings.push('目标净利润率与费率合计达到或超过 100%，有固定成本时无法达到目标。');
  const prices = Object.fromEntries(['sea', 'air'].map(mode => [mode, {
    breakEvenUsd: solvePrice(product, settings, mode, 0),
    targetUsd: solvePrice(product, settings, mode, validTarget ? target : null),
  }]));
  return { calculation, prices, missing: [...new Set(missing)], errors, warnings, feeRate };
}
