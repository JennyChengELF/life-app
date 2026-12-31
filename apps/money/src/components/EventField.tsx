import { useEffect, useState } from 'react';
import { calendarParentKey, expenseEventOptions, findExpenseEvent, type CalendarEvent, type CalendarSnapshot } from '@life/db';
import type { MoneyApi } from '../useMoney';

const short = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;
function optionLabel(event: CalendarEvent) {
  const date = event.startDate === event.endDate ? short(event.startDate) : `${short(event.startDate)}～${short(event.endDate)}`;
  return `${event.title}（${date}${event.timeType === 'allDay' ? '' : ` ${event.startTime}`}）`;
}

/** 行事曆在打開記帳表單時才讀，之後共用同一份。 */
export function useCalendarSnapshot(api: MoneyApi, enabled: boolean) {
  const { loadCalendar } = api;
  const [snapshot, setSnapshot] = useState<CalendarSnapshot | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setError('');
    void loadCalendar().then((value) => { if (live) setSnapshot(value); })
      .catch((cause) => { if (live) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { live = false; };
  }, [enabled, loadCalendar, attempt]);
  return { snapshot, error, retry: () => setAttempt((value) => value + 1) };
}

/** （2026-12-31 使用者決定 #35：以下拉選單列出記帳日期當天的行程，預設不連結，由使用者選取。） */
export function EventField({ calendar, date, value, onChange }: {
  calendar: ReturnType<typeof useCalendarSnapshot>;
  date: string;
  value: string | null;
  onChange: (key: string | null) => void;
}) {
  const { snapshot, error, retry } = calendar;
  const options = snapshot ? expenseEventOptions(snapshot, date) : [];
  const current = snapshot ? findExpenseEvent(snapshot, value) : undefined;
  // 改日期後保留已選行程；原行程被刪除時保留原值，使用者可改選或取消連結。
  const selected = current ? calendarParentKey(current) : value;
  const listed = options.some(({ key }) => key === selected);
  return <label className="field">關聯行程（選填）
    <select value={selected ?? ''} disabled={!snapshot} onChange={(event) => onChange(event.target.value || null)}>
      <option value="">{snapshot || error ? '不連結行程' : '讀取行程中⋯⋯'}</option>
      {value && !listed && <option value={selected ?? ''}>{current ? optionLabel(current) : snapshot ? '原本的行程已刪除' : '已連結的行程'}</option>}
      {options.map(({ key, event, child }) => <option key={key} value={key}>{child ? '　└ ' : ''}{optionLabel(event)}</option>)}
    </select>
    {error && <span className="field-help warn" role="alert">行程讀取失敗：{error} <button type="button" className="link" onClick={(event) => { event.preventDefault(); retry(); }}>重試</button></span>}
    {snapshot && !options.length && !value && <span className="field-help">{short(date)} 沒有行程。</span>}
  </label>;
}
