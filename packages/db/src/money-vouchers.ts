import type { Account, MoneySnapshot, Txn, TxnInput } from './money';
import { roundMoney } from './money';
import { addDays, toDateKey } from './time';

export interface VoucherReceipt {
  id: string;
  label: string;
  expiryDate: string | null;
  amount: number;
  accountId: string;
}

export interface VoucherAllocation {
  id: string;
  amount: number;
  remainder?: '保留' | '轉帳' | '作廢';
  destinationId?: string;
  destinationRate?: number;
  extra?: number;
  categoryId?: string;
}

export interface VoucherDetails {
  receipts: VoucherReceipt[];
  allocations: VoucherAllocation[];
}

export interface Voucher extends VoucherReceipt {
  transactionId: string;
  date: string;
  balance: number;
}

export const isVoucherAccount = (account?: Pick<Account, 'type'> | null) => account?.type === '禮券';

export function readVoucherDetails(raw: unknown): VoucherDetails | undefined {
  if (typeof raw !== 'string' || !raw) return undefined;
  try {
    const value = JSON.parse(raw) as VoucherDetails;
    if (Array.isArray(value.receipts) && Array.isArray(value.allocations) && value.receipts.every((r) => !!r && typeof r.id === 'string' && typeof r.accountId === 'string' &&
      typeof r.label === 'string' && Number.isFinite(r.amount) && r.amount > 0 && (r.expiryDate === null || /^\d{4}-\d{2}-\d{2}$/.test(r.expiryDate))) &&
      value.allocations.every((a) => !!a && typeof a.id === 'string' && Number.isFinite(a.amount) && a.amount !== 0 && (a.extra === undefined || Number.isFinite(a.extra)) &&
        (a.remainder === undefined || ['保留', '轉帳', '作廢'].includes(a.remainder)))) return value;
  } catch { /* 格式錯誤由記帳載入時提示。 */ }
  return undefined;
}

/** 2027-01-02 使用者決定：餘額依原始記帳與各券扣款重算，到期隔天作廢。 */
type VoucherTransaction = Pick<Txn, 'id' | 'date' | 'time' | 'createdAt' | 'vouchers' | 'voucherGenerated'>;

function replayVouchers(txns: readonly VoucherTransaction[], accounts: readonly Account[], date: string, except?: string) {
  const vouchers = new Map<string, Voucher>();
  const applied: { txn: VoucherTransaction; allocation: VoucherAllocation; voucher: Voucher; extra: number }[] = [];
  const problems: string[] = [];
  const sorted = txns.filter((t) => t.id !== except && t.date <= date && !t.voucherGenerated && (t.vouchers?.receipts.length || t.vouchers?.allocations.length))
    .sort((a, b) => a.time - b.time || (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id));
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  for (const txn of sorted) {
    for (const receipt of txn.vouchers?.receipts ?? []) {
      if (vouchers.has(receipt.id)) problems.push('票券編號重複');
      vouchers.set(receipt.id, { ...receipt, transactionId: txn.id, date: txn.date, balance: receipt.amount });
    }
    for (const allocation of txn.vouchers?.allocations ?? []) {
      const voucher = vouchers.get(allocation.id);
      if (!voucher) { problems.push('找不到使用紀錄的原票券'); continue; }
      const currency = accountById.get(voucher.accountId)?.currency;
      const round = (amount: number) => currency ? roundMoney(amount, currency) : Math.round(amount * 1e8) / 1e8;
      const extra = allocation.amount > 0 && (allocation.remainder === '轉帳' || allocation.remainder === '作廢')
        ? Math.max(0, round(voucher.balance - allocation.amount)) : 0;
      voucher.balance = round(voucher.balance - allocation.amount - extra);
      if (voucher.balance < 0 || voucher.balance > voucher.amount || (allocation.amount > 0 && voucher.expiryDate && txn.date > voucher.expiryDate)) problems.push('調整後有其他票券使用紀錄的金額或效期不符');
      applied.push({ txn, allocation, voucher, extra });
      const destination = allocation.remainder === '轉帳' && allocation.destinationId ? accountById.get(allocation.destinationId) : undefined;
      if (extra && destination && isVoucherAccount(destination)) {
        const id = `change:${txn.id}:${voucher.id}`;
        const amount = roundMoney(extra * (allocation.destinationRate ?? 1), destination.currency);
        vouchers.set(id, { id, accountId: destination.id, amount, balance: amount, expiryDate: null, label: '票券找零', date: txn.date, transactionId: txn.id });
      }
    }
  }
  return { vouchers: [...vouchers.values()].sort((a, b) => (a.expiryDate ?? '9999').localeCompare(b.expiryDate ?? '9999') || a.date.localeCompare(b.date) || a.id.localeCompare(b.id)), applied, problems };
}

export function vouchersOf(txns: readonly Txn[], accounts: readonly Account[], date: string, except?: string): Voucher[] {
  return replayVouchers(txns, accounts, date, except).vouchers;
}

export function vouchersBefore(snap: MoneySnapshot, time: number, existing?: Txn) {
  const date = toDateKey(time);
  const prior = snap.txns.filter((t) => t.id !== existing?.id && (t.time < time || (t.time === time && (!existing || (t.createdAt ?? 0) <= (existing.createdAt ?? 0)))));
  return vouchersOf(prior, snap.accounts, date);
}

export function checkVoucherHistory(txns: readonly VoucherTransaction[], accounts: readonly Account[]) {
  const { problems } = replayVouchers(txns, accounts, '9999-12-31');
  if (problems.length) throw new Error(problems[0]);
}

export function voucherRequirements(input: TxnInput, accounts: readonly Account[]) {
  const result = new Map<string, number>();
  const add = (name: string | null, amount: number) => {
    const account = accounts.find((a) => a.name === name);
    if (account && isVoucherAccount(account)) result.set(account.id, (result.get(account.id) ?? 0) + amount);
  };
  const sign = input.direction === '入' ? 1 : -1;
  if (input.payments?.length) {
    for (const payment of input.payments) add(payment.account, sign * (payment.amount ?? 0));
  } else if (input.direction) {
    const account = accounts.find((a) => a.name === input.account);
    add(input.account, sign * (input.origCurrency && account?.currency === 'TWD' ? input.twdAmount ?? 0 : input.amount ?? 0));
  }
  if (input.direction === '轉帳') add(input.toAccount, input.toAmount ?? input.amount ?? 0);
  return result;
}

export function relevantVoucherDetails(input: TxnInput, details: VoucherDetails | undefined, snap: MoneySnapshot, existing?: Txn): VoucherDetails {
  const requirements = voucherRequirements(input, snap.accounts);
  const choices = new Map(vouchersBefore(snap, input.time, existing).map((v) => [v.id, v]));
  return {
    receipts: (details?.receipts ?? []).filter((r) => (requirements.get(r.accountId) ?? 0) > 0),
    allocations: (details?.allocations ?? []).filter((a) => {
      const choice = choices.get(a.id);
      const required = choice ? requirements.get(choice.accountId) ?? 0 : 0;
      return required !== 0 && (a.amount === 0 || Math.sign(a.amount) === -Math.sign(required));
    }),
  };
}

export function validateVouchers(input: TxnInput, snap: MoneySnapshot, existing?: Txn) {
  const date = toDateKey(input.time);
  const requirements = voucherRequirements(input, snap.accounts);
  if (!requirements.size && !input.vouchers && !existing?.vouchers) return;
  if (input.origCurrency && input.twdAmount == null && snap.accounts.some((a) => requirements.has(a.id) && a.currency === 'TWD')) throw new Error('使用台幣票券請先填寫實際台幣金額');
  const details = input.vouchers ?? { receipts: [], allocations: [] };
  const available = new Map(vouchersBefore(snap, input.time, existing).map((v) => [v.id, v]));
  const actual = new Map<string, number>();
  const ids = new Set<string>();
  const add = (account: string, amount: number) => actual.set(account, (actual.get(account) ?? 0) + amount);
  for (const receipt of details.receipts) {
    const account = snap.accounts.find((a) => a.id === receipt.accountId);
    if (!receipt.id || ids.has(receipt.id) || available.has(receipt.id) || !Number.isFinite(receipt.amount) || receipt.amount <= 0 ||
      !account || !isVoucherAccount(account) || receipt.amount !== roundMoney(receipt.amount, account.currency) ||
      (receipt.expiryDate && (!/^\d{4}-\d{2}-\d{2}$/.test(receipt.expiryDate) || receipt.expiryDate < date))) throw new Error('票券面額、帳戶或效期有誤');
    ids.add(receipt.id);
    add(receipt.accountId, receipt.amount);
  }
  for (const allocation of details.allocations) {
    const voucher = available.get(allocation.id);
    if (!voucher || ids.has(allocation.id) || !Number.isFinite(allocation.amount) || allocation.amount === 0) throw new Error('請確認選取的票券與扣款金額');
    ids.add(allocation.id);
    const account = snap.accounts.find((a) => a.id === voucher.accountId)!;
    const extra = allocation.extra ?? 0;
    if (allocation.amount !== roundMoney(allocation.amount, account.currency)) throw new Error('票券金額的小數位數有誤');
    if (allocation.amount > 0 && ((voucher.expiryDate && voucher.expiryDate < date) || allocation.amount + extra > voucher.balance + 0.000001)) throw new Error('票券已過期或剩餘金額不足');
    if (allocation.amount < 0 && (extra || voucher.balance - allocation.amount > voucher.amount + 0.000001)) throw new Error('退款不能超過票券原面額');
    if (!Number.isFinite(extra) || extra < 0 || (extra && (allocation.amount <= 0 || !['轉帳', '作廢'].includes(allocation.remainder ?? '') ||
      roundMoney(voucher.balance - allocation.amount - extra, account.currency) !== 0))) throw new Error('請確認票券剩餘金額的處理方式');
    if (extra && allocation.remainder === '轉帳') {
      const destination = snap.accounts.find((a) => a.id === allocation.destinationId);
      if (!destination || destination.id === account.id) throw new Error('請選找零帳戶');
      if (destination.currency !== account.currency && (!Number.isFinite(allocation.destinationRate) || (allocation.destinationRate ?? 0) <= 0 || roundMoney(extra * allocation.destinationRate!, destination.currency) <= 0)) throw new Error('請填找零轉入金額');
    }
    add(voucher.accountId, -allocation.amount);
  }
  for (const id of new Set([...requirements.keys(), ...actual.keys()])) {
    const account = snap.accounts.find((a) => a.id === id)!;
    if (roundMoney((requirements.get(id) ?? 0) - (actual.get(id) ?? 0), account.currency) !== 0) throw new Error(`「${account.name}」的票券金額與記帳金額不符`);
  }
  if (existing?.vouchers) {
    for (const receipt of existing.vouchers.receipts) {
      const next = details.receipts.find((r) => r.id === receipt.id);
      const used = snap.txns.filter((t) => t.id !== existing.id).flatMap((t) => (t.vouchers?.allocations ?? []).filter((a) => a.id === receipt.id).map((a) => ({ t, a })));
      if (used.length && (!next || next.accountId !== receipt.accountId || used.some(({ t, a }) => t.date < date || (a.amount > 0 && next.expiryDate && t.date > next.expiryDate)) ||
        next.amount < used.reduce((n, { a }) => n + a.amount, 0))) throw new Error('這張票券已有後續使用紀錄，請先調整相關記帳');
    }
  }
  if (input.vouchers || existing?.vouchers) {
    const candidate: VoucherTransaction = { id: existing?.id ?? 'new-voucher-transaction', createdAt: existing?.createdAt ?? Date.now(), date, time: input.time, vouchers: input.vouchers };
    checkVoucherHistory([...snap.txns.filter((t) => t.id !== existing?.id), candidate], snap.accounts);
  }
}

export interface VoucherGenerated {
  key: string;
  date: string;
  account: Account;
  amount: number;
  destination?: Account;
  destinationAmount?: number;
  categoryId?: string;
  note: string;
}

/** 由原交易重算應存在的損失及找零，讓編輯、刪除及重試都以同一來源為準。 */
export function voucherGeneratedEntries(snap: MoneySnapshot, today: string): VoucherGenerated[] {
  const byId = new Map(snap.accounts.map((a) => [a.id, a]));
  const { vouchers, applied } = replayVouchers(snap.txns, snap.accounts, today);
  const results: VoucherGenerated[] = [];
  for (const { txn, allocation, voucher, extra } of applied) {
      const account = byId.get(voucher.accountId);
      if (!account || !extra) continue;
      const destination = allocation.remainder === '轉帳' ? byId.get(allocation.destinationId ?? '') : undefined;
      if (allocation.remainder === '轉帳' && !destination) continue;
      results.push({ key: `use:${txn.id}:${voucher.id}`, date: txn.date, account, amount: extra, destination,
        destinationAmount: destination ? roundMoney(extra * (allocation.destinationRate ?? 1), destination.currency) : undefined,
        categoryId: allocation.categoryId, note: `${destination ? '票券找零' : '票券使用損失'}・${voucher.label || voucher.id}` });
  }
  for (const voucher of vouchers) {
    const account = byId.get(voucher.accountId);
    if (account && voucher.expiryDate && voucher.expiryDate < today && voucher.balance > 0) {
      results.push({ key: `expiry:${voucher.id}:${voucher.expiryDate}`, date: addDays(voucher.expiryDate, 1), account, amount: voucher.balance,
        categoryId: snap.settings.voucherLossCategoryId, note: `票券到期損失・${voucher.label || voucher.id}` });
    }
  }
  return results;
}
