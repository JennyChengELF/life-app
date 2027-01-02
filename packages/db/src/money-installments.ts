import type { MoneySnapshot, Txn } from './money';
import { addMonthsToDate, currencyDigits, roundMoney, txnCurrency, txnTitle } from './money';

export interface InstallmentAmount { currency: string; amount: number }
export interface InstallmentPeriod { txn: Txn; index: number; count: number; payment: InstallmentAmount }
export interface InstallmentGroup {
  id: string;
  name: string;
  accounts: string[];
  periods: InstallmentPeriod[];
  count: number;
  occurred: number;
  remainingCount: number;
  missingCount: number;
  original: InstallmentAmount[];
  remaining: InstallmentAmount[];
  endDate: string;
  startDate: string;
  completed: boolean;
  legacy: boolean;
}

type InstallmentSnapshot = Pick<MoneySnapshot, 'txns' | 'accounts'>;
type GroupDraft = { id: string; count: number; periods: InstallmentPeriod[]; legacy: boolean };
const LEGACY_NOTE = /^(\d+)\/(\d+)\s*期(?:\s*[:：]\s*(.*))?$/s;
function legacyNote(txn: Txn) {
  const match = LEGACY_NOTE.exec(txn.note?.trim() ?? '');
  if (!match) return null;
  const index = Number(match[1]), count = Number(match[2]);
  return count >= 2 && count <= 60 && index >= 1 && index <= count ? { index, count, note: match[3] ?? '' } : null;
}

export function installmentAmounts(periods: readonly InstallmentPeriod[]): InstallmentAmount[] {
  const totals = new Map<string, number>();
  for (const { payment } of periods) totals.set(payment.currency, (totals.get(payment.currency) ?? 0) + payment.amount);
  return [...totals].sort(([a], [b]) => a === 'TWD' ? -1 : b === 'TWD' ? 1 : a.localeCompare(b)).map(([currency, amount]) => ({ currency, amount: roundMoney(amount, currency) }));
}

function makePeriod(txn: Txn, index: number, count: number, snap: InstallmentSnapshot): InstallmentPeriod {
  const currency = txnCurrency(txn, snap.accounts);
  const account = snap.accounts.find((a) => a.name === txn.account);
  const converted = account?.currency === 'TWD' && txn.origCurrency && txn.twdAmount != null;
  const payment = { currency: converted ? 'TWD' : currency, amount: (txn.direction === '入' ? -1 : 1) * (converted ? txn.twdAmount! : txn.amount ?? 0) };
  return { txn, index, count, payment };
}

function matchesDates(periods: readonly InstallmentPeriod[], next: InstallmentPeriod): boolean {
  const first = periods[0];
  const month = addMonthsToDate(`${first.txn.date.slice(0, 7)}-01`, 1 - first.index).slice(0, 7);
  // 月底分期可能在二月縮短；逐一確認可能的起始日，避免錯把月底各期分開。
  for (let day = 1; day <= 31; day++) {
    const anchor = `${month}-${String(day).padStart(2, '0')}`;
    if (addMonthsToDate(anchor, 0) !== anchor) continue;
    if ([...periods, next].every((period) => addMonthsToDate(anchor, period.index - 1) === period.txn.date)) return true;
  }
  return false;
}

function matchesAmount(group: GroupDraft, next: InstallmentPeriod) {
  const other = group.periods.find((p) => p.index > 1) ?? group.periods[0];
  if (other.payment.currency !== next.payment.currency) return false;
  const a = other.txn.lines, b = next.txn.lines;
  if (a.length !== b.length) return false;
  const unit = 10 ** currencyDigits(next.payment.currency);
  return a.every((line, index) => {
    const difference = Math.round((line.amount - b[index].amount) * unit);
    return line.kind === b[index].kind && line.category === b[index].category && (other.index === 1 ? Math.abs(difference) < group.count : difference === 0);
  });
}

/** 舊分期只有備註；以付款帳戶、店家、備註與原訂日期辨認，可唯一匹配才合併，絕不寫回猜測的群組。 */
export function installmentGroups(snap: InstallmentSnapshot, today: string): InstallmentGroup[] {
  const groups: GroupDraft[] = [];
  const byId = new Map<string, GroupDraft>();
  const legacy = new Map<string, InstallmentPeriod[]>();
  for (const txn of snap.txns) {
    if (txn.installment) {
      const { groupId, index, count } = txn.installment;
      let group = byId.get(groupId);
      if (group?.periods.some((p) => p.index === index)) group = undefined;
      if (!group) {
        group = { id: byId.has(groupId) ? `${groupId}:${txn.id}` : groupId, count, periods: [], legacy: false };
        groups.push(group);
        if (!byId.has(groupId)) byId.set(groupId, group);
      }
      group.periods.push(makePeriod(txn, index, count, snap));
      continue;
    }
    const marker = legacyNote(txn);
    if (!marker) continue;
    const key = JSON.stringify([txn.account, txnCurrency(txn, snap.accounts), txn.store, txn.branch, marker.count, marker.note]);
    const periods = legacy.get(key) ?? [];
    periods.push(makePeriod(txn, marker.index, marker.count, snap));
    legacy.set(key, periods);
  }
  for (const periods of legacy.values()) {
    const candidates: GroupDraft[] = [];
    for (const period of periods.sort((a, b) => a.index - b.index || a.txn.time - b.txn.time || a.txn.rowNumber - b.txn.rowNumber)) {
      let matches = candidates.filter((group) => !group.periods.some((p) => p.index === period.index) && matchesDates(group.periods, period));
      if (matches.length > 1) matches = matches.filter((group) => matchesAmount(group, period));
      if (matches.length > 1) {
        // 舊版逐期連續存入的交易列可作為額外佐證；仍有多個可能時保持分開。
        const adjacent = matches.filter((group) => group.periods.some((other) => other.txn.createdAt != null && period.txn.createdAt != null &&
          Math.abs(other.txn.createdAt - period.txn.createdAt) <= 600_000 && period.txn.rowNumber - other.txn.rowNumber === period.index - other.index));
        if (adjacent.length === 1) matches = adjacent;
      }
      const matched = matches.length === 1 ? matches[0] : undefined;
      if (matched) matched.periods.push(period);
      else {
        const group = { id: `legacy:${period.txn.id}`, count: period.count, periods: [period], legacy: true };
        candidates.push(group);
        groups.push(group);
      }
    }
  }
  return groups.map((group): InstallmentGroup => {
    const periods = [...group.periods].sort((a, b) => a.index - b.index || a.txn.date.localeCompare(b.txn.date));
    const first = periods[0].txn;
    const remaining = periods.filter((p) => p.txn.date > today);
    const recorded = periods.find((p) => p.txn.installment?.originalAmount != null && p.txn.installment.currency)?.txn.installment;
    const note = legacyNote(first)?.note ?? first.note;
    const title = txnTitle(first);
    const name = [first.store, note || title].filter(Boolean).join('・') || '分期付款';
    const dates = periods.map((period) => period.txn.date).sort();
    return { id: group.id, name, accounts: [...new Set(periods.map((p) => p.txn.account ?? '未選帳戶'))], periods, count: group.count,
      occurred: periods.length - remaining.length, remainingCount: remaining.length, missingCount: Math.max(0, group.count - periods.length),
      original: recorded ? [{ currency: recorded.currency!, amount: recorded.originalAmount! }] : installmentAmounts(periods), remaining: installmentAmounts(remaining),
      startDate: dates[0], endDate: dates[dates.length - 1], completed: remaining.length === 0, legacy: group.legacy };
  }).sort((a, b) => Number(a.completed) - Number(b.completed) || b.startDate.localeCompare(a.startDate) || a.id.localeCompare(b.id));
}

export function installmentOverview(groups: readonly InstallmentGroup[], today: string) {
  const periods = groups.flatMap((group) => group.periods);
  const month = today.slice(0, 7);
  const future = new Map<string, InstallmentPeriod[]>();
  for (const period of periods) {
    const key = period.txn.date.slice(0, 7);
    if (key <= month) continue;
    const list = future.get(key) ?? [];
    list.push(period);
    future.set(key, list);
  }
  return { count: groups.filter((group) => !group.completed).length,
    remaining: installmentAmounts(periods.filter((p) => p.txn.date > today)), currentMonth: installmentAmounts(periods.filter((p) => p.txn.date.startsWith(month))),
    futureMonths: [...future].sort(([a], [b]) => a.localeCompare(b)).map(([month, items]) => ({ month, amounts: installmentAmounts(items) })) };
}

export function filterInstallments(groups: readonly InstallmentGroup[], filters: { status: 'active' | 'completed' | 'all'; year: string; account: string; query: string }) {
  const words = filters.query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return groups.filter((group) => (filters.status === 'all' || group.completed === (filters.status === 'completed')) &&
    (!filters.year || group.periods.some((p) => p.txn.date.startsWith(filters.year))) && (!filters.account || group.accounts.includes(filters.account)) &&
    words.every((word) => [group.name, ...group.accounts, ...group.periods.flatMap(({ txn }) => [txn.store, txn.branch, txn.note, ...txn.lines.flatMap((line) => [line.category, line.note, line.budget])])].some((value) => value?.toLocaleLowerCase().includes(word))));
}
