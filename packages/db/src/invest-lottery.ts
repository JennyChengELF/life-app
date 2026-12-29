import type { Backend, RowValues, TableRow, TableWrite } from './backend';
import { blankInvestEvent, type InvestAsset, type InvestEvent } from './invest';
import { roundMoney } from './money';
import { parseDateText, todayKey } from './time';

// 股票抽籤（2026-12-29 使用者決定：一次扣款、未中籤一次退款；預計與實際分開保存，中籤股票確認入帳才建立買進）

export type LotteryOutcome = '' | 'won' | 'lost' | 'invalid' | 'abandoned' | 'chargeFailed';
export type LotterySide = 'charge' | 'refund';
export const LOTTERY_SIDES = { charge: '扣款', refund: '退款' } as const;
export type LotteryAmounts = { principal: number; applyFee: number; noticeFee: number };
export const LOTTERY_PARTS = ['principal', 'applyFee', 'noticeFee'] as const;
export type LotteryPart = (typeof LOTTERY_PARTS)[number];

export interface Lottery {
  id: string;
  rowNumber: number;
  updatedAt: number;
  asset: string;
  broker: string;
  /** 扣款帳戶（moneyAccounts.id） */
  accountId: string;
  price: number | null;
  shares: number | null;
  applyFee: number | null;
  noticeFee: number | null;
  openDate: string;
  closeDate: string;
  appliedDate: string;
  chargeDue: string;
  chargedDate: string;
  chargedPrincipal: number | null;
  chargedApplyFee: number | null;
  chargedNoticeFee: number | null;
  drawDate: string;
  outcome: LotteryOutcome;
  resultDate: string;
  invalidReason: string;
  refundDue: string;
  refundedDate: string;
  refundAccountId: string;
  refundedPrincipal: number | null;
  refundedApplyFee: number | null;
  refundedNoticeFee: number | null;
  listingDue: string;
  listedDate: string;
  listedShares: number | null;
  listedPrincipal: number | null;
  note: string;
  chargeMoneyId: string;
  chargeMoneyMode: '' | 'generated' | 'linked';
  chargePending: boolean;
  refundMoneyId: string;
  refundMoneyMode: '' | 'generated' | 'linked';
  refundPending: boolean;
  /** 待同步的記帳內容，完成後清空 */
  cashDraft: string;
  removePending: boolean;
}

export interface LotteryDefaults { shares: number; applyFee: number; noticeFee: number; broker: string }
export const DEFAULT_LOTTERY_SETTINGS: LotteryDefaults = { shares: 1000, applyFee: 20, noticeFee: 50, broker: '' };

export const blankLottery = (defaults: LotteryDefaults = DEFAULT_LOTTERY_SETTINGS): Lottery => ({
  id: '', rowNumber: 0, updatedAt: 0, asset: '', broker: defaults.broker, accountId: '', price: null, shares: defaults.shares, applyFee: defaults.applyFee, noticeFee: defaults.noticeFee,
  openDate: '', closeDate: '', appliedDate: '', chargeDue: '', chargedDate: '', chargedPrincipal: null, chargedApplyFee: null, chargedNoticeFee: null,
  drawDate: '', outcome: '', resultDate: '', invalidReason: '', refundDue: '', refundedDate: '', refundAccountId: '', refundedPrincipal: null, refundedApplyFee: null, refundedNoticeFee: null,
  listingDue: '', listedDate: '', listedShares: null, listedPrincipal: null, note: '',
  chargeMoneyId: '', chargeMoneyMode: '', chargePending: false, refundMoneyId: '', refundMoneyMode: '', refundPending: false, cashDraft: '', removePending: false,
});

const DATE_FIELDS = ['openDate', 'closeDate', 'appliedDate', 'chargeDue', 'chargedDate', 'drawDate', 'resultDate', 'refundDue', 'refundedDate', 'listingDue', 'listedDate'] as const;
const AMOUNT_FIELDS = ['price', 'applyFee', 'noticeFee', 'chargedPrincipal', 'chargedApplyFee', 'chargedNoticeFee',
  'refundedPrincipal', 'refundedApplyFee', 'refundedNoticeFee', 'listedPrincipal'] as const;
const min = (a: string, b: string) => a < b ? a : b;

function readLottery({ values, rowNumber }: TableRow): Lottery {
  const blank = blankLottery();
  return { ...Object.fromEntries(Object.entries(blank).map(([key, fallback]) => {
    const value = values[key];
    if (typeof fallback === 'boolean') return [key, value === true];
    if (typeof fallback === 'string') return [key, value == null ? '' : String(value).trim()];
    return [key, typeof value === 'number' ? value : null];
  })), broker: String(values.broker ?? '').trim(), rowNumber, updatedAt: Number(values.updatedAt) || 0 } as Lottery;
}

function lotteryValues({ rowNumber, updatedAt, ...lottery }: Lottery): RowValues {
  return Object.fromEntries(Object.entries(lottery).map(([key, value]) => [key, value === '' ? null : value])) as RowValues;
}

// ── 金額與進度 ──

export const lotteryTotal = (amounts: LotteryAmounts) => roundMoney(amounts.principal + amounts.applyFee + amounts.noticeFee, 'TWD');
export function plannedCharge(l: Lottery): LotteryAmounts {
  return { principal: roundMoney((l.price ?? 0) * (l.shares ?? 0), 'TWD'), applyFee: l.applyFee ?? 0, noticeFee: l.noticeFee ?? 0 };
}
/** 實際扣款優先，尚未確認時用預計金額。 */
export function chargeAmounts(l: Lottery): LotteryAmounts {
  const planned = plannedCharge(l);
  return { principal: l.chargedPrincipal ?? planned.principal, applyFee: l.chargedApplyFee ?? planned.applyFee, noticeFee: l.chargedNoticeFee ?? planned.noticeFee };
}
/** （2026-12-29 使用者決定：退款預設退回價款及通知費，申購手續費不退，可依實際修改。） */
export function refundAmounts(l: Lottery): LotteryAmounts {
  const charge = chargeAmounts(l);
  return { principal: l.refundedPrincipal ?? charge.principal, applyFee: l.refundedApplyFee ?? 0, noticeFee: l.refundedNoticeFee ?? charge.noticeFee };
}
export const sideAmounts = (l: Lottery, side: LotterySide) => side === 'charge' ? chargeAmounts(l) : refundAmounts(l);
export const sideDate = (l: Lottery, side: LotterySide) => side === 'charge' ? l.chargedDate : l.refundedDate;
export const sideDue = (l: Lottery, side: LotterySide) => side === 'charge' ? l.chargeDue : l.refundDue;
export const sideMoneyId = (l: Lottery, side: LotterySide) => side === 'charge' ? l.chargeMoneyId : l.refundMoneyId;
export const sideMode = (l: Lottery, side: LotterySide) => side === 'charge' ? l.chargeMoneyMode : l.refundMoneyMode;
export const sideAccount = (l: Lottery, side: LotterySide) => side === 'charge' ? l.accountId : l.refundAccountId || l.accountId;

export function confirmSide(l: Lottery, side: LotterySide, date: string, amounts: LotteryAmounts, accountId = ''): Lottery {
  return side === 'charge'
    ? { ...l, chargedDate: date, chargedPrincipal: amounts.principal, chargedApplyFee: amounts.applyFee, chargedNoticeFee: amounts.noticeFee, accountId: accountId || l.accountId }
    : { ...l, refundedDate: date, refundedPrincipal: amounts.principal, refundedApplyFee: amounts.applyFee, refundedNoticeFee: amounts.noticeFee,
      refundAccountId: accountId || l.refundAccountId, accountId: l.accountId || accountId };
}
export function withSideMoney(l: Lottery, side: LotterySide, moneyId: string, mode: Lottery['chargeMoneyMode'], pending: boolean): Lottery {
  return side === 'charge' ? { ...l, chargeMoneyId: moneyId, chargeMoneyMode: mode, chargePending: pending }
    : { ...l, refundMoneyId: moneyId, refundMoneyMode: mode, refundPending: pending };
}

export const LOTTERY_PROGRESS = {
  planned: '有意申購', applied: '已申購', charged: '已扣款，等待開獎', won: '中籤，待入帳', listed: '中籤，已入帳',
  lost: '未中籤，待退款', refunded: '未中籤，已退款', invalidRefund: '不合格，待退款', invalid: '不合格，已結案', abandoned: '放棄申購', chargeFailed: '扣款失敗',
} as const;
export type LotteryProgress = keyof typeof LOTTERY_PROGRESS;

/** 進度由結果與實際日期推算，和記帳是否完成無關。 */
export function lotteryProgress(l: Lottery): LotteryProgress {
  if (l.outcome === 'abandoned' || l.outcome === 'chargeFailed') return l.outcome;
  if (l.outcome === 'won') return l.listedDate ? 'listed' : 'won';
  if (l.outcome === 'lost') return l.refundedDate ? 'refunded' : 'lost';
  if (l.outcome === 'invalid') return l.chargedDate && !l.refundedDate ? 'invalidRefund' : 'invalid';
  return l.chargedDate ? 'charged' : l.appliedDate ? 'applied' : 'planned';
}
const CLOSED = new Set<LotteryProgress>(['listed', 'refunded', 'invalid', 'abandoned', 'chargeFailed']);
export const lotteryClosed = (l: Lottery) => CLOSED.has(lotteryProgress(l));
/** 已到抽籤日，結果尚未確認 */
export const awaitingResult = (l: Lottery, today = todayKey()) => !l.outcome && !!l.appliedDate && !!l.drawDate && l.drawDate <= today;

const clearCharge = { chargedDate: '', chargedPrincipal: null, chargedApplyFee: null, chargedNoticeFee: null };
const clearRefund = { refundedDate: '', refundedPrincipal: null, refundedApplyFee: null, refundedNoticeFee: null };
const clearListing = { listedDate: '', listedShares: null, listedPrincipal: null };

/** 直接選擇目前進度：補上該進度需要的日期（預計日已到就用預計日），清掉之後階段的資料。 */
export function applyLotteryProgress(l: Lottery, progress: LotteryProgress, day: string, today = todayKey()): Lottery {
  const fallback = min(day, today);
  const actual = (due: string) => due && due <= today ? due : fallback;
  if (progress === 'planned' || progress === 'abandoned') return { ...l, outcome: progress === 'planned' ? '' : 'abandoned', appliedDate: '', resultDate: '', ...clearCharge, ...clearRefund, ...clearListing };
  const applied = { ...l, appliedDate: l.appliedDate || (l.closeDate && l.closeDate < fallback ? l.closeDate : fallback) };
  if (progress === 'applied') return { ...applied, outcome: '', resultDate: '', ...clearCharge, ...clearRefund, ...clearListing };
  if (progress === 'chargeFailed') return { ...applied, outcome: 'chargeFailed', resultDate: '', ...clearCharge, ...clearRefund, ...clearListing };
  const charged = { ...applied, chargedDate: l.chargedDate || actual(l.chargeDue) };
  if (progress === 'charged') return { ...charged, outcome: '', resultDate: '', ...clearRefund, ...clearListing };
  const resultDate = l.resultDate || actual(l.drawDate);
  if (progress === 'won') return { ...charged, outcome: 'won', resultDate, ...clearRefund, ...clearListing };
  if (progress === 'listed') return { ...charged, outcome: 'won', resultDate, ...clearRefund, listedDate: l.listedDate || actual(l.listingDue) };
  if (progress === 'lost') return { ...charged, outcome: 'lost', resultDate, ...clearRefund, ...clearListing };
  if (progress === 'refunded') return { ...charged, outcome: 'lost', resultDate, ...clearListing, refundedDate: l.refundedDate || actual(l.refundDue) };
  if (progress === 'invalidRefund') return { ...charged, outcome: 'invalid', resultDate, ...clearRefund, ...clearListing };
  // 不合格已結案：沒扣款就直接結案；有扣款時一併確認退款。
  return { ...applied, outcome: 'invalid', resultDate, ...clearListing, ...(l.chargedDate ? { refundedDate: l.refundedDate || actual(l.refundDue) } : clearRefund) };
}

/** 清單直接確認結果，不改動扣款資料。 */
export function setLotteryResult(l: Lottery, outcome: 'won' | 'lost' | 'invalid', date: string): Lottery {
  return { ...l, outcome, resultDate: date, ...clearRefund, ...clearListing };
}

/** 存檔前把已確認的實際欄位補齊，未確認的清空，避免預計金額日後改動影響已確認資料。 */
export function normalizeLottery(input: Lottery): Lottery {
  let l: Lottery = { ...input, broker: input.broker.trim(), note: input.note.trim(), invalidReason: input.outcome === 'invalid' ? input.invalidReason.trim() : '' };
  l = l.chargedDate ? confirmSide(l, 'charge', l.chargedDate, chargeAmounts(l)) : { ...l, ...clearCharge };
  l = l.refundedDate ? confirmSide(l, 'refund', l.refundedDate, refundAmounts(l)) : { ...l, ...clearRefund, refundAccountId: '' };
  return l.listedDate ? { ...l, listedShares: l.listedShares ?? l.shares, listedPrincipal: l.listedPrincipal ?? chargeAmounts(l).principal } : { ...l, ...clearListing };
}

export function validateLottery(l: Lottery, assets: InvestAsset[], today = todayKey()) {
  const asset = assets.find((item) => item.id === l.asset);
  if (!asset || (asset.kind !== 'stock' && asset.kind !== 'pending')) throw new Error('請選擇或新增股票標的');
  if (DATE_FIELDS.some((key) => l[key] && parseDateText(l[key]) !== l[key])) throw new Error('請填寫正確日期');
  if (AMOUNT_FIELDS.some((key) => l[key] != null && (!Number.isFinite(l[key]) || l[key]! < 0))) throw new Error('單價、費用和金額須為 0 或正數');
  if ([l.shares, l.listedShares].some((n) => n != null && (!Number.isInteger(n) || n <= 0))) throw new Error('股數請填大於 0 的整數');
  for (const [date, label] of [[l.appliedDate, '實際申購日'], [l.chargedDate, '實際扣款日'], [l.resultDate, '開獎確認日'], [l.refundedDate, '實際退款日'], [l.listedDate, '實際入帳日']]) {
    if (date > today) throw new Error(`${label}不能晚於今天，尚未發生請填在預計日期`);
  }
  if (l.outcome && l.outcome !== 'abandoned' && !l.appliedDate) throw new Error('請填實際申購日');
  if (l.chargedDate && !l.appliedDate) throw new Error('請填實際申購日');
  if (l.chargeMoneyId && !l.chargedDate) throw new Error('扣款已有記帳，請先取消或解除扣款記帳');
  if (l.refundMoneyId && !l.refundedDate) throw new Error('退款已有記帳，請先取消或解除退款記帳');
  if (l.refundedDate && l.outcome !== 'lost' && l.outcome !== 'invalid' && l.outcome !== 'chargeFailed') throw new Error('只有未中籤、不合格或扣款失敗可以登記退款');
  if (l.refundedDate && l.chargedDate && lotteryTotal(refundAmounts(l)) > lotteryTotal(chargeAmounts(l))) throw new Error('退款金額不能大於實際扣款金額');
  if (l.listedDate) {
    if (l.outcome !== 'won') throw new Error('只有中籤可以確認股票入帳');
    if (asset.kind !== 'stock') throw new Error('請先在「更多 → 標的與保單」把這檔標的的類型補成股票');
    if (!l.listedShares || !l.listedPrincipal) throw new Error('請填實際入帳股數和價款');
  }
}

/** 同一檔股票（代號相同）且申購截止日相同的其他紀錄。 */
export function duplicateLotteries(l: Lottery, lotteries: Lottery[], assets: InvestAsset[]) {
  const symbol = (id: string) => assets.find((item) => item.id === id)?.symbol.toUpperCase();
  const own = symbol(l.asset);
  return own && l.closeDate ? lotteries.filter((row) => row.id !== l.id && !row.removePending && row.closeDate === l.closeDate && symbol(row.asset) === own) : [];
}

// ── 待產生記帳 ──

/** （2026-12-29 使用者決定：到了預計日自動列入；已確認但未記帳的也列入。同一筆異動只會有一個待處理項目。） */
export function lotteryCashDue(l: Lottery, side: LotterySide, today = todayKey()) {
  if (l.removePending || sideMoneyId(l, side)) return false;
  if (sideDate(l, side)) return lotteryTotal(sideAmounts(l, side)) > 0;
  const due = sideDue(l, side);
  if (!due || due > today || lotteryTotal(sideAmounts(l, side)) <= 0) return false;
  return side === 'charge' ? !!l.appliedDate && (l.outcome === '' || l.outcome === 'won' || l.outcome === 'lost')
    : l.outcome === 'lost' || (l.outcome === 'invalid' && !!l.chargedDate);
}
export function lotteryCashCandidates(lotteries: Lottery[], side: LotterySide, today = todayKey()) {
  const date = (l: Lottery) => sideDate(l, side) || sideDue(l, side);
  return lotteries.filter((l) => lotteryCashDue(l, side, today)).sort((a, b) => date(a).localeCompare(date(b)));
}

// ── 日曆 ──

export interface LotteryDate { lottery: Lottery; date: string; label: string; done: boolean }
/** 股票入帳後由正式買進紀錄顯示，這裡不重複列出。 */
export function lotteryDates(lotteries: Lottery[], today = todayKey()): LotteryDate[] {
  return lotteries.filter((l) => !l.removePending).flatMap((lottery) => {
    const l = lottery, rows: LotteryDate[] = [];
    const add = (date: string, label: string, done: boolean) => { if (date) rows.push({ lottery, date, label, done }); };
    add(l.openDate, '申購開始', l.openDate <= today);
    add(l.closeDate, '申購截止', l.closeDate < today);
    if (l.outcome === 'abandoned') return rows;
    add(l.appliedDate, '已申購', true);
    if (l.chargedDate) add(l.chargedDate, '已扣款', true);
    else if (l.outcome !== 'chargeFailed' && l.outcome !== 'invalid') add(l.chargeDue, '預計扣款', false);
    if (l.outcome === 'chargeFailed') return rows;
    if (l.outcome) add(l.resultDate, `開獎：${l.outcome === 'won' ? '中籤' : l.outcome === 'lost' ? '未中籤' : '不合格'}`, true);
    else add(l.drawDate, '預計開獎', false);
    if (l.refundedDate) add(l.refundedDate, '已退款', true);
    else if (l.outcome !== 'won' && !(l.outcome === 'invalid' && !l.chargedDate)) add(l.refundDue, l.outcome ? '預計退款' : '預計退款（未中籤）', false);
    if (!l.listedDate && (l.outcome === '' || l.outcome === 'won')) add(l.listingDue, l.outcome ? '預計股票入帳' : '預計股票入帳（中籤）', false);
    return rows;
  });
}

// ── 統計 ──

/** 有意申購沒有實際申購日，用申購截止日（沒有則開始日）歸屬期間。 */
const statsDate = (l: Lottery) => l.appliedDate || l.closeDate || l.openDate;

/** （2026-12-29 使用者決定：次數與費用依實際申購日歸屬期間，中籤率只算已開獎的中籤與未中籤。） */
export function lotteryStats(lotteries: Lottery[], period = '') {
  const rows = lotteries.filter((l) => !l.removePending && (!period || statsDate(l).startsWith(period)));
  const count = (test: (l: Lottery) => boolean) => rows.filter(test).length;
  const won = count((l) => l.outcome === 'won'), lost = count((l) => l.outcome === 'lost');
  const waiting = count((l) => !l.outcome && !!l.appliedDate);
  const fees = { applyFee: 0, noticeFee: 0, total: 0, won: 0, spent: 0, waiting: 0 };
  let wonPrincipal = 0;
  for (const l of rows) {
    if (l.outcome === 'won') wonPrincipal += l.listedPrincipal ?? chargeAmounts(l).principal;
    const charge = l.chargedDate ? chargeAmounts(l) : null, refund = l.refundedDate ? refundAmounts(l) : null;
    const applyFee = (charge?.applyFee ?? 0) - (refund?.applyFee ?? 0), noticeFee = (charge?.noticeFee ?? 0) - (refund?.noticeFee ?? 0);
    fees.applyFee += applyFee;
    fees.noticeFee += noticeFee;
    fees.total += applyFee + noticeFee;
    fees[l.outcome === 'won' ? 'won' : l.outcome ? 'spent' : 'waiting'] += applyFee + noticeFee;
  }
  return { planned: count((l) => !l.outcome && !l.appliedDate), joined: won + lost + waiting, won, lost, waiting,
    abandoned: count((l) => l.outcome === 'abandoned'), chargeFailed: count((l) => l.outcome === 'chargeFailed'), invalid: count((l) => l.outcome === 'invalid'),
    rate: won + lost ? won / (won + lost) : null, fees, wonPrincipal, wonCost: wonPrincipal + fees.won };
}

/** 目前還在途中的資金，不受統計期間影響。 */
export function lotteryFunds(lotteries: Lottery[]) {
  const groups = { applied: [] as Lottery[], charged: [] as Lottery[], refund: [] as Lottery[], listing: [] as Lottery[] };
  for (const l of lotteries) {
    if (l.removePending) continue;
    const progress = lotteryProgress(l);
    if (progress === 'applied') groups.applied.push(l);
    else if (progress === 'charged') groups.charged.push(l);
    else if (progress === 'lost' || progress === 'invalidRefund') groups.refund.push(l);
    else if (progress === 'won') groups.listing.push(l);
  }
  const sum = (rows: Lottery[], side: LotterySide) => ({ count: rows.length, amount: rows.reduce((total, l) => total + lotteryTotal(sideAmounts(l, side)), 0) });
  return { applied: sum(groups.applied, 'charge'), charged: sum(groups.charged, 'charge'), refund: sum(groups.refund, 'refund'), listing: sum(groups.listing, 'charge') };
}

// ── 中籤買進 ──

export const lotteryEventId = (id: string) => `lottery-${id}`;
/** （2026-12-29 使用者決定：申購手續費與中籤通知費都計入買進成本。） */
export function lotteryBuy(l: Lottery): InvestEvent {
  const { applyFee, noticeFee } = chargeAmounts(l);
  const principal = l.listedPrincipal ?? 0, fee = applyFee + noticeFee;
  return { ...blankInvestEvent('buy', l.listedDate), id: lotteryEventId(l.id), lotteryId: l.id, asset: l.asset, quantity: l.listedShares,
    price: l.listedShares ? Number((principal / l.listedShares).toFixed(10)) : null, originalAmount: principal, fee, fx: 1,
    cashDate: l.chargedDate, cashAmount: roundMoney(principal + fee, 'TWD'), note: '股票抽籤' };
}

/** 除了更新時間，已存的列是否和要寫入的內容相同（空白與未填視為相同）。 */
const sameRow = (stored: RowValues, next: RowValues) =>
  Object.entries(next).every(([key, value]) => key === 'updatedAt' || (stored[key] || null) === (value || null));

export class LotteryStore {
  constructor(readonly backend: Backend) {}

  async load(): Promise<Lottery[]> {
    return (await this.backend.read('investLotteries')).filter((row) => !row.empty && !row.values.deletedAt && row.values.id && row.values.asset).map(readLottery);
  }

  /** 抽籤列和由它建立的買進同時寫入，不會只完成一半。 */
  async write(rows: Lottery[], options: { create?: boolean; remove?: boolean } = {}) {
    if (!rows.length) return;
    if (!this.backend.writeBatch) throw new Error('資料來源不支援股票抽籤');
    const now = Date.now();
    const events = rows.some((l) => l.outcome === 'won' || options.remove) || !options.create
      ? new Map((await this.backend.read('investEvents')).filter((row) => row.values.id).map((row) => [String(row.values.id), row])) : new Map<string, TableRow>();
    const table: TableWrite = { table: 'investLotteries', append: [], update: [] };
    const buys: TableWrite = { table: 'investEvents', append: [], update: [] };
    for (const l of rows) {
      if (options.create) table.append!.push({ ...lotteryValues(l), createdAt: now, updatedAt: now });
      else table.update!.push({ rowNumber: l.rowNumber, expectId: l.id, values: { ...lotteryValues(l), updatedAt: now, ...(options.remove ? { deletedAt: now } : {}) } });
      const stored = events.get(lotteryEventId(l.id));
      if (l.listedDate && !options.remove) {
        const values = { ...lotteryBuy(l), deletedAt: null, updatedAt: now };
        if (!stored) buys.append!.push({ ...values, createdAt: now });
        else if (stored.values.deletedAt || !sameRow(stored.values, values)) buys.update!.push({ rowNumber: stored.rowNumber, expectId: String(stored.values.id), values });
      } else if (stored && !stored.values.deletedAt) {
        buys.update!.push({ rowNumber: stored.rowNumber, expectId: String(stored.values.id), values: { deletedAt: now, updatedAt: now } });
      }
    }
    await this.backend.writeBatch([table, buys].filter((write) => write.append!.length || write.update!.length), { atomic: true });
  }
}
