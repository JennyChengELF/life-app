import { useEffect, useMemo, useState } from 'react';
import { editHash, latestBujoSchedules, noteTitle, tagEvents, tagExpenses, todayKey, type BujoSchedule, type BujoTask, type LifeNote, type SharedTag } from '@life/db';
import { ExpenseRows, ExpenseSummary } from '@life/ui/expense-summary';
import type { OrganizationRecordHref } from './OrganizationDirectory';
import type { useHub } from './useHub';

type Hub = ReturnType<typeof useHub>;
const TABS = ['行程', '花費', '待辦', '隨記'] as const;
type Tab = typeof TABS[number];
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const slash = (date: string) => date.replaceAll('-', '/');
const span = (start: string, end: string) => start === end ? slash(start) : `${slash(start)} ～ ${slash(end)}`;

export const isTagHash = (hash: string) => hash === '#tags' || hash.startsWith('#tag/');
const hashTag = () => location.hash.startsWith('#tag/') ? decodeURIComponent(location.hash.slice(5)) : '';
const setHash = (hash: string) => history.replaceState(null, '', location.pathname + location.search + hash);

/** 標籤清單與彙總頁（#36），並可修改名稱（2027-01-02 使用者決定 #100）。 */
export function TagDirectory({ hub, recordHref }: { hub: Hub; recordHref: OrganizationRecordHref }) {
  const [id, setId] = useState(hashTag);
  const [query, setQuery] = useState('');
  // 網址記住目前標籤，從原 APP 按瀏覽器返回時仍在同一頁。
  useEffect(() => { setHash(id ? `#tag/${encodeURIComponent(id)}` : '#tags'); return () => setHash(''); }, [id]);

  if (!hub.moneySnap) return <p className="msg warn" role="alert">標籤讀取失敗，請重新整理。</p>;
  const tags = hub.moneySnap.sharedTags;
  const selected = tags.find((tag) => tag.id === id);
  const back = <button type="button" className="link" onClick={() => setId('')}>‹ 返回標籤清單</button>;
  if (selected) return <section className="person-detail">
    <div className="person-head">{back}</div>
    <TagName key={selected.id} tag={selected} rename={hub.renameTag} />
    <TagSummary key={selected.id} tag={selected} hub={hub} recordHref={recordHref} />
  </section>;
  if (id) return <>{back}<p className="muted">找不到這個標籤，可能已刪除。</p></>;

  const needle = query.trim().replace(/^[#＃]+\s*/, '').toLocaleLowerCase();
  const list = tags.filter((tag) => tag.name.toLocaleLowerCase().includes(needle)).sort((a, b) => Number(a.archived) - Number(b.archived));
  return <>
    <label className="field">搜尋<input type="search" placeholder="標籤名稱" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
    {list.length ? <ul className="app-row-list">{list.map((tag) => <li key={tag.id}>
      <button type="button" className="app-row" onClick={() => setId(tag.id)}><span className="app-row-main">#{tag.name}</span>{tag.archived && <span className="muted">停用</span>}</button>
    </li>)}</ul> : <p className="muted">{tags.length ? '沒有符合的標籤。' : '還沒有標籤，可以在記帳或行事曆新增。'}</p>}
  </>;
}

function TagName({ tag, rename }: { tag: SharedTag; rename: Hub['renameTag'] }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(tag.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await rename(tag.id, name);
      setEditing(false);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSaving(false);
    }
  };
  return editing ? <form className="card" onSubmit={save}>
    <label className="field">標籤名稱<input autoFocus value={name} disabled={saving} onChange={(event) => { setName(event.target.value); setError(''); }} /></label>
    {error && <p className="msg warn" role="alert">{error}</p>}
    <div className="sticky-form-actions"><button type="submit" className="primary" disabled={saving}>{saving ? '儲存中⋯' : '儲存'}</button><button type="button" disabled={saving} onClick={() => setEditing(false)}>取消</button></div>
  </form> : <div className="person-head"><h3>#{tag.name}{tag.archived && '（已停用）'}</h3><button type="button" onClick={() => { setName(tag.name); setError(''); setEditing(true); }}>編輯名稱</button></div>;
}

function TagSummary({ tag, hub, recordHref }: { tag: SharedTag; hub: Hub; recordHref: OrganizationRecordHref }) {
  const [range, setRange] = useState({ from: '', to: '' });
  const [tab, setTab] = useState<Tab>('行程');
  const invalid = !!range.from && !!range.to && range.from > range.to;
  const { moneySnap, calendarSnap } = hub;
  const expenses = useMemo(() => moneySnap && !invalid ? tagExpenses(moneySnap, calendarSnap, tag.id, range) : null, [moneySnap, calendarSnap, tag.id, range, invalid]);
  const href = (row: { txn: { id: string; date: string } }) => recordHref('money', editHash({ app: 'money', kind: 'money', id: row.txn.id }), row.txn.date);

  return <>
    <div className="tag-range">
      <label className="field">開始日<input type="date" value={range.from} onChange={(event) => setRange({ ...range, from: event.target.value })} /></label>
      <label className="field">結束日<input type="date" value={range.to} onChange={(event) => setRange({ ...range, to: event.target.value })} /></label>
      {(range.from || range.to) && <button type="button" onClick={() => setRange({ from: '', to: '' })}>全部期間</button>}
    </div>
    {!calendarSnap && <p className="msg warn" role="alert">行事曆讀取失敗，只連到行程、本身沒有標籤的花費沒有算進來，請重新整理。</p>}
    {invalid ? <p className="msg warn" role="alert">結束日不能早於開始日。</p> : <>
      {expenses && (expenses.rows.length ? <ExpenseSummary result={expenses} href={href} period="month" /> : <p className="muted">{range.from || range.to ? '這段期間' : '目前'}沒有花費。</p>)}
      <nav className="person-tabs" aria-label="標籤紀錄分類">{TABS.map((item) => <button type="button" key={item} aria-pressed={item === tab} onClick={() => setTab(item)}>{item}</button>)}</nav>
      {tab === '花費' ? expenses?.rows.length ? <ExpenseRows rows={expenses.rows} href={href} /> : <p className="muted">沒有相關花費。</p>
        : tab === '行程' ? <Events tag={tag} hub={hub} range={range} recordHref={recordHref} />
          : <Loaded key={tab} tab={tab} tag={tag} hub={hub} range={range} recordHref={recordHref} />}
    </>}
  </>;
}

interface RowItem { key: string; title: string; href: string; detail: string; extra?: string }
const Records = ({ rows, empty }: { rows: RowItem[]; empty: string }) => rows.length ? <ul className="person-records">{rows.map((row) => <li key={row.key}>
  <a href={row.href}>{row.title}</a><small>{row.detail}</small>{row.extra && <small>{row.extra}</small>}
</li>)}</ul> : <p className="muted">{empty}</p>;

type ListProps = { tag: SharedTag; hub: Hub; range: { from: string; to: string }; recordHref: OrganizationRecordHref };

function Events({ tag, hub, range, recordHref }: ListProps) {
  const calendar = hub.calendarSnap;
  if (!calendar) return <p className="muted">行事曆載入失敗，請重新整理。</p>;
  return <Records empty="沒有相關行程。" rows={tagEvents(calendar, tag.id, range).map((event) => ({
    key: event.id, title: event.title, href: recordHref('calendar', `#event/${encodeURIComponent(event.id)}`, event.startDate),
    detail: `${span(event.startDate, event.endDate)}${event.startTime ? ` ${event.startTime}` : ''}${event.recurrence ? ' ・ 重複行程' : ''}`,
    extra: [event.startPlace, event.endPlace].filter(Boolean).join(' → '),
  }))} />;
}

/** 待辦與隨記切到分頁才讀取，換標籤或分頁沿用同一份。 */
function Loaded({ tab, tag, hub, range: { from, to }, recordHref }: ListProps & { tab: '待辦' | '隨記' }) {
  const [tasks, setTasks] = useState<{ tasks: BujoTask[]; schedules: BujoSchedule[] } | null>(null);
  const [notes, setNotes] = useState<LifeNote[] | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const { loadOrganizationTasks, loadOrganizationNotes } = hub;
  useEffect(() => {
    let current = true;
    setError('');
    const failed = (cause: unknown) => { if (current) setError(errorText(cause)); };
    if (tab === '待辦') void loadOrganizationTasks().then((result) => { if (current) setTasks(result); }, failed);
    else void loadOrganizationNotes().then((result) => { if (current) setNotes(result); }, failed);
    return () => { current = false; };
  }, [tab, loadOrganizationTasks, loadOrganizationNotes, hub.hubSnap?.loadedAt, retry]);
  if (error) return <p className="msg warn" role="alert">{error} <button type="button" onClick={() => setRetry((value) => value + 1)}>重試</button></p>;

  if (tab === '待辦' && tasks) return <Records empty="沒有相關待辦。" rows={[
    ...tasks.tasks.filter((task) => task.tagIds.includes(tag.id) && (!from || task.dueDate >= from) && (!to || task.startDate <= to))
      .sort((a, b) => b.dueDate.localeCompare(a.dueDate)).map((task) => ({ key: task.id, title: task.title,
        href: recordHref('bujo', `#task/${encodeURIComponent(task.id)}`, task.completedDate || task.startDate),
        detail: `${span(task.startDate, task.dueDate)} ・ ${task.completedDate ? '已完成' : '未完成'}` })),
    ...latestBujoSchedules(tasks.schedules).filter((schedule) => schedule.tagIds.includes(tag.id) && (!to || todayKey(schedule.effectiveAt) <= to))
      .map((schedule) => ({ key: schedule.id, title: schedule.title, href: recordHref('bujo', `#schedule/${encodeURIComponent(schedule.id)}`),
        detail: `每週${'日一二三四五六'[schedule.weekday]} ${schedule.time} ・ ${schedule.stopped ? '已停用' : '週期待辦'}` })),
  ]} />;
  if (tab === '隨記' && notes) return <Records empty="沒有相關隨記。" rows={notes
    .filter((note) => note.tagIds.includes(tag.id) && (!from || note.date >= from) && (!to || note.date <= to))
    .sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time)).map((note) => ({ key: note.id, title: noteTitle(note),
      href: recordHref('notes', `#note/${encodeURIComponent(note.id)}`, note.date),
      detail: [slash(note.date), note.time].filter(Boolean).join(' '),
      // （2026-12-31 使用者決定 #36：顯示當時的情緒，不做心情統計。）
      extra: note.content.trim() ? [...note.moods.map((mood) => mood.name), ...note.unknownMoods].join('・') : '' }))} />;
  return <p className="muted" role="status">讀取{tab}中⋯⋯</p>;
}
