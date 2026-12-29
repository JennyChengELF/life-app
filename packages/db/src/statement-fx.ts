import type { Account, StatementItem, TwdStatus, Txn } from './money';

type Card = Pick<Account, 'name' | 'type' | 'currency'>;

/** 外幣帳單的退款方向以台幣帳單正負決定（有些銀行的原幣金額不帶負號）。 */
export function statementOriginal(item: Pick<StatementItem, 'origCurrency' | 'origAmount' | 'amount'>): number | null {
  return item.origCurrency && /^[A-Z]{3}$/.test(item.origCurrency) && !['TWD', 'NTD'].includes(item.origCurrency) &&
    item.origAmount != null && Number.isFinite(item.origAmount) && item.origAmount !== 0 && item.amount !== 0
    ? Math.sign(item.amount) * Math.abs(item.origAmount) : null;
}

/** 只有完整由同一張台幣卡支付的外幣交易，才可用帳單金額更新整筆台幣金額。 */
export function cardOriginal(t: Txn, acc: Card): number | null {
  if (acc.type !== '信用卡' || acc.currency !== 'TWD' || t.account !== acc.name || !t.origCurrency || t.origCurrency === 'TWD' ||
    !t.amount || !Number.isFinite(t.amount) || (t.direction !== '出' && t.direction !== '入') ||
    (t.payments?.length && (t.payments.length !== 1 || t.payments[0].account !== acc.name))) return null;
  return t.direction === '入' ? -t.amount : t.amount;
}

export const sameOriginal = (a: number, b: number) => Math.abs(a - b) < 1e-8;

export interface StatementFxChange {
  txn: Txn;
  amount: number;
  conflict: boolean;
}

export interface StatementFxPlan {
  changes: StatementFxChange[];
  reason?: string;
}

/** （2026-12-28 使用者決定：多筆原幣配對依各筆比例分配帳單台幣整元，總計須完全相符。） */
export function statementFxPlan(item: StatementItem, txns: Txn[], acc: Card): StatementFxPlan {
  if (acc.type !== '信用卡' || acc.currency !== 'TWD' || !txns.some((t) => t.origCurrency)) return { changes: [] };
  const sorted = [...txns].sort((a, b) => a.time - b.time || a.rowNumber - b.rowNumber);
  const originals = sorted.map((t) => cardOriginal(t, acc));
  if (originals.some((n) => n == null || Math.sign(n) !== Math.sign(item.amount))) return { changes: [], reason: '這筆含分開付款或收支方向不同，請手動核對台幣金額' };
  if (sorted.some((t) => t.origCurrency !== sorted[0].origCurrency)) return { changes: [], reason: '不同原幣幣別請分開核對台幣金額' };
  const total = (originals as number[]).reduce((sum, n) => sum + n, 0);
  const original = statementOriginal(item);
  if ((item.origCurrency && !['TWD', 'NTD'].includes(item.origCurrency) && item.origCurrency !== sorted[0].origCurrency) ||
    (original != null && !sameOriginal(total, original))) return { changes: [], reason: '原幣金額或幣別與帳單不同，請先修正記帳或手動補台幣金額' };
  if (sorted.length > 1 && (original == null || sorted.some((t) => t.date !== sorted[0].date))) return { changes: [], reason: '多筆配對須為同一天且原幣加總相符，才能分配實際台幣金額' };
  const twd = Math.abs(item.amount);
  if (!Number.isSafeInteger(twd) || twd <= 0) return { changes: [], reason: '帳單的台幣實際金額須為正整數才能自動帶入' };
  let allocated = 0;
  let cumulative = 0;
  const changes = sorted.map((txn, index) => {
    cumulative += originals[index]!;
    const next = index === sorted.length - 1 ? twd : Math.round(twd * cumulative / total);
    const amount = next - allocated;
    allocated = next;
    return { txn, amount, conflict: txn.twdStatus === 'final' && txn.twdAmount !== amount };
  });
  return changes.some((change) => change.amount <= 0) ? { changes: [], reason: '按原幣比例分配後有 0 元的交易，請手動核對金額' } : { changes };
}

/** 保存每次實際更新的前一個值，取消配對時有依據恢復。 */
export interface StatementFxHistory {
  txnId: string;
  beforeAmount: number | null;
  beforeStatus: TwdStatus | null;
  afterAmount: number;
  currency: string;
  originalAmount: number;
  paymentId: string | null;
}

export interface StatementFxChoice {
  useStatement: boolean;
  beforeAmount: number | null;
  afterAmount: number;
}

export function readStatementFxKept(raw: unknown): Record<string, StatementFxChoice> | null {
  if (raw == null || raw === '') return {};
  try {
    const values: Record<string, StatementFxChoice> = JSON.parse(String(raw));
    if (!values || typeof values !== 'object' || Array.isArray(values) || Object.values(values).some((value) => !value || value.useStatement !== false ||
      !Number.isSafeInteger(value.beforeAmount) || value.beforeAmount! <= 0 || !Number.isSafeInteger(value.afterAmount) || value.afterAmount <= 0)) return null;
    return values;
  } catch { return null; }
}

export function readStatementFxHistory(raw: unknown): StatementFxHistory[] | null {
  if (raw == null || raw === '') return [];
  try {
    const values: StatementFxHistory[] = JSON.parse(String(raw));
    if (!Array.isArray(values) || values.some((v) => !v || typeof v.txnId !== 'string' || !v.txnId ||
      (v.beforeAmount !== null && (!Number.isSafeInteger(v.beforeAmount) || v.beforeAmount <= 0)) ||
      ![null, 'pending', 'estimated', 'final'].includes(v.beforeStatus) || !Number.isSafeInteger(v.afterAmount) || v.afterAmount <= 0 ||
      typeof v.currency !== 'string' || !Number.isFinite(v.originalAmount) || !v.originalAmount || (v.paymentId !== null && typeof v.paymentId !== 'string'))) return null;
    return values;
  } catch { return null; }
}

/** 已手動更改金額、原幣、方向或付款明細的交易，不直接覆蓋。 */
export function canRestoreStatementFx(history: StatementFxHistory, txn: Txn, acc: Card) {
  return txn.twdStatus === 'final' && txn.twdAmount === history.afterAmount && txn.origCurrency === history.currency &&
    cardOriginal(txn, acc) === history.originalAmount && (txn.payments?.[0]?.id ?? null) === history.paymentId &&
    (!history.paymentId || txn.payments?.[0]?.amount === history.afterAmount);
}
