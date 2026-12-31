import { useEffect, useMemo, type CSSProperties } from 'react';
import { calendarParentKey, eventExpenses, expenseEventKeys, expenseEventTagIds, fmtMoney, todayKey, txnTitle,
  type CalendarEvent, type CalendarSnapshot, type CurrencyAmount, type EventExpenseRow } from '@life/db';
import { Icon } from '@life/ui/icon';
import type { CalendarApi } from './useCalendar';

function moneyUrl(hash: string, values: Record<string, string>) {
  const url = new URL(import.meta.env.DEV ? `${location.protocol}//${location.hostname}:5176/` : '../money/', location.href);
  if (new URLSearchParams(location.search).has('local')) url.searchParams.set('local', '');
  for (const [key, value] of Object.entries(values)) if (value) url.searchParams.set(key, value);
  url.hash = hash;
  return url.href;
}

/** 進行中的行程用今天，已結束的用開始日；還沒到的行程（例如先買機票）用今天。 */
function entryDate(event: CalendarEvent) {
  const today = todayKey();
  return event.endDate < today ? event.startDate : today;
}

const amounts = (list: CurrencyAmount[]) => list.map(({ currency, amount }) => fmtMoney(amount, currency)).join('、');
const slash = (date: string) => date.replaceAll('-', '/');
const SLICES = 5;

/**
 * 行程的花費（#35、#39）。打開行程時才讀記帳，之後共用同一份，重新整理時再讀。
 */
export function EventExpenses({ api, snap, event }: { api: CalendarApi; snap: CalendarSnapshot; event: CalendarEvent }) {
  const { expenses, loadExpenses } = api;
  useEffect(() => { void loadExpenses(); }, [loadExpenses, expenses.stale]);
  const money = expenses.snap;
  const result = useMemo(() => money && eventExpenses(money, expenseEventKeys(snap, event)), [money, snap, event]);
  const key = calendarParentKey(event);
  const href = (row: EventExpenseRow) => moneyUrl(`edit/money/${encodeURIComponent(row.txn.id)}`, { event: key });
  const hasChildren = snap.events.some((child) => child.parentEventId === key);

  return <div className="itinerary event-expenses">
    <div className="section-head"><h3>花費</h3>
      {event.status !== 'cancelled' && <a className="link" href={moneyUrl('new', { event: key, date: entryDate(event), tags: expenseEventTagIds(snap, key).join(',') })}>
        <Icon name="plus" size={16} /> 記一筆</a>}
    </div>
    {!result ? expenses.error
      ? <p className="form-error" role="alert">花費讀取失敗：{expenses.error} <button type="button" className="link" onClick={() => void loadExpenses(true)}>重試</button></p>
      : <p className="muted small" role="status">讀取花費中⋯⋯</p>
      : !result.rows.length ? <p className="muted small">還沒有連結的花費。</p>
        : <Summary result={result} href={href} days={event.startDate !== event.endDate} hasChildren={hasChildren} />}
  </div>;
}

function Summary({ result, href, days, hasChildren }: {
  result: NonNullable<ReturnType<typeof eventExpenses>>; href: (row: EventExpenseRow) => string; days: boolean; hasChildren: boolean;
}) {
  const estimated = result.estimatedTwd !== 0;
  const about = estimated ? '約 ' : '';
  const foreign = result.own.some(({ currency }) => currency !== 'TWD');
  const expenseRows = result.rows.some((row) => row.kind === '支出');
  const onlyMissing = result.missing.length > 0 && result.missing.length === result.rows.filter((row) => row.kind === '支出').length;
  const paidDiffers = result.paidTwd !== result.twd || JSON.stringify(result.paid) !== JSON.stringify(result.own);
  return <>
    {expenseRows && <div className="stat-grid event-expense-totals">
      <div className="stat-tile"><div className="stat-label">自己的實際花費</div>
        <div className="stat-value">{onlyMissing ? amounts(result.own) || '—' : `${about}${fmtMoney(result.twd)}`}</div>
        {estimated && <small className="muted">含預估 {fmtMoney(result.estimatedTwd)}</small>}
      </div>
      {paidDiffers && <div className="stat-tile"><div className="stat-label">總付款（我付出的錢）</div>
        <div className="stat-value">{onlyMissing ? amounts(result.paid) || fmtMoney(0) : `${about}${fmtMoney(result.paidTwd)}`}</div>
      </div>}
    </div>}
    <dl className="event-expense-facts">
      {foreign && <div><dt>各幣別花費</dt><dd>{amounts(result.own)}</dd></div>}
      {foreign && paidDiffers && <div><dt>各幣別付款</dt><dd>{amounts(result.paid) || '—'}</dd></div>}
      {result.rewards.length > 0 && <div><dt>回饋（沒有從花費扣除）</dt><dd>{amounts(result.rewards)}</dd></div>}
      {result.income.length > 0 && <div><dt>收入（沒有從花費扣除）</dt><dd>{amounts(result.income)}</dd></div>}
      {result.debts.map(({ person, currency, net }) => <div key={person + currency}><dt>未結清・{person}</dt>
        <dd>{net > 0 ? '欠我' : '我欠'} {fmtMoney(Math.abs(net), currency)}</dd></div>)}
    </dl>
    {result.missing.length > 0 && <details className="event-expense-missing">
      <summary>{result.missing.length} 筆還沒有台幣金額{onlyMissing ? '' : '，沒有算進台幣合計'}</summary>
      <Rows rows={result.missing} href={href} />
    </details>}
    {result.categories.length > 1 && <Categories items={result.categories} discount={result.discountTwd} />}
    {days && result.days.length > 1 && <Days items={result.days} />}
    <details className="event-expense-list" open={result.rows.length <= 5}>
      <summary>花費明細 {result.rows.length} 筆{hasChildren ? '（含細項）' : ''}</summary>
      <Rows rows={result.rows} href={href} />
    </details>
  </>;
}

function Rows({ rows, href }: { rows: EventExpenseRow[]; href: (row: EventExpenseRow) => string }) {
  return <ul className="app-row-list">{rows.map((row) => <li key={row.txn.id}>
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
  const slices = [...items.slice(0, SLICES).map((item, index) => ({ ...item, color: `var(--event-series-${index + 1})` })),
    ...(rest ? [{ name: '其他分類', amount: rest, color: 'var(--muted)' }] : [])];
  let angle = 0;
  const stops = slices.map(({ amount, color }) => {
    const start = angle;
    angle += amount / total * 360;
    return `var(--card) ${start}deg ${start + 1}deg, ${color} ${start + 1}deg ${Math.max(start + 1, angle)}deg`;
  });
  return <section><h4>分類</h4>
    <div className="event-expense-categories">
      <div className="event-expense-pie" style={{ background: `conic-gradient(${stops.join(', ')})` }} aria-hidden="true" />
      <ul>{slices.map(({ name, amount, color }) => <li key={name}>
        <span><i style={{ '--legend-color': color } as CSSProperties} />{name}</span>
        <strong>{fmtMoney(amount)}</strong><span className="muted">{Math.round(amount / total * 100)}%</span>
      </li>)}</ul>
    </div>
    {discount > 0 && <p className="muted small">分類金額是折抵前；合計已扣掉同筆折抵 {fmtMoney(discount)}。</p>}
  </section>;
}

function Days({ items }: { items: { date: string; amount: number }[] }) {
  const max = Math.max(1, ...items.map(({ amount }) => amount));
  return <section><h4>每日花費</h4>
    <ul className="event-expense-days">{items.map(({ date, amount }) => <li key={date}>
      <span>{slash(date.slice(5))}</span><span><i style={{ width: `${Math.max(0, amount) / max * 100}%` }} /></span><strong>{fmtMoney(amount)}</strong>
    </li>)}</ul>
  </section>;
}
