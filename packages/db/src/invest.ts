import type { Backend, RowUpdate, RowValues, TableRow } from './backend';
import { ConflictError } from './backend';
import { newId } from './ids';
import { roundMoney } from './money';
import { latestPlans, planItems, planValues, readPlan, readPlanPeriod, validatePlan, validatePlanLink, type InvestPlan, type PlanInput, type PlanItem, type PlanPeriod } from './invest-plans';
import { rebateAdjustments, validateRebates } from './invest-rebate';
import { parseDateText, todayKey } from './time';

export const INVEST_KINDS = {
  buy: '買進', sell: '賣出', redeem: '贖回', switch: '基金換購',
  dividend: '現金股利／配息', stockDividend: '股票配股', premium: '續期保費',
  rebate: '手續費折讓', bonus: '加值回饋', insuranceCost: '保險成本', policyFee: '保單維持費用',
} as const;
export type InvestKind = keyof typeof INVEST_KINDS;
export type AssetKind = 'pending' | 'stock' | 'fund' | 'policy';

export interface InvestAsset {
  id: string;
  symbol: string;
  name: string;
  kind: AssetKind;
  account: string;
  currency: string;
  market: string;
  quoteUrl: string;
  quote: number | null;
  quoteDate: string;
  quoteSource: string;
  quoteFx: number | null;
  quoteFxDate: string;
  /** 不納入一般投資統計（2026-12-29 使用者決定：以整個標的為單位完全排除） */
  excludeStats: boolean;
  /** 股利入帳帳戶（moneyAccounts.id），空白時用券商預設交割帳戶 */
  dividendAccountId: string;
}

export interface InvestEvent {
  id: string;
  kind: InvestKind;
  asset: string;
  tradeDate: string;
  cashDate: string;
  secondAsset: string;
  secondDate: string;
  exDate: string;
  quantity: number | null;
  price: number | null;
  secondQuantity: number | null;
  secondPrice: number | null;
  originalAmount: number | null;
  secondAmount: number | null;
  cashAmount: number | null;
  cashCurrency: string;
  fx: number | null;
  fxSource: '' | 'reference' | 'inferred';
  fxDate: string;
  fee: number | null;
  feeCurrency: string;
  tax: number | null;
  healthFee: number | null;
  externalFee: number | null;
  eligible: number | null;
  perUnit: number | null;
  cashAccount: string;
  category: string;
  moneyId: string;
  moneyMode: '' | 'generated' | 'linked';
  pending: boolean;
  removePending: boolean;
  cashBatchDetails: string;
  dividendFeeCategory: string;
  /** 手續費折讓所屬的原股票交易 */
  sourceEvent: string;
  /** 所屬投資計畫及原定期別 */
  planId: string;
  planPeriodId: string;
  /** 由股票抽籤建立的買進；內容依抽籤紀錄更新 */
  lotteryId: string;
  note: string;
}

export const blankAsset: InvestAsset = {
  id: '', symbol: '', name: '', kind: 'stock', account: '', currency: 'TWD',
  market: 'TW', quoteUrl: '', quote: null, quoteDate: '', quoteSource: '', quoteFx: null, quoteFxDate: '', excludeStats: false, dividendAccountId: '',
};

export function blankInvestEvent(kind: InvestKind = 'buy', date = todayKey()): InvestEvent {
  return {
    id: '', kind, asset: '', tradeDate: date, cashDate: '', secondAsset: '', secondDate: '', exDate: '',
    quantity: null, price: null, secondQuantity: null, secondPrice: null, originalAmount: null, secondAmount: null,
    cashAmount: null, cashCurrency: 'TWD', fx: null, fxSource: '', fxDate: '', fee: null, feeCurrency: '',
    tax: null, healthFee: null, externalFee: null,
    eligible: null, perUnit: null, cashAccount: '', category: '', moneyId: '', moneyMode: '', pending: false,
    removePending: false, cashBatchDetails: '', dividendFeeCategory: '', sourceEvent: '', planId: '', planPeriodId: '', lotteryId: '', note: '',
  };
}

function fromRow<T extends object>(defaults: T, values: RowValues): T {
  return Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, values[key] ?? value])) as T;
}

const round = (n: number) => Number(n.toFixed(10));
const text = (v: unknown) => String(v ?? '').trim();
const isActive = (r: TableRow) => !r.empty && !r.values.deletedAt;
const assetKey = (a: Pick<InvestAsset, 'symbol' | 'account' | 'market' | 'kind'>) =>
  [a.symbol.toUpperCase(), a.account, a.market, a.kind].join('|');

export const investDate = (e: InvestEvent) => e.tradeDate || e.cashDate;
export const investIsPurchase = (e: InvestEvent) => e.kind === 'buy' || e.kind === 'premium';
export const investIsSale = (e: InvestEvent) => e.kind === 'sell' || e.kind === 'redeem';
/** 賣出、贖回、股利、折讓都是入帳 */
export const investIsIncome = (e: InvestEvent) => investIsSale(e) || e.kind === 'dividend' || e.kind === 'rebate';
export const investIsDividend = (e: InvestEvent) => e.kind === 'dividend' || e.kind === 'stockDividend';
export function investUnitAmount(quantity: number | null, price: number | null) {
  if (quantity == null || price == null) return null;
  const amount = quantity * price;
  return Number.isFinite(amount) ? round(amount) : null;
}
export const investOriginal = (e: InvestEvent) => e.originalAmount ?? investUnitAmount(e.quantity, e.price);
const deductions = (e: InvestEvent) => (e.fee ?? 0) + (e.tax ?? 0) + (e.healthFee ?? 0);

export function investFeeInCurrency(e: InvestEvent, a: InvestAsset, currency: string, fx = e.fx) {
  if (!e.fee) return 0;
  const source = e.feeCurrency || a.currency;
  if (source === currency) return e.fee;
  if (fx && source === a.currency && currency === 'TWD') return e.fee * fx;
  if (fx && source === 'TWD' && currency === a.currency) return e.fee / fx;
  return null;
}

// （2026-12-11 使用者決定：保單扣款或實收可試算，手填的金額優先。）
export function investPolicyCashEstimate(e: InvestEvent, a: InvestAsset) {
  if (a.kind !== 'policy' || (!investIsPurchase(e) && !investIsSale(e))) return null;
  const gross = investOriginal(e);
  if (gross == null || !Number.isFinite(gross) || !a.currency || !e.cashCurrency) return null;
  const rate = a.currency === e.cashCurrency ? 1 : e.cashCurrency === 'TWD' ? e.fx : null;
  const fee = investFeeInCurrency(e, a, e.cashCurrency);
  if (rate == null || !Number.isFinite(rate) || rate <= 0 || fee == null) return null;
  const amount = investIsSale(e) ? gross * rate - fee - ((e.tax ?? 0) + (e.healthFee ?? 0)) * rate : gross * rate + fee;
  return Number.isFinite(amount) && amount >= 0 ? roundMoney(amount, e.cashCurrency) : null;
}

// （2026-12-04 使用者決定：股票買進金額可覆寫試算值，後續換算採用已填金額。）
export function investPurchaseAmounts(e: InvestEvent, a: InvestAsset) {
  const stock = a.kind === 'stock';
  const stockAmount = stock && e.quantity != null && e.price != null
    ? a.currency === 'TWD' ? roundMoney(e.quantity * e.price, 'TWD') : round(e.quantity * e.price)
    : null;
  const original = stock ? e.originalAmount ?? stockAmount
    : e.quantity != null && e.price != null ? round(e.quantity * e.price) : null;
  const pricingCurrency = a.currency;
  const sameCurrency = !!pricingCurrency && pricingCurrency === e.cashCurrency;
  const feeInCash = sameCurrency ? investFeeInCurrency(e, a, e.cashCurrency, e.fxSource === 'inferred' ? null : e.fx) : null;
  const suggestedCash = stock && sameCurrency && original != null && Number.isFinite(original) && feeInCash != null
    ? roundMoney(original + feeInCash, e.cashCurrency) : null;
  const enteredFx = e.fxSource !== 'inferred' ? e.fx : null;
  let inferredFx: number | null = null;
  if (!enteredFx && pricingCurrency && pricingCurrency !== 'TWD' && e.cashCurrency === 'TWD' &&
    e.cashAmount && original && (stock || e.price != null)) {
    const feeCurrency = e.feeCurrency || pricingCurrency;
    const cash = e.cashAmount - (feeCurrency === 'TWD' ? e.fee ?? 0 : 0);
    const native = original + (feeCurrency === pricingCurrency ? e.fee ?? 0 : 0);
    if (cash > 0 && (!e.fee || feeCurrency === 'TWD' || feeCurrency === pricingCurrency)) inferredFx = round(cash / native);
  }
  const fx = pricingCurrency === 'TWD' ? 1 : enteredFx ?? inferredFx;
  const fundFx = sameCurrency ? 1 : pricingCurrency && e.cashCurrency === 'TWD' ? enteredFx : null;
  const fundPrice = a.kind === 'fund' && fundFx && e.cashAmount != null && e.quantity
    ? round(e.cashAmount / fundFx / e.quantity) : null;
  let estimatedTwd: number | null = null;
  const cash = e.cashAmount ?? suggestedCash;
  if (pricingCurrency && pricingCurrency !== 'TWD' && enteredFx) {
    if (sameCurrency && cash != null) {
      estimatedTwd = roundMoney(cash * enteredFx, 'TWD');
    } else if (e.cashCurrency === 'TWD' && original != null && Number.isFinite(original) && (stock || e.price != null)) {
      const feeInTwd = investFeeInCurrency(e, a, 'TWD', enteredFx);
      if (feeInTwd != null) estimatedTwd = roundMoney(original * enteredFx + feeInTwd, 'TWD');
    }
  }
  return { stockAmount, suggestedCash, fx, inferredFx, fundPrice, estimatedTwd };
}

export function impliedInvestPrice(e: InvestEvent, a: InvestAsset) {
  if (e.kind === 'buy' && a.kind === 'fund') return investPurchaseAmounts(e, a).fundPrice;
  if (e.price != null || e.cashAmount == null || !e.quantity) return null;
  const fx = a.currency === e.cashCurrency ? 1 : e.cashCurrency === 'TWD' ? e.fx : null;
  return fx ? round(e.cashAmount / e.quantity / fx) : null;
}

function amountForPosition(e: InvestEvent, a: InvestAsset, direction: 'buy' | 'sell') {
  const gross = investOriginal(e);
  const nativeFee = investFeeInCurrency(e, a, a.currency);
  const costs = nativeFee == null ? null : nativeFee + (e.tax ?? 0) + (e.healthFee ?? 0);
  const fromTrade = gross == null || costs == null ? null : round(gross + (direction === 'buy' ? costs : -costs));
  const cash = e.cashAmount;
  const twdCash = cash != null && e.cashCurrency === 'TWD' ? cash : null;
  const nativeCash = cash != null && e.cashCurrency === a.currency ? cash : null;
  const convertedCash = twdCash != null && e.fx && a.currency ? round(twdCash / e.fx) : null;
  const native = nativeCash ?? (e.kind === 'buy' && a.kind === 'fund' ? convertedCash ?? fromTrade : fromTrade ?? convertedCash);
  return { native, twd: twdCash ?? (native == null ? null : a.currency === 'TWD' ? native : e.fx ? round(native * e.fx) : null) };
}

export interface InvestPosition {
  asset: InvestAsset;
  quantity: number;
  cost: number | null;
  twdCost: number | null;
  lastDate: string;
  incomplete: boolean;
}

type InvestGain = { native: number | null; twd: number | null };
type Basis = Pick<InvestPosition, 'cost' | 'twdCost'>;
const add = (a: number | null, b: number | null) => a == null || b == null ? null : round(a + b);

export function investPortfolio(assets: InvestAsset[], events: InvestEvent[], through = todayKey()) {
  const positions = new Map(assets.map((asset) => [asset.id, { asset, quantity: 0, cost: 0, twdCost: 0, lastDate: '', incomplete: false } as InvestPosition]));
  const gains = new Map<string, InvestGain>();
  const shortages = new Set<string>();
  const switched = new Map<string, { basis: Basis; currency: string }>();
  // （2026-12-29 使用者決定：折讓算在原交易，已入帳的才計入；買進降低成本、賣出增加損益，全部賣出後也重算。）
  const rebates = rebateAdjustments(assets, events, through);
  const moves = events.flatMap((e, order) => e.removePending || e.kind === 'rebate' ? [] : [
    { e, order, date: investDate(e), incoming: false },
    ...(e.kind === 'switch' && e.secondDate ? [{ e, order, date: e.secondDate, incoming: true }] : []),
  ]).filter(({ date }) => date && date <= through).sort((a, b) =>
    a.date.localeCompare(b.date) || Number(a.incoming) - Number(b.incoming) || a.order - b.order);

  function increase(p: InvestPosition, quantity: number, basis: Basis) {
    p.quantity = round(p.quantity + quantity);
    p.cost = add(p.cost, basis.cost);
    p.twdCost = add(p.twdCost, basis.twdCost);
  }
  function decrease(p: InvestPosition, quantity: number, id: string): Basis {
    if (quantity - p.quantity > 1e-9 || p.quantity <= 0) {
      shortages.add(id);
      p.incomplete = true;
      p.quantity = round(p.quantity - quantity);
      p.cost = null;
      p.twdCost = null;
      return { cost: null, twdCost: null };
    }
    // （2026-11-27 使用者決定：扣除賣出單位的移動平均成本。）
    const portion = (cost: number | null) => cost == null ? null : round(cost * Math.min(1, quantity / p.quantity));
    const basis = { cost: portion(p.cost), twdCost: portion(p.twdCost) };
    p.quantity = Math.max(0, round(p.quantity - quantity));
    p.cost = p.quantity ? add(p.cost, basis.cost == null ? null : -basis.cost) : 0;
    p.twdCost = p.quantity ? add(p.twdCost, basis.twdCost == null ? null : -basis.twdCost) : 0;
    return basis;
  }

  for (const { e, date, incoming } of moves) {
    const p = positions.get(incoming ? e.secondAsset : e.asset);
    const quantity = incoming ? e.secondQuantity : e.quantity;
    if (!p || !quantity || e.kind === 'dividend') continue;
    p.lastDate = date;
    if (incoming) {
      const prior = switched.get(e.id);
      const externalFee = e.externalFee ?? 0;
      // 換入匯率只對換入幣別有效，不能拿來換算第三種幣別的費用。
      const sameFeeCurrency = p.asset.currency === e.cashCurrency;
      const twdFee = e.cashCurrency === 'TWD' ? externalFee
        : sameFeeCurrency && e.fx ? externalFee * e.fx : externalFee ? null : 0;
      const twdCost = add(prior?.basis.twdCost ?? null, twdFee);
      const nativeFee = sameFeeCurrency ? externalFee : e.fx && twdFee != null ? twdFee / e.fx : externalFee ? null : 0;
      const cost = p.asset.currency === 'TWD' ? twdCost
        : prior?.currency === p.asset.currency ? add(prior.basis.cost, nativeFee)
        : twdCost != null && e.fx && p.asset.currency ? round(twdCost / e.fx) : null;
      increase(p, quantity, { cost, twdCost });
    } else if (investIsPurchase(e)) {
      const amount = amountForPosition(e, p.asset, 'buy');
      const rebate = rebates.get(e.id) ?? { native: 0, twd: 0 };
      increase(p, quantity, { cost: add(amount.native, rebate.native == null ? null : -rebate.native), twdCost: add(amount.twd, rebate.twd == null ? null : -rebate.twd) });
    } else if (e.kind === 'stockDividend' || e.kind === 'bonus') {
      increase(p, quantity, { cost: 0, twdCost: 0 });
    } else {
      const basis = decrease(p, quantity, e.id);
      // （2026-11-27 使用者決定：換購承接原成本；內扣費用已反映在換入數量。）
      if (e.kind === 'switch') switched.set(e.id, { basis, currency: p.asset.currency });
      if (investIsSale(e)) {
        const amount = amountForPosition(e, p.asset, 'sell');
        const rebate = rebates.get(e.id) ?? { native: 0, twd: 0 };
        gains.set(e.id, { native: add(add(amount.native, rebate.native), basis.cost == null ? null : -basis.cost),
          twd: add(add(amount.twd, rebate.twd), basis.twdCost == null ? null : -basis.twdCost) });
      }
    }
  }
  return { positions, gains, shortages };
}

export interface InvestRealizedResult {
  asset: InvestAsset;
  saleGain: number;
  dividend: number;
  saleMissing: number;
  dividendMissing: number;
  total: number | null;
  events: InvestEvent[];
}

/** （2026-12-19 使用者決定）按標的（不同券商分開）累計截至今日的已實現損益及確認實收配息。 */
export function investRealizedResults(assets: InvestAsset[], events: InvestEvent[], through = todayKey(), gains = investPortfolio(assets, events, through).gains) {
  const assetsById = new Map(assets.map((asset) => [asset.id, asset]));
  const results = new Map<string, InvestRealizedResult>();
  for (const event of events) {
    if (event.removePending || (!investIsSale(event) && event.kind !== 'dividend')) continue;
    const date = event.kind === 'dividend' ? event.cashDate || event.tradeDate : investDate(event);
    if (!date || date > through) continue;
    const asset = assetsById.get(event.asset);
    if (!asset) continue;
    const row: InvestRealizedResult = results.get(asset.id) ?? { asset, saleGain: 0, dividend: 0, saleMissing: 0, dividendMissing: 0, total: null, events: [] };
    row.events.push(event);
    if (investIsSale(event)) {
      const gain = gains.get(event.id)?.twd;
      if (gain == null || !Number.isFinite(gain)) row.saleMissing++;
      else row.saleGain = round(row.saleGain + gain);
    } else {
      // 實收金額是收款幣別，fx 是標的原幣到台幣的交易匯率；不能拿來換算第三種幣別。
      const currency = event.cashCurrency || asset.currency;
      const rate = currency === 'TWD' ? 1 : currency && currency === asset.currency && event.fx && event.fx > 0 ? event.fx : null;
      const amount = event.cashDate && event.cashAmount != null && rate != null ? event.cashAmount * rate : null;
      if (amount == null || !Number.isFinite(amount)) row.dividendMissing++;
      else row.dividend = round(row.dividend + amount);
    }
    results.set(asset.id, row);
  }
  return [...results.values()].map((row) => ({ ...row,
    total: row.saleMissing || row.dividendMissing ? null : round(row.saleGain + row.dividend),
    events: row.events.sort((a, b) => (b.kind === 'dividend' ? b.cashDate || b.tradeDate : investDate(b))
      .localeCompare(a.kind === 'dividend' ? a.cashDate || a.tradeDate : investDate(a))),
  })).sort((a, b) => (b.total ?? -Infinity) - (a.total ?? -Infinity) ||
    a.asset.symbol.localeCompare(b.asset.symbol, 'zh-Hant') || a.asset.account.localeCompare(b.asset.account, 'zh-Hant'));
}

export function dividendEligibility(event: InvestEvent, assets: InvestAsset[], events: InvestEvent[]) {
  const asset = assets.find((a) => a.id === event.asset);
  if (!event.exDate || !asset || asset.kind === 'pending' || asset.kind === 'policy' || (asset.kind === 'stock' && asset.market !== 'TW')) return null;
  // （2026-11-27 使用者決定：台灣股票與 ETF 用除權息日以前的成交紀錄核對。）
  const prev = new Date(`${event.exDate}T00:00:00Z`);
  prev.setUTCDate(prev.getUTCDate() - 1);
  if (!Number.isFinite(prev.getTime())) return null;
  const related = events.filter((e) => e.asset === asset.id || e.secondAsset === asset.id);
  const position = investPortfolio([asset], related, prev.toISOString().slice(0, 10)).positions.get(asset.id);
  return position?.incomplete ? null : position?.quantity ?? null;
}

export function dividendEstimate(e: InvestEvent, qualified: number | null, asset: InvestAsset) {
  if (e.kind !== 'dividend') return null;
  const base = e.originalAmount ?? investUnitAmount(e.eligible ?? qualified, e.perUnit);
  if (base == null || !Number.isFinite(base)) return null;
  const multiplier = !e.cashCurrency || e.cashCurrency === asset.currency ? 1 : e.cashCurrency === 'TWD' ? e.fx : null;
  if (multiplier == null || !Number.isFinite(multiplier) || multiplier <= 0) return null;
  const estimate = round((base - deductions(e)) * multiplier);
  if (!Number.isFinite(estimate)) return null;
  // （2026-12-28 使用者決定：台幣實收四捨五入至整數，外幣保留小數。）
  return Math.max(0, e.cashCurrency === 'TWD' ? Math.round(estimate) : estimate);
}

export function validateInvest(e: InvestEvent, assets: InvestAsset[]) {
  const a = assets.find((a) => a.id === e.asset);
  if (!a || !(e.kind in INVEST_KINDS)) throw new Error('請選擇交易類型與標的');
  if (!investDate(e) || [e.tradeDate, e.cashDate, e.secondDate, e.exDate].some((d) => d && parseDateText(d) !== d)) {
    throw new Error('請填寫正確日期');
  }
  if ([e.quantity, e.price, e.secondQuantity, e.secondPrice, e.originalAmount, e.secondAmount, e.cashAmount, e.fx,
    e.fee, e.tax, e.healthFee, e.externalFee, e.eligible, e.perUnit].some((n) => n != null && (!Number.isFinite(n) || n < 0))) {
    throw new Error('股數、金額和匯率須為非負數字');
  }
  if (e.fx === 0) throw new Error('匯率須大於 0');
  if (e.fee && e.feeCurrency && e.feeCurrency !== a.currency && e.feeCurrency !== e.cashCurrency) throw new Error('手續費幣別須符合計價或扣款幣別');
  if (e.quantity === 0 || e.secondQuantity === 0) throw new Error('交易股數或單位數須大於 0');
  if (e.kind === 'switch') {
    if ((a.kind !== 'fund' && a.kind !== 'policy') || !assets.some((target) =>
      target.id === e.secondAsset && (target.kind === 'fund' || target.kind === 'policy') && target.id !== a.id)) {
      throw new Error('請選擇不同的換出與換入基金');
    }
    if (!e.quantity && !e.secondQuantity) throw new Error('至少填入一邊已確認的單位數');
    if (e.secondQuantity && !e.secondDate) throw new Error('已確認換入單位時，請填換入日期');
    if (e.secondDate && e.secondDate < investDate(e)) throw new Error('換入日期不能早於換出日期');
  }
}

export interface InvestSnapshot { assets: InvestAsset[]; events: InvestEvent[]; plans: InvestPlan[]; planPeriods: PlanPeriod[] }

function missingField(row: TableRow, field: string) {
  const raw = row.raw[field];
  return !row.errors.includes(field) && (raw == null || (typeof raw === 'string' && !raw.trim()));
}

function eventFill(row: TableRow, assets: Map<string, InvestAsset>, now: number): RowUpdate[] {
  if (!isActive(row)) return [];
  const parsed = Object.fromEntries(Object.entries(row.values).filter(([key]) => !missingField(row, key)));
  const e = fromRow(blankInvestEvent('buy', ''), parsed);
  const asset = assets.get(e.asset);
  if (!asset || typeof parsed.kind !== 'string' || !Object.hasOwn(INVEST_KINDS, parsed.kind) || !investDate(e) ||
    [e.tradeDate, e.cashDate].some((date) => date && parseDateText(date) !== date) || row.errors.length) return [];

  const values: RowValues = {};
  if (missingField(row, 'id')) values.id = newId(now);
  if (missingField(row, 'createdAt')) values.createdAt = now;
  if (missingField(row, 'updatedAt')) values.updatedAt = now;

  const fillNumber = (field: 'fx' | 'price' | 'originalAmount' | 'secondPrice' | 'secondAmount', value: number | null) => {
    if (!missingField(row, field) || value == null || !Number.isFinite(value) || value < 0) return;
    e[field] = value;
    values[field] = value;
  };
  // （2026-12-13 使用者決定：補登時只補空值；實收／實扣、成交日及記帳連結沿用原資料。）
  if (e.kind !== 'rebate' && !e.moneyId && !e.pending && !e.removePending) {
    const second = e.kind === 'switch' ? assets.get(e.secondAsset) : undefined;
    const rateCurrency = e.kind === 'switch' ? second?.currency : asset.currency;
    e.cashCurrency = text(parsed.cashCurrency);
    if (rateCurrency === 'TWD') fillNumber('fx', 1);

    if (e.kind === 'dividend') {
      fillNumber('originalAmount', investUnitAmount(e.eligible, e.perUnit));
    } else if (e.kind !== 'stockDividend') {
      const amounts = investPurchaseAmounts(e, asset);
      const fundPrice = e.kind === 'buy' && asset.kind === 'fund' && !e.fee && !e.tax && !e.healthFee && !e.externalFee
        ? amounts.fundPrice : null;
      fillNumber('price', e.quantity && e.originalAmount != null ? round(e.originalAmount / e.quantity) : fundPrice);
      const gross = e.kind === 'buy' && asset.kind === 'stock'
        ? investPurchaseAmounts(e, asset).stockAmount : investUnitAmount(e.quantity, e.price);
      fillNumber('originalAmount', gross);
      if (second) {
        fillNumber('secondAmount', investUnitAmount(e.secondQuantity, e.secondPrice));
        if (e.secondQuantity && e.secondAmount != null) fillNumber('secondPrice', round(e.secondAmount / e.secondQuantity));
      }
      const canInferFromGross = asset.kind === 'stock' ||
        (asset.kind === 'fund' && e.originalAmount === investUnitAmount(e.quantity, e.price));
      if (e.kind === 'buy' && canInferFromGross && !e.tax && !e.healthFee && !e.externalFee &&
        missingField(row, 'fx') && missingField(row, 'fxSource') && missingField(row, 'fxDate')) {
        const inferredFx = investPurchaseAmounts(e, asset).inferredFx;
        if (inferredFx != null && inferredFx > 0) {
          fillNumber('fx', inferredFx);
          values.fxSource = 'inferred';
        }
      }
    }
  }
  return Object.keys(values).length ? [{ rowNumber: row.rowNumber, values, expectRaw: row.raw }] : [];
}

export class InvestStore {
  constructor(readonly backend: Backend) {}
  private loadQueue = Promise.resolve();

  load(includeRemoved = false): Promise<InvestSnapshot> {
    const load = this.loadQueue.then(async () => {
      try { return await this.loadNow(includeRemoved); }
      catch (error) {
        if (!(error instanceof ConflictError)) throw error;
        return this.loadNow(includeRemoved);
      }
    });
    this.loadQueue = load.then(() => undefined, () => undefined);
    return load;
  }

  private async readAssets(assets: TableRow[]): Promise<InvestAsset[]> {
    // （2026-11-27 使用者決定：直接在試算表建立的有代號標的也要可用。）
    const now = Date.now();
    const updates = assets.filter((row) => isActive(row) && text(row.values.symbol)).flatMap((row) => {
      const v = row.values;
      const values: RowValues = {};
      if (!text(v.id)) values.id = newId(now);
      if (v.createdAt == null && !row.errors.includes('createdAt')) values.createdAt = now;
      if (v.updatedAt == null && !row.errors.includes('updatedAt')) values.updatedAt = now;
      return Object.keys(values).length ? [{ rowNumber: row.rowNumber, expectId: String(v.id ?? ''), values }] : [];
    });
    if (updates.length) {
      await this.backend.update('investAssets', updates);
      const byRow = new Map(updates.map((row) => [row.rowNumber, row.values]));
      for (const row of assets) Object.assign(row.values, byRow.get(row.rowNumber));
    }
    return assets.filter(isActive).map(({ values }) => fromRow(blankAsset, values)).filter((a) => a.id && a.symbol);
  }

  /** 綜合店家頁僅需標的，不載入投資交易。 */
  async loadAssets(): Promise<InvestAsset[]> {
    return this.readAssets(await this.backend.read('investAssets'));
  }

  private async loadNow(includeRemoved: boolean): Promise<InvestSnapshot> {
    const [assets, events, plans, periods] = await Promise.all([this.backend.read('investAssets'), this.backend.read('investEvents'),
      this.backend.read('investPlans'), this.backend.read('investPlanPeriods')]);
    const activeAssets = await this.readAssets(assets);
    const now = Date.now();
    // 畫面預設幣別不是舊交易可用的推算依據，補登只採用標的表實際填寫的幣別。
    const currencies = new Map(assets.map(({ values }) => [text(values.id), text(values.currency)]));
    const byId = new Map(activeAssets.map((asset) => [asset.id, { ...asset, currency: currencies.get(asset.id) ?? '' }]));
    const eventUpdates = events.flatMap((row) => eventFill(row, byId, now));
    if (eventUpdates.length) {
      await this.backend.update('investEvents', eventUpdates);
      const byRow = new Map(eventUpdates.map((row) => [row.rowNumber, row.values]));
      for (const row of events) Object.assign(row.values, byRow.get(row.rowNumber));
    }
    return {
      assets: activeAssets,
      events: events.filter(isActive).map(({ values }) => fromRow(blankInvestEvent('buy', ''), values))
        .filter((e) => e.id && e.asset && (includeRemoved || !e.removePending)),
      plans: plans.filter(isActive).flatMap((row) => readPlan(row) ?? []),
      planPeriods: periods.filter(isActive).flatMap((row) => readPlanPeriod(row) ?? []),
    };
  }

  private async save(table: 'investAssets' | 'investEvents', values: RowValues) {
    const now = Date.now();
    const id = text(values.id) || newId(now);
    const rows = await this.backend.read(table);
    const previous = rows.find((row) => row.values.id === id);
    if (previous?.values.deletedAt) throw new Error('這筆資料已經刪除，請重新整理');
    if (previous) await this.backend.update(table, [{ rowNumber: previous.rowNumber, expectId: id, values: { ...values, id, updatedAt: now } }]);
    else await this.backend.append(table, [{ ...values, id, createdAt: now, updatedAt: now }]);
    return id;
  }

  async saveAsset(asset: InvestAsset) {
    const a = { ...asset, name: asset.name.trim(), symbol: asset.symbol.trim().toUpperCase(),
      account: asset.account.trim(), market: asset.market.trim().toUpperCase(), currency: asset.currency.trim().toUpperCase() };
    if (!a.symbol) throw new Error('請填標的代號');
    if (a.currency && !/^[A-Z]{3}$/.test(a.currency)) throw new Error('幣別請填三個英文字母，例如 TWD');
    const snap = await this.load();
    if (snap.assets.some((x) => x.id !== a.id && assetKey(x) === assetKey(a))) throw new Error('同一帳戶已有這個標的代號');
    return this.save('investAssets', { ...a });
  }

  /** 可輸入「代號」或「代號 名稱」。 */
  async addAssetBySymbol(value: string, defaults: Partial<InvestAsset> = {}) {
    const parts = /^([0-9A-Za-z.\-]+)\s+(.+)$/.exec(value.trim());
    const symbol = (parts?.[1] ?? value.trim()).toUpperCase();
    if (!symbol) throw new Error('請填標的代號');
    const { assets } = await this.load();
    const matches = assets.filter((asset) => asset.symbol.trim().toUpperCase() === symbol && (!defaults.account || asset.account === defaults.account));
    if (matches.length > 1) throw new Error('已有多筆相同代號，請在原清單選擇正確的標的');
    if (matches[0]) return matches[0].id;
    // （2026-11-27 使用者決定：交易表單快速新增只收代號，其餘資料到更多補填。）
    return this.saveAsset({ ...blankAsset, symbol, name: parts?.[2] ?? '', kind: 'pending', currency: '', market: '', ...defaults });
  }

  async saveEvent(event: InvestEvent) {
    if (event.lotteryId) throw new Error('這筆買進由股票抽籤建立，請到抽籤紀錄修改');
    const snap = await this.load();
    const { assets, events } = snap;
    validateInvest(event, assets);
    // 改原交易的標的或手續費時，已登記的折讓也要仍然成立。
    const rebates = event.kind === 'rebate' ? [event] : events.filter((e) => e.kind === 'rebate' && e.sourceEvent === event.id && event.id);
    if (rebates.length && !event.removePending) validateRebates(rebates, assets, [...events.filter((e) => e.id !== event.id), event]);
    const stored = events.find((e) => e.id === event.id);
    if (!event.removePending && (event.planId !== (stored?.planId ?? '') || event.planPeriodId !== (stored?.planPeriodId ?? '') ||
      (event.planId && event.asset !== stored?.asset))) {
      const item = validatePlanLink(event, snap);
      if (item) await this.keepPlanPeriod(item, false);
    }
    const asset = assets.find((item) => item.id === event.asset);
    const inferred = event.fxSource === 'inferred' && asset ? investPurchaseAmounts(event, asset).inferredFx : null;
    const values = event.fxSource === 'inferred'
      ? { ...event, fx: inferred, fxSource: inferred == null ? '' : 'inferred', fxDate: '' }
      : event;
    return this.save('investEvents', { ...values });
  }

  private planLock<T>(action: () => Promise<T>): Promise<T> {
    const locks = globalThis.navigator?.locks;
    return locks ? locks.request('life-invest-plans', action) : action();
  }

  /** 期別先留下紀錄，之後計畫改了或買進刪除，原期別仍可恢復待處理。 */
  private async keepPlanPeriod(item: PlanItem, skipped: boolean) {
    const now = Date.now();
    if (!item.period) {
      await this.backend.append('investPlanPeriods', [{ id: item.id, planId: item.plan.id, seriesId: item.plan.seriesId, dueDate: item.dueDate, skipped, createdAt: now, updatedAt: now }]);
    } else if (item.period.skipped !== skipped) {
      await this.backend.update('investPlanPeriods', [{ rowNumber: item.period.rowNumber, expectId: item.id, values: { skipped, updatedAt: now } }]);
    }
  }

  /** （2026-12-29 使用者決定：修改只影響今天起尚未處理的期別，歷史保留。） */
  async savePlan(input: PlanInput, existing?: InvestPlan) {
    return this.planLock(async () => {
      const { assets, plans } = await this.load();
      const asset = assets.find((item) => item.id === input.asset);
      validatePlan(input, asset?.kind);
      if (!asset) throw new Error('請選擇投資標的');
      if (existing && !latestPlans(plans).some((plan) => plan.id === existing.id)) throw new Error('投資計畫已變更，請重新整理');
      const now = Date.now(), id = newId(now);
      // 開始日早於今天時沿用原週期推算，但只從今天起產生期別，避免一次出現大量逾期。
      await this.backend.append('investPlans', [{ ...planValues(input), id, seriesId: existing?.seriesId ?? id, effectiveDate: todayKey(), createdAt: now, updatedAt: now }]);
      return existing?.seriesId ?? id;
    });
  }

  async skipPlanPeriod(id: string, skipped = true) {
    return this.planLock(async () => {
      const item = planItems(await this.load()).find((row) => row.id === id);
      if (!item) throw new Error('計畫期別已變更，請重新整理');
      if (item.event) throw new Error('這一期已有買進紀錄');
      await this.keepPlanPeriod(item, skipped);
    });
  }

  /**
   * 把既有買進歸入計畫，不改動交易與記帳內容；指定期別時只能一筆。
   * （2026-12-29 使用者決定：可一次連結多筆，每筆保留各自的成交日期。）
   */
  async linkPlan(eventIds: string | string[], planId: string, planPeriodId = '') {
    return this.planLock(async () => {
      const ids = [...new Set([eventIds].flat())];
      if (!ids.length) throw new Error('請選擇要連結的買進紀錄');
      if (planPeriodId && ids.length > 1) throw new Error('一期只能連結一筆買進紀錄');
      const snap = await this.load();
      let item: PlanItem | undefined;
      for (const id of ids) {
        const event = snap.events.find((row) => row.id === id);
        if (!event || (event.planId && event.planId !== planId)) throw new Error('請選擇尚未歸入計畫的買進紀錄');
        item = validatePlanLink({ ...event, planId, planPeriodId }, snap);
      }
      if (item) await this.keepPlanPeriod(item, false);
      const rows = new Map((await this.backend.read('investEvents')).filter(isActive).map((row) => [row.values.id, row]));
      const now = Date.now();
      await this.backend.update('investEvents', ids.map((id) => {
        const row = rows.get(id);
        if (!row) throw new ConflictError();
        return { rowNumber: row.rowNumber, expectId: id, values: { planId, planPeriodId: planPeriodId || null, updatedAt: now } };
      }));
    });
  }

  /** 同一次入帳的折讓一起新增，不會只存一部分。 */
  async addRebates(rows: InvestEvent[]) {
    if (!this.backend.writeBatch) throw new Error('資料來源不支援新增折讓');
    if (!rows.length) throw new Error('請選擇折讓所屬的交易');
    const { assets, events } = await this.load();
    const now = Date.now();
    const added = rows.map((row) => ({ ...row, id: newId(now) }));
    for (const row of added) validateInvest(row, assets);
    validateRebates(added, assets, [...events, ...added]);
    await this.backend.writeBatch([{ table: 'investEvents', append: added.map((row) => ({ ...row, createdAt: now, updatedAt: now })) }]);
    return added.map((row) => row.id);
  }

  async saveCashLinks(events: InvestEvent[], assets: InvestAsset[]) {
    if (!this.backend.writeBatch) throw new Error('資料來源不支援合併記帳');
    const rows = new Map((await this.backend.read('investEvents')).filter(isActive).map((row) => [row.values.id, row]));
    const now = Date.now();
    const update = events.map((event) => {
      validateInvest(event, assets);
      const row = rows.get(event.id);
      if (!row) throw new Error('找不到投資紀錄，請重新整理');
      const { cashDate, cashAccount, cashCurrency, cashAmount, category, moneyId, moneyMode, pending, cashBatchDetails } = event;
      return { rowNumber: row.rowNumber, expectId: event.id,
        values: { cashDate, cashAccount, cashCurrency, cashAmount, category, moneyId, moneyMode, pending,
          cashBatchDetails: cashBatchDetails || null, dividendFeeCategory: event.dividendFeeCategory || null, updatedAt: now } };
    });
    await this.backend.writeBatch([{ table: 'investEvents', update }]);
  }

  async saveQuotes(quotes: (Pick<InvestAsset, 'id'> & Partial<Pick<InvestAsset, 'quote' | 'quoteDate' | 'quoteSource' | 'quoteFx' | 'quoteFxDate'>>)[]) {
    const rows = await this.backend.read('investAssets');
    const updates = quotes.flatMap(({ id, ...values }) => {
      const row = rows.find((r) => r.values.id === id && !r.values.deletedAt);
      if (!row) return [];
      if (values.quoteDate && values.quoteDate < text(row.values.quoteDate)) {
        delete values.quote; delete values.quoteDate; delete values.quoteSource;
      }
      if (values.quoteFxDate && values.quoteFxDate < text(row.values.quoteFxDate)) {
        delete values.quoteFx; delete values.quoteFxDate;
      }
      return [{ rowNumber: row.rowNumber, expectId: id, values: { ...values, updatedAt: Date.now() } }];
    });
    if (updates.length) await this.backend.update('investAssets', updates);
  }

  async removeEvent(event: InvestEvent) {
    const now = Date.now();
    await this.save('investEvents', { ...event, deletedAt: now });
  }
}
