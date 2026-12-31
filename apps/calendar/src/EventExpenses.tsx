import { useEffect, useMemo } from 'react';
import { calendarParentKey, eventExpenses, expenseEventKeys, expenseEventTagIds, todayKey, type CalendarEvent, type CalendarSnapshot, type EventExpenseRow } from '@life/db';
import { ExpenseRows, ExpenseSummary } from '@life/ui/expense-summary';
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
        : <>
          <ExpenseSummary result={result} href={href} period={event.startDate !== event.endDate ? 'day' : null} />
          <details className="expense-list" open={result.rows.length <= 5}>
            <summary>花費明細 {result.rows.length} 筆{hasChildren ? '（含細項）' : ''}</summary>
            <ExpenseRows rows={result.rows} href={href} />
          </details>
        </>}
  </div>;
}
