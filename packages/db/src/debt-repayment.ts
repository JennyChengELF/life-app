import { currencyDigits, roundMoney, twdRate, txnCurrency, txnDebtLines, txnTitle, validAgreedRate } from './money';
import type { EntryForm, LineInput, MoneySnapshot, Txn, TxnInput } from './money';

export type DebtSide = '他欠我' | '我欠他';
export type RepaymentSide = '他還我' | '我還他';
export type DebtRates = Record<string, Record<string, number>>;
export interface DebtSelection {
  line: string;
  rate: number | null;
  updateRate?: boolean;
}

export interface DebtAllocation extends DebtSelection {
  transaction: string;
  originalCurrency: string;
  originalAmount: number;
  offset: number;
  cash: number;
  waived: number;
}

export interface DebtRepayment {
  currency: string;
  side: RepaymentSide;
  allocations: DebtAllocation[];
  difference: 'debt' | 'gift' | null;
  differenceCategory: string | null;
}

export interface DebtRepaymentDraft {
  selected: DebtSelection[];
  currency?: string;
  difference?: 'debt' | 'gift' | null;
  differenceCategory?: string | null;
  totalOnly?: boolean;
}

type Ledger = Pick<MoneySnapshot, 'txns' | 'accounts'>;
const originalRound = (amount: number) => Number(amount.toFixed(8));
const isCurrency = (value: unknown): value is string => typeof value === 'string' && /^[A-Z]{3}$/.test(value);
const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

export function parseDebtDetails(raw: unknown): { repayment?: DebtRepayment; rates?: DebtRates } | null {
  if (typeof raw !== 'string' || !raw.trimStart().startsWith('{')) return null;
  try {
    const { repayment, rates } = JSON.parse(raw);
    if (!repayment && !rates) return null;
    if (repayment && (!isCurrency(repayment.currency) || !['他還我', '我還他'].includes(repayment.side) ||
      ![null, 'debt', 'gift'].includes(repayment.difference) ||
      !(repayment.differenceCategory === null || typeof repayment.differenceCategory === 'string') ||
      !Array.isArray(repayment.allocations) || !repayment.allocations.length ||
      !repayment.allocations.every((a: DebtAllocation) => a && typeof a.line === 'string' && a.line &&
        typeof a.transaction === 'string' && a.transaction && isCurrency(a.originalCurrency) &&
        isAmount(a.originalAmount) && isAmount(a.offset) && isAmount(a.cash) && isAmount(a.waived) &&
        (a.rate === null || validAgreedRate(a.rate))))) return null;
    if (repayment && new Set(repayment.allocations.map((a: DebtAllocation) => a.line)).size !== repayment.allocations.length) return null;
    if (rates && (typeof rates !== 'object' || Array.isArray(rates) || !Object.values(rates).every((entry) =>
      entry && typeof entry === 'object' && !Array.isArray(entry) &&
      Object.entries(entry).every(([currency, rate]) => isCurrency(currency) && validAgreedRate(rate))))) return null;
    return { repayment, rates };
  } catch { return null; }
}

export function debtAllocatedAmounts(txns: Txn[], except?: string) {
  const allocated = new Map<string, number>();
  for (const txn of txns) {
    if (txn.id === except) continue;
    for (const item of txn.debtRepayment?.allocations ?? []) {
      allocated.set(item.line, originalRound((allocated.get(item.line) ?? 0) + item.originalAmount));
    }
  }
  return allocated;
}

export function openRepaymentDebts({ txns, accounts }: Ledger, person: string, except?: string) {
  const allocated = debtAllocatedAmounts(txns, except);
  const legacyClosed = new Set(txns.filter((txn) => txn.id !== except).flatMap((txn) => (txn.settles ?? []).map((link) => link.transaction)));
  return txns.filter((txn) => txn.id !== except).flatMap((txn) => txnDebtLines(txn).flatMap((line) => {
    if (line.person !== person || (legacyClosed.has(txn.id) && txn.paidBy === person && line.kind === '我欠他')) return [];
    const remaining = originalRound(line.amount - (allocated.get(line.id) ?? 0));
    if (remaining <= 0) return [];
    return [{ txn, line, remaining, currency: txnCurrency(txn, accounts) }];
  })).sort((a, b) => a.txn.date.localeCompare(b.txn.date) ||
    // （2026-12-16 使用者決定：同日依記帳時間，時間相同或皆空白時依建立順序。）
    (a.txn.dateOnly ? Infinity : a.txn.time) - (b.txn.dateOnly ? Infinity : b.txn.time) ||
    (a.txn.createdAt ?? a.txn.rowNumber) - (b.txn.createdAt ?? b.txn.rowNumber) ||
    a.txn.rowNumber - b.txn.rowNumber || a.line.rowNumber - b.line.rowNumber);
}

export type OpenDebt = ReturnType<typeof openRepaymentDebts>[number];

export function agreedDebtRate(debt: Pick<OpenDebt, 'txn' | 'line' | 'currency'>, currency: string): number | null {
  if (debt.currency === currency) return 1;
  const saved = debt.txn.debtRates?.[debt.line.id]?.[currency];
  if (validAgreedRate(saved)) return saved;
  if (currency !== 'TWD') return null;
  if (debt.txn.paidBy === debt.line.person && debt.line.kind === '我欠他' && validAgreedRate(debt.txn.agreedRate)) return debt.txn.agreedRate;
  // （2026-12-30 使用者決定：無約定匯率時沿用原交易匯率，還款時可手動調整。）
  const transactionRate = twdRate(debt.txn);
  if (validAgreedRate(transactionRate)) return transactionRate;
  return validAgreedRate(debt.txn.manualFxRate) ? debt.txn.manualFxRate : null;
}

export function repaymentQuote(debts: OpenDebt[], selected: DebtSelection[], currency: string) {
  const scale = 10 ** currencyDigits(currency);
  const chosen = new Map(selected.map((item) => [item.line, item]));
  if (chosen.size !== selected.length) throw new Error('同一筆欠款只能勾選一次');
  const rows = debts.flatMap((debt) => {
    const selection = chosen.get(debt.line.id);
    if (!selection) return [];
    const rate = debt.currency === currency ? 1 : selection.rate ?? agreedDebtRate(debt, currency);
    if (!validAgreedRate(rate)) throw new Error('請補齊所選欠款的約定匯率');
    const units = Math.round(roundMoney(debt.remaining * rate, currency) * scale);
    if (units <= 0 || !Number.isSafeInteger(units)) throw new Error('有欠款換算後小於可記帳金額，請確認匯率或換用其他幣別');
    const previousRate = agreedDebtRate(debt, currency);
    return [{ ...debt, rate, units, updateRate: debt.currency !== currency &&
      (previousRate == null || (previousRate !== rate && selection.updateRate === true)) }];
  });
  if (rows.length !== selected.length) throw new Error('所選欠款已變更，請重新勾選');
  const owed = rows.filter((row) => row.line.kind === '我欠他').reduce((sum, row) => sum + row.units, 0);
  const owedToMe = rows.filter((row) => row.line.kind === '他欠我').reduce((sum, row) => sum + row.units, 0);
  if (!Number.isSafeInteger(owed) || !Number.isSafeInteger(owedToMe)) throw new Error('換算金額過大，請確認匯率');
  const side: RepaymentSide = owed > owedToMe ? '我還他' : '他還我';
  return { rows, scale, side, expected: Math.abs(owed - owedToMe) / scale, offset: Math.min(owed, owedToMe) / scale };
}

export function repaymentInput(form: EntryForm, ledger: Ledger & Pick<MoneySnapshot, 'settings' | 'categories'>, existing?: string): TxnInput | null {
  const draft = form.debtDraft;
  if (form.mode !== '還款' || !draft?.selected.length) return null;
  if (!form.person) throw new Error('請選人物');
  const account = ledger.accounts.find((item) => item.name === form.account);
  const currency = account?.currency ?? draft.currency ?? 'TWD';
  const previous = ledger.txns.find((txn) => txn.id === existing);
  const saved = previous?.debtRepayment;
  if (previous && saved && saved.currency === currency && previous.account === form.account &&
    (previous.amount ?? 0) === form.amount && previous.lines.some((line) => line.person === form.person) &&
    draft.difference === saved.difference && (saved.difference !== 'gift' ||
      draft.differenceCategory === previous.lines.find((line) => line.kind === '收入' || line.kind === '支出')?.category) &&
    draft.selected.length === saved.allocations.length && draft.selected.every((item) =>
      !item.updateRate && saved.allocations.some((allocation) => allocation.line === item.line && allocation.rate === item.rate))) {
    return { ...previous, time: form.time, dateOnly: form.dateOnly, store: form.store, branch: form.branch,
      statementText: form.statementText, note: form.note, tagIds: form.tagIds,
      debtRepayment: { ...saved, allocations: saved.allocations.map((item) => ({ ...item, updateRate: false })) } };
  }
  const quote = repaymentQuote(openRepaymentDebts(ledger, form.person, existing), draft.selected, currency);
  const { rows, scale, side, expected, offset } = quote;
  const amount = form.amount ?? expected;
  if (!isAmount(amount) || amount !== roundMoney(amount, currency)) throw new Error('請輸入符合帳戶幣別的實際收付金額');
  if (expected === 0 && amount !== 0) throw new Error('雙方欠款已互抵為零，請以零元確認抵銷');
  if (amount > 0 && !account) throw new Error('請選實際收付帳戶');
  const mainDebt = side === '我還他' ? '我欠他' : '他欠我';
  const difference = roundMoney(amount - expected, currency);
  if (difference !== 0 && !draft.difference) throw new Error('請選擇差額要保留為借貸或算成人情帳');
  const gift = difference !== 0 && draft.difference === 'gift';
  const kind = (difference > 0) === (side === '我還他') ? '支出' : '收入';
  const giftId = kind === '收入' ? ledger.settings.giftIncomeCategoryId : ledger.settings.giftExpenseCategoryId;
  const giftCategory = draft.differenceCategory ?? ledger.categories.find((item) => item.id === giftId && item.kind === kind && !item.archived)?.path;
  if (gift && !ledger.categories.some((item) => item.path === giftCategory && item.kind === kind && !item.archived)) {
    throw new Error('請選擇人情帳分類');
  }
  const offsetUnits = Math.round(offset * scale);
  const offsets = { '我欠他': offsetUnits, '他欠我': offsetUnits };
  const applied = Math.min(expected, amount);
  let cashLeft = Math.round(applied * scale);
  let giftLeft = gift && difference < 0 ? Math.round(-difference * scale) : 0;
  const allocations = rows.map((row): DebtAllocation => {
    const debtSide = row.line.kind as DebtSide;
    const offsetPart = Math.min(row.units, offsets[debtSide]);
    offsets[debtSide] -= offsetPart;
    const cash = debtSide === mainDebt ? Math.min(row.units - offsetPart, cashLeft) : 0;
    cashLeft -= cash;
    const waived = debtSide === mainDebt ? Math.min(row.units - offsetPart - cash, giftLeft) : 0;
    giftLeft -= waived;
    const total = offsetPart + cash + waived;
    return { transaction: row.txn.id, line: row.line.id, rate: row.rate, updateRate: row.updateRate,
      originalCurrency: row.currency, originalAmount: total === row.units ? row.remaining : originalRound(row.remaining * total / row.units),
      offset: offsetPart / scale, cash: cash / scale, waived: waived / scale };
  });
  const lines: LineInput[] = [];
  const settledCash = gift ? expected : applied;
  if (settledCash > 0) lines.push({ kind: side, person: form.person, amount: settledCash });
  if (gift) lines.push({ kind, category: giftCategory, amount: Math.abs(difference), note: '人情帳差額' });
  else if (difference > 0) lines.push({ kind: side === '我還他' ? '他欠我' : '我欠他', person: form.person, amount: difference, note: '還款差額' });
  if (!lines.length && offset > 0) lines.push(
    { kind: '我還他', person: form.person, amount: offset }, { kind: '他還我', person: form.person, amount: offset },
  );
  if (!lines.length) throw new Error('請輸入實際收付金額，或確認抵銷／人情帳差額');
  // 重新計算還款時，各種還款、差額明細依原本用途保留編號；用途消失才移除該明細。
  for (const line of lines) {
    const old = previous?.lines.find((item) => item.kind === line.kind && item.person === (line.person ?? null) && item.note === (line.note ?? null));
    if (old) line.id = old.id;
  }
  return {
    time: form.time, dateOnly: form.dateOnly, direction: amount === 0 ? null : side === '我還他' ? '出' : '入',
    account: amount === 0 ? null : account!.name, amount: amount === 0 ? null : amount, currency,
    paidBy: null, toAccount: null, toAmount: null, store: form.store, branch: form.branch,
    statementText: form.statementText, note: form.note, tagIds: form.tagIds, lines,
    debtRepayment: { currency, side, allocations, difference: difference === 0 ? null : draft.difference ?? null,
      differenceCategory: gift ? giftCategory ?? null : null },
  };
}

export const debtDisplay = (debt: OpenDebt) => debt.line.note || txnTitle(debt.txn);
