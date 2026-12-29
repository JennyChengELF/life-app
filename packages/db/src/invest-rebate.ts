import { INVEST_KINDS, investDate, investFeeInCurrency, type InvestAsset, type InvestEvent } from './invest';
import { currencyDigits, roundMoney } from './money';

// 股票手續費折讓（2026-12-29 使用者決定：每筆折讓都屬於一筆原股票買進或賣出，以實際保存的金額計算）

const round = (n: number) => Number(n.toFixed(10));
type Value = { native: number | null; twd: number | null };

export const canRebate = (e: InvestEvent, a?: InvestAsset) => a?.kind === 'stock' && !e.lotteryId && (e.kind === 'buy' || e.kind === 'sell');

export function rebatesOf(events: InvestEvent[], sourceId: string) {
  return events.filter((e) => e.kind === 'rebate' && e.sourceEvent === sourceId && !e.removePending);
}

/** 原手續費換成指定幣別；未填或缺匯率時為 null。 */
export function rebateFee(source: InvestEvent, asset: InvestAsset, currency: string) {
  return source.fee == null ? null : investFeeInCurrency(source, asset, currency);
}

/** 折讓金額換成標的原幣與台幣，匯率沿用原交易。 */
function rebateValue(rebate: InvestEvent, source: InvestEvent, asset: InvestAsset): Value {
  const amount = rebate.cashAmount ?? 0;
  const currency = rebate.cashCurrency || asset.currency;
  const fx = asset.currency === 'TWD' ? 1 : source.fx || null;
  if (currency === asset.currency) return { native: amount, twd: fx ? round(amount * fx) : null };
  if (currency === 'TWD') return { native: fx ? round(amount / fx) : null, twd: amount };
  return { native: null, twd: null };
}

const sum = (a: number | null, b: number | null) => a == null || b == null ? null : round(a + b);

/** 原交易已登記的折讓合計，換成指定幣別；無法換算時為 null。 */
export function rebatedAmount(events: InvestEvent[], source: InvestEvent, asset: InvestAsset, currency: string, exceptId = '') {
  if (currency !== asset.currency && currency !== 'TWD') return null;
  return rebatesOf(events, source.id).filter((e) => e.id !== exceptId).reduce((total, e) => {
    const value = rebateValue(e, source, asset);
    return sum(total, currency === asset.currency ? value.native : value.twd);
  }, 0 as number | null);
}

/** 折讓候選用的日期：原交易扣款／入帳日，未填時改用成交日。 */
export const rebateSourceDate = (e: InvestEvent) => e.cashDate || e.tradeDate;

/**
 * 可一起分配折讓的交易，日期新的在前；原交易與已勾選的（keep）不受日期範圍影響。
 * （2026-12-29 使用者決定：可跨同一家券商的不同股票標的，依原交易扣款／入帳日篩選。）
 */
export function rebateCandidates(assets: InvestAsset[], events: InvestEvent[], source: InvestEvent, currency: string, from: string, to: string, keep: string[] = []) {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const broker = byId.get(source.asset)?.account;
  return events.flatMap((event) => {
    const asset = byId.get(event.asset);
    if (!asset || event.removePending || !canRebate(event, asset)) return [];
    const own = event.id === source.id, day = rebateSourceDate(event);
    if (!own) {
      if (event.asset !== source.asset && (!broker || asset.account !== broker)) return [];
      if (currency !== asset.currency && currency !== 'TWD') return [];
      if (!keep.includes(event.id) && !(day && day >= from && day <= to)) return [];
    }
    const fee = rebateFee(event, asset, currency), prior = rebatedAmount(events, event, asset, currency);
    const remaining = fee == null || prior == null ? null : Math.max(0, fee - prior);
    return own || remaining !== 0 ? [{ event, asset, fee, prior, remaining }] : [];
  }).sort((a, b) => rebateSourceDate(b.event).localeCompare(rebateSourceDate(a.event)) || a.asset.symbol.localeCompare(b.asset.symbol));
}

/** 截至指定日已入帳的折讓，依原交易加總。 */
export function rebateAdjustments(assets: InvestAsset[], events: InvestEvent[], through: string) {
  const totals = new Map<string, Value>();
  const rebates = events.filter((e) => e.kind === 'rebate' && !e.removePending && investDate(e) && investDate(e) <= through);
  if (!rebates.length) return totals;
  const sources = new Map(events.map((e) => [e.id, e]));
  const byId = new Map(assets.map((a) => [a.id, a]));
  for (const rebate of rebates) {
    const source = sources.get(rebate.sourceEvent);
    const asset = source && byId.get(source.asset);
    if (!asset) continue;
    const value = rebateValue(rebate, source, asset);
    const prior = totals.get(source.id) ?? { native: 0, twd: 0 };
    totals.set(source.id, { native: sum(prior.native, value.native), twd: sum(prior.twd, value.twd) });
  }
  return totals;
}

/** 折讓占原手續費的百分比（最多兩位小數）。 */
export function rebateRate(amount: number | null, fee: number | null) {
  if (amount == null || !fee || !Number.isFinite(amount)) return null;
  return Math.round(amount / fee * 10000) / 100;
}

/** 依比例試算；台幣取整元，不超過尚未折讓的手續費。 */
export function rebateEstimate(fee: number | null, rate: number | null, currency: string, remaining = fee) {
  if (fee == null || rate == null || !Number.isFinite(rate) || rate < 0) return null;
  return roundMoney(Math.max(0, Math.min(fee * rate / 100, remaining ?? Infinity)), currency);
}

/** 依權重分配總額，用最小貨幣單位補齊尾差，加總一定等於總額。 */
export function allocateRebate(total: number, weights: number[], currency: string) {
  const all = weights.reduce((a, b) => a + b, 0);
  if (!(all > 0) || !(total > 0)) return weights.map(() => 0);
  const factor = 10 ** currencyDigits(currency);
  const units = Math.round(total * factor);
  const shares = weights.map((weight) => units * weight / all);
  const result = shares.map((share) => Math.floor(share + 1e-9));
  let left = units - result.reduce((a, b) => a + b, 0);
  const order = shares.map((share, i) => ({ i, rest: share - result[i] })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    result[i]++;
    left--;
  }
  return result.map((value) => value / factor);
}

/** rows 為這次要存的折讓；events 需包含存檔後的所有紀錄。 */
export function validateRebates(rows: InvestEvent[], assets: InvestAsset[], events: InvestEvent[]) {
  for (const row of rows) {
    const source = events.find((e) => e.id === row.sourceEvent && !e.removePending);
    const asset = assets.find((a) => a.id === source?.asset);
    if (!source || !asset || !canRebate(source, asset)) throw new Error('折讓要從原本的股票買進或賣出紀錄新增');
    if (source.asset !== row.asset) throw new Error('這筆交易已有手續費折讓，請先刪除折讓再更換標的');
    if (!row.cashDate) throw new Error('請填折讓入帳日期');
    if (row.cashAmount == null || !Number.isFinite(row.cashAmount) || row.cashAmount <= 0) throw new Error('折讓金額須大於 0');
    if (!row.cashCurrency) throw new Error('請選擇折讓入帳幣別');
    if (row.cashCurrency !== asset.currency && row.cashCurrency !== 'TWD') throw new Error(`折讓入帳幣別須為 ${asset.currency} 或 TWD`);
    const fee = rebateFee(source, asset, asset.currency);
    const total = rebatesOf(events, source.id).reduce((value, e) => sum(value, rebateValue(e, source, asset).native), 0 as number | null);
    if (fee == null || total == null) continue;
    // 入帳金額會取到最小貨幣單位，容許半個單位的進位差。
    const tolerance = row.cashCurrency === 'TWD' ? 0.5 / (asset.currency === 'TWD' ? 1 : source.fx || 1) : 0.005;
    if (total - fee > tolerance + 1e-6) {
      throw new Error(`${asset.symbol} ${investDate(source)} ${INVEST_KINDS[source.kind]}：累計折讓不能超過原手續費 ${fee} ${asset.currency}`);
    }
  }
}
