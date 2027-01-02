/**
 * 記帳提醒：信用卡繳款（#9）、禮券／儲值卡到期（#10）、信用卡自動扣款餘額（#67）。只用已載入的快照計算，不讀寫試算表。
 * （2026-12-23 使用者決定：繳款期限 3 天前、到期 30 天前開始提醒；過期後最多再顯示 30 天。）
 */
import type { Account, MoneySnapshot, Statement, Txn } from './money';
import { accountBalance, dueDateFor, roundMoney } from './money';
import { isStatementPaid, monthlyCloseDate, periodStart, statementPaid, stmtAmount } from './statement';
import { addDays } from './time';
import { vouchersOf } from './money-vouchers';
import { moneyReminderSettings } from './money-reminder-settings';
import { depositsDue } from './money';

export const CARD_DUE_LEAD_DAYS = 3;
export const VOUCHER_EXPIRY_LEAD_DAYS = 30;
export const OVERDUE_KEEP_DAYS = 30;
/** 實際結帳日可能因假日前後移動；推估的結帳日和已建立帳單相差這幾天內，視為同一期 */
const SAME_PERIOD_DAYS = 15;

export interface CardDueReminder {
  account: Account;
  closeDate: string;
  dueDate: string;
  /** 還要繳多少；還沒建立帳單、或帳單沒填應繳金額 → null */
  amount: number | null;
  hasStatement: boolean;
  overdue: boolean;
}

export interface VoucherExpiryReminder {
  voucherId?: string;
  label?: string;
  account: Account;
  expiryDate: string;
  /** 沒填期初餘額 → null（仍然提醒） */
  balance: number | null;
  expired: boolean;
}

const inWindow = (date: string, today: string, lead: number, keep = OVERDUE_KEEP_DAYS) => date <= addDays(today, lead) && date >= addDays(today, -keep);

/** 結帳日後有沒有記過繳這張卡的轉帳；已指定繳其他期帳單的不算 */
const paidAfterClose = (txns: Txn[], account: string, closeDate: string) => txns.some((t) => t.direction === '轉帳' && t.date > closeDate &&
  ((t.toAccount === account && !t.statement) || t.cardPayments.some((x) => x.account === account && !x.statement)));

/** 這期有沒有刷卡（start 不含）；外幣刷卡還沒補台幣金額的也算 */
const hasSpending = (txns: Txn[], account: Account, start: string, closeDate: string) => txns.some((t) => {
  const date = t.postedDate ?? t.date;
  if (date <= start || date > closeDate) return false;
  return stmtAmount(t, account) > 0 || (t.direction === '出' && t.account === account.name && !t.payments?.length && !!t.origCurrency && t.twdAmount == null && !!t.amount);
});

type CardSnapshot = Pick<MoneySnapshot, 'accounts' | 'statements' | 'statementItems' | 'txns'> & Partial<Pick<MoneySnapshot, 'settings'>>;

interface OpenPeriod {
  closeDate: string;
  dueDate: string | null;
  bill: Statement | null;
  /** 還要繳多少；還沒建立帳單、或帳單沒填應繳金額 → null */
  amount: number | null;
}

/** 往前 back 個月的推估結帳日 */
const estimatedClose = (account: Account, today: string, back: number) => {
  const [year, month] = today.split('-').map(Number);
  const n = year * 12 + month - 1 - back;
  return monthlyCloseDate(account, `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`);
};
const samePeriod = (a: string, b: string) => a >= addDays(b, -SAME_PERIOD_DAYS) && a <= addDays(b, SAME_PERIOD_DAYS);

/** 這張卡還沒繳清的各期；還沒建立帳單的只往前推估 3 個月 */
function openPeriods({ statements, statementItems, txns }: Omit<CardSnapshot, 'accounts'>, account: Account, today: string): OpenPeriod[] {
  const out: OpenPeriod[] = [];
  const bills = statements.filter((s) => s.account === account.name);
  for (const bill of bills) {
    if (isStatementPaid(bill, txns)) continue;
    if (bill.amountDue == null) {
      // 沒填應繳金額的帳單，比照還沒建立帳單判斷
      const used = statementItems.some((i) => i.account === account.name && i.closeDate === bill.closeDate) ||
        hasSpending(txns, account, periodStart(statements, account.name, bill.closeDate), bill.closeDate);
      if (!used || paidAfterClose(txns, account.name, bill.closeDate)) continue;
    }
    out.push({
      closeDate: bill.closeDate, dueDate: bill.dueDate ?? dueDateFor(account, bill.closeDate), bill,
      amount: bill.amountDue == null ? null : roundMoney(bill.amountDue - statementPaid(bill, txns), account.currency),
    });
  }
  // （2026-12-23 使用者決定：還沒建立帳單也提醒；那期沒有刷卡，或結帳後已記繳款就不提醒。）
  if (!account.closingDay) return out;
  // 繳款期限最晚在結帳日後一個月，加上過期後保留 30 天，往前看 3 個月就夠
  const earliest = txns.reduce((first, txn) => (stmtAmount(txn, account) > 0 || (txn.account === account.name && txn.origCurrency)) && txn.date < first ? txn.date : first, today);
  const monthsBack = Math.max(3, (Number(today.slice(0, 4)) - Number(earliest.slice(0, 4))) * 12 + Number(today.slice(5, 7)) - Number(earliest.slice(5, 7)) + 1);
  for (let back = 0; back <= monthsBack; back++) {
    const closeDate = estimatedClose(account, today, back);
    if (closeDate >= today || bills.some((s) => samePeriod(s.closeDate, closeDate))) continue;
    // 上一期有實際帳單就從它的結帳日算起，沒有就用推估的上期結帳日
    const estimated = estimatedClose(account, today, back + 1);
    const previous = bills.map((s) => s.closeDate).filter((d) => d < closeDate && d >= addDays(estimated, -SAME_PERIOD_DAYS)).sort().at(-1);
    if (!hasSpending(txns, account, previous ?? estimated, closeDate) || paidAfterClose(txns, account.name, closeDate)) continue;
    out.push({ closeDate, dueDate: dueDateFor(account, closeDate), bill: null, amount: null });
  }
  return out;
}

/** 快到繳款期限（或已過期限）還沒繳清的信用卡，期限早的在前 */
export function cardDueReminders(snap: CardSnapshot, today: string): CardDueReminder[] {
  const settings = moneyReminderSettings(snap.settings);
  return cardTracking(snap, today).flatMap((item) => item.dueDate && cardReminderActive(item.dueDate, today, settings) ? [{ ...item, dueDate: item.dueDate }] : []);
}

export function cardReminderActive(date: string | null, today: string, settings: ReturnType<typeof moneyReminderSettings>) {
  return settings.cardEnabled && !!date && inWindow(date, today, settings.cardDays, settings.cardOverdueDays);
}

export function cardTracking(snap: CardSnapshot, today: string): (Omit<CardDueReminder, 'dueDate'> & { dueDate: string | null })[] {
  return snap.accounts.filter((account) => account.type === '信用卡' && !account.archived)
    .flatMap((account) => openPeriods(snap, account, today).map(({ closeDate, dueDate, bill, amount }) =>
      ({ account, closeDate, dueDate, amount, hasStatement: !!bill, overdue: !!dueDate && dueDate < today })))
    .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));
}

// ───────────── 信用卡自動扣款餘額檢查（#67） ─────────────

export interface AutoPayPeriod {
  closeDate: string;
  dueDate: string | null;
  /** 不知道應繳金額 → null，沒有算進待扣合計 */
  amount: number | null;
}

export interface AutoPayCard {
  card: Account;
  /** 已出帳、還沒繳清的各期，舊的在前 */
  periods: AutoPayPeriod[];
  /** 已出帳未繳合計（只含知道金額的） */
  billed: number;
  /** 最近一次結帳後的消費；沒有結帳日也沒有帳單 → null */
  unbilled: number | null;
  /** 未出帳消費中，還沒補台幣金額、沒有算進去的外幣筆數 */
  unbilledPending: number;
}

export interface AutoPayCheck {
  account: Account;
  /** 沒填期初餘額 → null */
  balance: number | null;
  cards: AutoPayCard[];
  /** 待扣合計 */
  total: number;
  /** 預計扣款後餘額 */
  after: number | null;
  /** 還要補多少；夠扣、沒有待扣或不知道餘額 → 0 */
  shortage: number;
  /** 有幾期不知道應繳金額 */
  unknown: number;
  /** 待扣款項中最早的繳款日 */
  nextDue: string | null;
}

/** 最近一次結帳日之後的消費；繳款轉帳、之後才發生的分期、已在帳單上的都不算 */
function unbilledSpending({ statements, statementItems, txns }: CardSnapshot, card: Account, today: string) {
  const bills = statements.filter((s) => s.account === card.name);
  const closes = bills.map((s) => s.closeDate).filter((d) => d <= today);
  if (card.closingDay) {
    const estimated = [0, 1].map((back) => estimatedClose(card, today, back)).find((d) => d < today);
    if (estimated && !bills.some((s) => samePeriod(s.closeDate, estimated))) closes.push(estimated);
  }
  const last = closes.sort().at(-1);
  if (!last) return { unbilled: null, unbilledPending: 0 };
  const billed = new Set(statementItems.filter((i) => i.account === card.name && i.closeDate <= last).flatMap((i) => i.matched));
  const recent = txns.filter((t) => t.direction !== '轉帳' && (t.postedDate ?? t.date) > last && t.date <= today && !billed.has(t.id));
  return {
    unbilled: roundMoney(recent.reduce((n, t) => n + stmtAmount(t, card), 0), card.currency),
    unbilledPending: recent.filter((t) => t.account === card.name && !!t.origCurrency && t.twdAmount == null && !!t.amount).length,
  };
}

/**
 * 銀行帳戶的餘額夠不夠扣信用卡；沒有卡片指定這個帳戶 → null。
 * （2026-12-24 使用者決定：只計入已出帳尚未繳清的金額，未出帳消費另列。）
 */
export function autoPayCheck(snap: CardSnapshot, account: Account, today: string): AutoPayCheck | null {
  if (account.type !== '銀行') return null;
  const cards = snap.accounts
    .filter((card) => card.type === '信用卡' && !card.archived && card.autoPayAccount === account.name && card.currency === account.currency)
    .map((card): AutoPayCard => {
      const periods = openPeriods(snap, card, today).filter((p) => p.closeDate <= today)
        .map(({ closeDate, dueDate, amount }) => ({ closeDate, dueDate, amount })).sort((a, b) => a.closeDate.localeCompare(b.closeDate));
      return { card, periods, billed: roundMoney(periods.reduce((n, p) => n + (p.amount ?? 0), 0), card.currency), ...unbilledSpending(snap, card, today) };
    });
  if (!cards.length) return null;
  const periods = cards.flatMap((c) => c.periods);
  const total = roundMoney(cards.reduce((n, c) => n + c.billed, 0), account.currency);
  const balance = accountBalance(account, snap.txns);
  const after = balance == null ? null : roundMoney(balance - total, account.currency);
  return {
    account, balance, cards, total, after,
    shortage: total > 0 && after != null && after < 0 ? -after : 0,
    unknown: periods.filter((p) => p.amount == null).length,
    nextDue: periods.flatMap((p) => (p.amount != null && p.dueDate ? [p.dueDate] : [])).sort()[0] ?? null,
  };
}

/** 餘額不夠扣信用卡的銀行帳戶，繳款日早的在前 */
export function autoPayShortages(snap: CardSnapshot, today: string): AutoPayCheck[] {
  if (!moneyReminderSettings(snap.settings).cardEnabled) return [];
  return autoPayTracking(snap, today);
}

export function autoPayTracking(snap: CardSnapshot, today: string): AutoPayCheck[] {
  return snap.accounts.filter((account) => !account.archived)
    .flatMap((account) => autoPayCheck(snap, account, today) ?? [])
    .filter((check) => check.shortage > 0)
    .sort((a, b) => (a.nextDue ?? '9999').localeCompare(b.nextDue ?? '9999'));
}

/** 快到期（或剛過期）還有餘額的禮券、儲值卡，到期早的在前 */
type VoucherSnapshot = Pick<MoneySnapshot, 'accounts' | 'txns'> & Partial<Pick<MoneySnapshot, 'settings'>>;

export function voucherTracking({ accounts, txns }: VoucherSnapshot, today: string): (Omit<VoucherExpiryReminder, 'expiryDate'> & { expiryDate: string | null })[] {
  const vouchers = vouchersOf(txns, accounts, today);
  const tracked = new Set(vouchers.map((v) => v.accountId));
  const individual = vouchers.flatMap((v) => {
    const account = accounts.find((a) => a.id === v.accountId);
    if (!account || account.archived || (v.expiryDate && v.expiryDate < today) || v.balance <= 0) return [];
    return [{ account, voucherId: v.id, label: v.label, expiryDate: v.expiryDate, balance: v.balance, expired: false }];
  });
  return [...individual, ...accounts.flatMap((account) => {
    if (tracked.has(account.id)) return [];
    const expiryDate = account.expiryDate;
    if (account.archived || (account.type !== '禮券' && account.type !== '儲值卡') || !expiryDate) return [];
    const balance = accountBalance(account, txns);
    return balance != null && balance <= 0 ? [] : [{ account, expiryDate, balance, expired: expiryDate < today }];
  })].sort((a, b) => (a.expiryDate ?? '9999').localeCompare(b.expiryDate ?? '9999'));
}

export function voucherExpiryReminders(snap: VoucherSnapshot, today: string): VoucherExpiryReminder[] {
  const settings = moneyReminderSettings(snap.settings);
  return voucherTracking(snap, today).flatMap((item) => item.expiryDate && voucherReminderActive(item.expiryDate, today, settings) ? [{ ...item, expiryDate: item.expiryDate }] : []);
}

export function voucherReminderActive(date: string | null, today: string, settings: ReturnType<typeof moneyReminderSettings>) {
  return settings.voucherEnabled && !!date && inWindow(date, today, settings.voucherDays);
}

export function depositReminders(snap: Pick<MoneySnapshot, 'deposits'> & Partial<Pick<MoneySnapshot, 'settings'>>, today: string) {
  const settings = moneyReminderSettings(snap.settings);
  return settings.depositEnabled ? depositsDue(snap.deposits, today, settings.depositDays).sort((a, b) => a.maturityDate.localeCompare(b.maturityDate)) : [];
}
