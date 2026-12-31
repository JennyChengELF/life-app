import type { CSSProperties } from 'react';
import { fmtMoney, txnTitle, type CurrencyAmount, type EventExpenseRow, type EventExpenses } from '@life/db';

const amounts = (list: CurrencyAmount[]) => list.map(({ currency, amount }) => fmtMoney(amount, currency)).join('、');
const slash = (date: string) => date.replaceAll('-', '/');
const SLICES = 5;

/** 花費合計、未結清、分類圓餅圖與每日／每月花費；行程詳細與標籤彙總共用（#35、#36）。 */
export function ExpenseSummary({ result, href, period }: {
  result: EventExpenses; href: (row: EventExpenseRow) => string; period: 'day' | 'month' | null;
}) {
  const estimated = result.estimatedTwd !== 0;
  const about = estimated ? '約 ' : '';
  const foreign = result.own.some(({ currency }) => currency !== 'TWD');
  const expenseRows = result.rows.some((row) => row.kind === '支出');
  const onlyMissing = result.missing.length > 0 && result.missing.length === result.rows.filter((row) => row.kind === '支出').length;
  const paidDiffers = result.paidTwd !== result.twd || JSON.stringify(result.paid) !== JSON.stringify(result.own);
  const periods = period === 'month' ? byMonth(result.days) : period ? result.days : [];
  return <div className="expense-summary">
    {expenseRows && <div className="stat-grid expense-totals">
      <div className="stat-tile"><div className="stat-label">自己的實際花費</div>
        <div className="stat-value">{onlyMissing ? amounts(result.own) || '—' : `${about}${fmtMoney(result.twd)}`}</div>
        {estimated && <small className="muted">含預估 {fmtMoney(result.estimatedTwd)}</small>}
      </div>
      {paidDiffers && <div className="stat-tile"><div className="stat-label">總付款（我付出的錢）</div>
        <div className="stat-value">{onlyMissing ? amounts(result.paid) || fmtMoney(0) : `${about}${fmtMoney(result.paidTwd)}`}</div>
      </div>}
    </div>}
    <dl className="expense-facts">
      {foreign && <div><dt>各幣別花費</dt><dd>{amounts(result.own)}</dd></div>}
      {foreign && paidDiffers && <div><dt>各幣別付款</dt><dd>{amounts(result.paid) || '—'}</dd></div>}
      {result.rewards.length > 0 && <div><dt>回饋（沒有從花費扣除）</dt><dd>{amounts(result.rewards)}</dd></div>}
      {result.income.length > 0 && <div><dt>收入（沒有從花費扣除）</dt><dd>{amounts(result.income)}</dd></div>}
      {result.debts.map(({ person, currency, net }) => <div key={person + currency}><dt>未結清・{person}</dt>
        <dd>{net > 0 ? '欠我' : '我欠'} {fmtMoney(Math.abs(net), currency)}</dd></div>)}
    </dl>
    {result.missing.length > 0 && <details className="expense-missing">
      <summary>{result.missing.length} 筆還沒有台幣金額{onlyMissing ? '' : '，沒有算進台幣合計'}</summary>
      <ExpenseRows rows={result.missing} href={href} />
    </details>}
    {result.categories.length > 1 && <Categories items={result.categories} discount={result.discountTwd} />}
    {periods.length > 1 && <Periods title={period === 'month' ? '每月花費' : '每日花費'} items={periods} />}
  </div>;
}

export function ExpenseRows({ rows, href }: { rows: EventExpenseRow[]; href: (row: EventExpenseRow) => string }) {
  return <ul className="app-row-list expense-rows">{rows.map((row) => <li key={row.txn.id}>
    <a className="app-row" href={href(row)}>
      <span className="app-row-main">{row.txn.store || txnTitle(row.txn)}
        <small>{slash(row.txn.date)}・{row.kind === '支出' ? txnTitle(row.txn) : row.kind}{row.txn.note ? `・${row.txn.note}` : ''}</small></span>
      <span className="app-row-value">{fmtMoney(row.amount, row.currency)}
        {row.currency !== 'TWD' && <small>{row.twd == null ? '未換算' : `${row.estimated ? '約 ' : ''}${fmtMoney(row.twd)}`}</small>}</span>
    </a>
  </li>)}</ul>;
}

/** 分類圓餅圖，最多 5 類，其餘併入「其他分類」；金額與佔比列在旁邊。 */
function Categories({ items, discount }: { items: { name: string; amount: number }[]; discount: number }) {
  const total = items.reduce((sum, { amount }) => sum + amount, 0);
  const rest = items.slice(SLICES).reduce((sum, { amount }) => sum + amount, 0);
  const slices = [...items.slice(0, SLICES).map((item, index) => ({ ...item, color: `var(--expense-series-${index + 1})` })),
    ...(rest ? [{ name: '其他分類', amount: rest, color: 'var(--muted)' }] : [])];
  let angle = 0;
  const stops = slices.map(({ amount, color }) => {
    const start = angle;
    angle += amount / total * 360;
    return `var(--card) ${start}deg ${start + 1}deg, ${color} ${start + 1}deg ${Math.max(start + 1, angle)}deg`;
  });
  return <section><h4>分類</h4>
    <div className="expense-categories">
      <div className="expense-pie" style={{ background: `conic-gradient(${stops.join(', ')})` }} aria-hidden="true" />
      <ul>{slices.map(({ name, amount, color }) => <li key={name}>
        <span><i style={{ '--legend-color': color } as CSSProperties} />{name}</span>
        <strong>{fmtMoney(amount)}</strong><span className="muted">{Math.round(amount / total * 100)}%</span>
      </li>)}</ul>
    </div>
    {discount > 0 && <p className="muted small">分類金額是折抵前；合計已扣掉同筆折抵 {fmtMoney(discount)}。</p>}
  </section>;
}

function byMonth(days: { date: string; amount: number }[]) {
  const months = new Map<string, number>();
  for (const { date, amount } of days) months.set(date.slice(0, 7), (months.get(date.slice(0, 7)) ?? 0) + amount);
  return [...months].map(([date, amount]) => ({ date, amount }));
}

function Periods({ title, items }: { title: string; items: { date: string; amount: number }[] }) {
  const max = Math.max(1, ...items.map(({ amount }) => amount));
  return <section><h4>{title}</h4>
    <ul className="expense-days">{items.map(({ date, amount }) => <li key={date}>
      <span>{slash(date.length > 7 ? date.slice(5) : date)}</span><span><i style={{ width: `${Math.max(0, amount) / max * 100}%` }} /></span><strong>{fmtMoney(amount)}</strong>
    </li>)}</ul>
  </section>;
}
