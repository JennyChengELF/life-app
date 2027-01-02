import type { MoneySnapshot, MonthStats } from './money';
import { isRecordOnlyTxn, monthStats, roundMoney, txnCurrency, txnReportCurrency } from './money';

export const TWD_TOTAL = 'twd-total';
type StatsSnapshot = Pick<MoneySnapshot, 'txns' | 'accounts' | 'categories'>;

export function statisticsCurrencies(snap: StatsSnapshot): string[] {
  const currencies = new Set(snap.txns.filter((txn) => txn.lines.some((line) => line.kind === '支出' || line.kind === '收入')).map((txn) => txnCurrency(txn, snap.accounts)));
  return [TWD_TOTAL, 'TWD', ...[...currencies].filter((cur) => cur !== 'TWD').sort()];
}

export function statisticsCurrency(selection: string) { return selection === TWD_TOTAL ? 'TWD' : selection; }

/** 台幣加總使用現有的實際／預估換算明細；原幣視圖保留原始明細，不重複計入。 */
export function statisticsForPeriod(snap: StatsSnapshot, period: string, selection: string): MonthStats {
  const currency = statisticsCurrency(selection);
  const stats = monthStats(snap.txns, snap.categories, snap.accounts, period, selection === TWD_TOTAL ? 'report' : 'original').find((item) => item.currency === currency);
  return stats ?? { currency, expense: 0, income: 0, realExpense: 0, realIncome: 0, expenseByTop: [], incomeByTop: [], expenseByPath: new Map(), incomeByPath: new Map() };
}

export function statisticsUnconverted(snap: StatsSnapshot, period: string) {
  const counts = new Map<string, number>();
  for (const txn of snap.txns) {
    if (!txn.date.startsWith(period) || isRecordOnlyTxn(txn) || !txn.lines.some((line) => line.kind === '支出' || line.kind === '收入')) continue;
    const currency = txnReportCurrency(txn, snap.accounts);
    if (currency !== 'TWD') counts.set(currency, (counts.get(currency) ?? 0) + 1);
  }
  return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([currency, count]) => ({ currency, count }));
}

export function statisticsMonths(snap: StatsSnapshot, year: string, selection: string) {
  return Array.from({ length: 12 }, (_, index) => {
    const month = `${year}-${String(index + 1).padStart(2, '0')}`;
    return { month, ...statisticsForPeriod(snap, month, selection) };
  });
}

export function statisticsDays(snap: StatsSnapshot, month: string, selection: string) {
  const dates = [...new Set(snap.txns.filter((txn) => txn.date.startsWith(month)).map((txn) => txn.date))].sort();
  return dates.map((date) => ({ date, ...statisticsForPeriod(snap, date, selection) })).filter((row) => row.income !== 0 || row.expense !== 0);
}

export function categoryStatisticsAmount(paths: Map<string, number>, path: string, includeChildren: boolean, currency: string) {
  let amount = 0;
  for (const [name, value] of paths) if (name === path || (includeChildren && name.startsWith(`${path} / `))) amount += value;
  return roundMoney(amount, currency);
}
