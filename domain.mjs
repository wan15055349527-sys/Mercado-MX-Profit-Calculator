import {estimatePaidTail} from './tail-freight.mjs';
const present = (value) => value !== null && value !== undefined && value !== "";

export function advertisingMetrics(campaigns = []) {
  const valid = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
  const total = key => {
    if (!campaigns.length || !campaigns.every(c => valid(c?.[key]))) return null;
    const value = campaigns.reduce((sum, c) => sum + c[key], 0);
    return valid(value) ? value : null;
  };
  const ratio = (a, b) => {
    if (a === null || b === null || b === 0) return null;
    const value = a / b;
    return valid(value) ? value : null;
  };
  const sales = total('sales'), spend = total('spend');
  return { sales, spend, roas:ratio(sales, spend), acos:ratio(spend, sales) };
}

const multiply = (...values) =>
  values.every(present) ? values.reduce((result, value) => result * Number(value), 1) : null;
const sum = (...values) =>
  values.every(present) ? values.reduce((result, value) => result + Number(value), 0) : null;

export function calculateProduct(product, settings) {
  const saleCny = multiply(product.sale_usd, settings.cny_per_usd);
  const saleMxn = multiply(product.sale_usd, settings.mxn_per_usd);
  const volume = multiply(product.length_cm, product.width_cm, product.height_cm, 0.000001);
  const seaFirst = multiply(volume, settings.sea_per_m3);
  const airFirst = multiply(product.weight_g, 0.001, settings.air_per_kg);
  const commission = multiply(
    saleCny,
    present(product.commission_rate) ? product.commission_rate : settings.commission_rate,
  );
  const tax = multiply(
    saleCny,
    present(product.tax_rate) ? product.tax_rate : settings.tax_rate,
  );
  const advertising = multiply(saleCny, product.ad_rate);
  const fees = sum(commission, tax, advertising);

  const tailEstimate = estimatePaidTail(product, settings);
  const {freightMxn, weightBand} = tailEstimate;

  const freeTail = multiply(product.tail_usd, settings.cny_per_usd);
  const paidTailUsd = tailEstimate.adoptedUsd;
  const paidTail = multiply(paidTailUsd, settings.cny_per_usd);

  const shipping = (tail) => {
    const mode = (firstLeg) => {
      const baseCost = sum(product.purchase_cny, firstLeg, tail);
      const totalCost = sum(baseCost, fees);
      const profit = present(saleCny) && present(totalCost) ? saleCny - totalCost : null;
      return {
        firstLeg,
        totalCost,
        profit,
        margin: present(profit) && saleCny ? profit / saleCny : null,
      };
    };
    return { sea: mode(seaFirst), air: mode(airFirst) };
  };

  const scenarios = { free: shipping(freeTail), paid: shipping(paidTail) };
  const selected = product.delivery_mode === "包邮" ? scenarios.free : scenarios.paid;
  const selectedTail = product.delivery_mode === "包邮" ? freeTail : paidTail;
  const plannedQty = Number(product.planned_qty || 0);
  const plan = selected[product.plan_mode === "air" ? "air" : "sea"];
  const purchaseBudget = present(product.purchase_cny)
    ? Number(product.purchase_cny) * plannedQty
    : null;
  const firstLegBudget = present(plan.firstLeg) ? plan.firstLeg * plannedQty : null;
  const missing = [
    ["purchase_cny", "采购价"], ["sale_usd", "售价"], ["weight_g", "重量"],
    ["length_cm", "长"], ["width_cm", "宽"], ["height_cm", "高"], ["ad_rate", "广告费率"],
  ].filter(([key]) => !present(product[key])).map(([, label]) => label);
  if (product.delivery_mode === "包邮" && !present(product.tail_usd)) missing.push("包邮尾程费");
  if (product.delivery_mode !== '包邮' && !present(paidTailUsd)) missing.push(...(tailEstimate.source==='manual'?['手动尾程费']:tailEstimate.missing));

  return {
    saleCny,
    saleMxn,
    volume,
    commission,
    tax,
    advertising,
    freightMxn,
    tailEstimate,
    weightBand,
    tailCny: selectedTail,
    sea: selected.sea,
    air: selected.air,
    scenarios,
    missing,
    budget: {
      purchase: purchaseBudget,
      firstLeg: firstLegBudget,
      landed: present(purchaseBudget) && present(firstLegBudget) ? purchaseBudget + firstLegBudget : null,
      revenue: present(saleCny) ? saleCny * plannedQty : null,
      profit: present(plan.profit) ? plan.profit * plannedQty : null,
    },
  };
}

export function inventoryStatus(product) {
  const available = present(product.on_hand) && present(product.reserved)
    ? Number(product.on_hand) - Number(product.reserved)
    : null;
  const daily = present(product.sales_30) ? Number(product.sales_30) / 30 : null;
  const coverageDays = present(available) && daily ? available / daily : null;
  const complete = ["on_hand", "reserved", "inbound", "sales_30", "lead_days", "safety_days"]
    .every((key) => present(product[key]));
  const suggestedQty = complete
    ? Math.max(0, Math.ceil(daily * (Number(product.lead_days) + Number(product.safety_days)) - available - Number(product.inbound)))
    : null;
  return { available, coverageDays, suggestedQty };
}

export function checkDeleteRevision(product, revision) {
  if (!product) throw new Error("商品不存在");
  if (Number(product.revision) !== Number(revision)) {
    throw new Error("商品已变化，请刷新后重新确认删除");
  }
  return true;
}
