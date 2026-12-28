import { useEffect, useMemo, useState } from 'react';
import {
  bujoDayEntries, bujoMonthlyStats, bujoOccurrences, bujoTaskStatus, latestBujoSchedules,
  parseDateText, toDateKey, toHHmm, type BujoFields, type BujoOccurrence, type BujoSchedule,
} from '@life/db';
import { AppSwitcher } from '@life/ui/app-switcher';
import { GoogleConnectPrompt } from '@life/ui/google-connect-prompt';
import { AppTabs, type AppTabItem } from '@life/ui/app-tabs';
import { DateSwitcher } from '@life/ui/date-switcher';
import { Icon } from '@life/ui/icon';
import { MoreMenuRow, VersionMenuRow } from '@life/ui/more-menu-row';
import { MonthCalendar } from '@life/ui/month-calendar';
import { personLabel } from '@life/ui/people-fields';
import { tagLabel } from '@life/ui/tag-picker';
import { TaskEditor, weekdays } from './TaskEditor';
import { useBujo, type BujoApi } from './useBujo';

type Tab = 'add' | 'calendar' | 'stats' | 'more';
type MorePage = 'schedules' | 'data';
type Editor = { kind: 'details' | 'task' | 'schedule'; id: string };
const tabs: AppTabItem<Tab>[] = [
  { key: 'add', label: '新增', icon: 'plus' },
  { key: 'calendar', label: '日曆', icon: 'calendar' },
  { key: 'stats', label: '統計表', icon: 'chart' },
  { key: 'more', label: '更多', icon: 'more' },
];
const home = import.meta.env.DEV ? `http://${location.hostname}:5172/` : '../';
const statuses = { open: '待完成', upcoming: '尚未開始', completed: '已完成', missed: '未完成', cancelled: '已取消' };

function shiftMonth(month: string, amount: number) {
  const [year, value] = month.split('-').map(Number);
  return toDateKey(new Date(year, value - 1 + amount, 1).getTime()).slice(0, 7);
}

function useClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: number;
    const update = () => {
      window.clearTimeout(timer);
      const current = Date.now();
      setNow(current);
      timer = window.setTimeout(update, 60000 - current % 60000);
    };
    update();
    window.addEventListener('focus', update);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', update);
    };
  }, []);
  return now;
}

function EntryFields({ fields, api }: { fields: BujoFields; api: BujoApi }) {
  const place = api.snap?.organizations.find(({ id }) => id === fields.organizationId)?.name
    ?? (fields.organizationId ? '找不到的機構' : fields.place);
  return <>
    {place && <small>地點／機構：{place}</small>}
    {!!fields.peopleIds?.length && <small>相關人物：{fields.peopleIds.map((id) =>
      personLabel(api.snap?.calendar.people.find((person) => person.id === id))).join('、')}</small>}
    {!!fields.tagIds.length && <ul className="shared-tag-chips">{fields.tagIds.map((id) =>
      <li key={id}>{tagLabel(api.snap?.tags ?? [], id)}</li>)}</ul>}
  </>;
}

function dates(entry: BujoOccurrence) {
  if (entry.calendarStatus) {
    return entry.seriesId
      ? `${entry.startDate} ${toHHmm(entry.availableAt)} · 行事曆重複行程`
      : `${entry.startDate === entry.dueDate ? entry.startDate : `${entry.startDate} ～ ${entry.dueDate}`} · 行事曆`;
  }
  if (entry.scheduleId) return `${entry.startDate} ${toHHmm(entry.availableAt)} · 每週重複`;
  return entry.startDate === entry.dueDate ? entry.startDate : `${entry.startDate} ～ ${entry.dueDate}`;
}

function DayList({ entries, day, now, api, onDetails }: {
  entries: BujoOccurrence[];
  day: string;
  now: number;
  api: BujoApi;
  onDetails: (id: string) => void;
}) {
  const data = bujoDayEntries(entries, day, now);
  const today = toDateKey(now);
  const sections = [
    { title: day > today ? '預定待辦' : '待完成', rows: data.open, quick: day === today },
    { title: '已完成', rows: data.completed, quick: false },
    { title: '未完成', rows: data.missed, quick: false },
    { title: '已取消', rows: data.cancelled, quick: false },
  ].filter(({ rows }) => rows.length);
  return <section className="card">
    <h2>{day} 的待辦</h2>
    {!sections.length && <p className="day-record-empty">這天沒有待辦紀錄。</p>}
    {sections.map(({ title, rows, quick }) => <section key={title} className="bujo-section">
      <h3>{title}</h3>
      <ul className="bujo-list">{rows.map((entry) => <li key={entry.id}>
        <div className="bujo-item">
          <button className="bujo-item-title" type="button" disabled={api.busy} onClick={() => onDetails(entry.id)}>
            <strong>{entry.title}</strong><small>{dates(entry)}{quick && entry.availableAt > now && (' · ' + statuses.upcoming)}</small>
          </button>
          <EntryFields fields={entry} api={api} />
        </div>
        {quick && entry.availableAt <= now && <button className="link bujo-complete" type="button" disabled={api.busy}
          aria-label={`完成「${entry.title}」`} onClick={() => {
            if (api.snap) void api.save(() => api.store.setCompletion(entry, toDateKey(Date.now()), api.snap!), '已完成');
          }}>完成</button>}
      </li>)}</ul>
    </section>)}
  </section>;
}

function EntryDetails({ entry, now, api, close, onEdit, onOutcome }: {
  entry: BujoOccurrence;
  now: number;
  api: BujoApi;
  close: () => void;
  onEdit: () => void;
  onOutcome: (date: string) => void;
}) {
  const today = toDateKey(now);
  const [day, setDay] = useState(entry.completedDate ?? today);
  const status = bujoTaskStatus(entry, now);
  const task = api.snap?.tasks.find(({ id }) => id === entry.id);
  const complete = async (value: string | null) => {
    if (!api.snap) return;
    const saved = await api.save(() => api.store.setCompletion(entry, value, api.snap!),
      value ? '已記錄完成日' : '已取消完成');
    if (saved) onOutcome(value ?? entry.historyDate);
  };

  return <section className="card">
    <div className="bujo-row"><h2>{entry.title}</h2><button className="link" type="button" disabled={api.busy} onClick={close}>返回</button></div>
    <p className="muted">{dates(entry)} · {statuses[status]}
      {entry.completedDate && entry.calendarStatus === 'cancelled' && ' · 原行程已取消'}
      {entry.calendarStatus === 'unlinked' && ' · 原行程已移除或解除連動'}
    </p>
    {entry.note && <p className="bujo-note">{entry.note}</p>}
    <div className="bujo-item"><EntryFields fields={entry} api={api} /></div>
    {status !== 'cancelled' && (entry.completedDate || entry.availableAt <= now) && <form className="bujo-entry-form" onSubmit={(e) => { e.preventDefault(); void complete(day); }}>
      <label className="field">實際完成日<input type="date" value={day} required
        min={entry.completedDate && entry.completedDate < entry.startDate ? entry.completedDate : entry.startDate} max={today}
        disabled={api.busy} onChange={(e) => setDay(e.target.value)} /></label>
      <button className="primary" type="submit" disabled={api.busy}>{entry.completedDate ? '更新完成日' : status === 'missed' ? '補登完成' : '勾選完成'}</button>
      {entry.completedDate && <button className="link" type="button" disabled={api.busy} onClick={() => void complete(null)}>取消完成</button>}
    </form>}
    {task && <div className="bujo-actions">
      <button className="link" type="button" disabled={api.busy} onClick={onEdit}>修改待辦</button>
      <button className="link danger" type="button" disabled={api.busy} onClick={async () => {
        if (confirm(`要刪除「${entry.title}」嗎？`) && await api.save(() => api.store.deleteTask(task), '已刪除')) close();
      }}>刪除待辦</button>
    </div>}
  </section>;
}

function ScheduleList({ api, schedules, onEdit }: { api: BujoApi; schedules: BujoSchedule[]; onEdit: (id: string) => void }) {
  return (
    <section className="card">
      <h2>重複待辦</h2>
      {!schedules.length && <p className="muted">還沒有設定重複待辦。</p>}
      <ul className="bujo-list">{schedules.map((schedule) => <li key={schedule.seriesId}>
        <div className="bujo-item"><strong>{schedule.title}</strong>
          <small>每週{weekdays[schedule.weekday].slice(2)} {schedule.time}{schedule.stopped && ' · 已停用'}</small>
          <EntryFields fields={schedule} api={api} />
        </div>
        {!schedule.stopped && <div className="bujo-actions">
          <button className="link" type="button" disabled={api.busy} onClick={() => onEdit(schedule.id)}>修改</button>
          <button className="link" type="button" disabled={api.busy} onClick={() => {
            if (confirm(`要停用「${schedule.title}」的後續排程嗎？`)) {
              void api.save(() => api.store.saveSchedule(schedule, schedule.seriesId, true), '已停用後續排程');
            }
          }}>停用</button>
        </div>}
      </li>)}</ul>
    </section>
  );
}

function MoreData({ api }: { api: BujoApi }) {
  const issues = api.snap?.issues ?? [];
  return (
    <section className="card">
      <h2>資料與試算表</h2>
      {api.fileUrl && <a href={api.fileUrl} target="_blank" rel="noreferrer">開啟「生活APP-子彈筆記」試算表</a>}
      {api.local && <p className="muted">本機測試資料存在這個瀏覽器。</p>}
      {issues.length > 0 && <ul>{issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
    </section>
  );
}

export function App() {
  const api = useBujo();
  const now = useClock();
  const today = toDateKey(now);
  const [tab, setTab] = useState<Tab>(() => location.hash.startsWith('#schedule/') ? 'more' : 'calendar');
  const [morePage, setMorePage] = useState<MorePage | null>(() => location.hash.startsWith('#schedule/') ? 'schedules' : null);
  const [date, setDate] = useState(() => parseDateText(new URLSearchParams(location.search).get('date') ?? '') ?? today);
  const [calendarEnd, setCalendarEnd] = useState(date);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [editor, setEditor] = useState<Editor | null>(() => location.hash.startsWith('#task/') ? { kind: 'details', id: decodeURIComponent(location.hash.slice(6)) }
    : location.hash.startsWith('#schedule/') ? { kind: 'schedule', id: decodeURIComponent(location.hash.slice(10)) } : null);
  const [dirty, setDirty] = useState(false);
  const { snap } = api;
  const selectedEnd = date > today ? date : today;
  const through = tab === 'calendar' && calendarEnd > selectedEnd ? calendarEnd : selectedEnd;
  const entries = useMemo(() => snap ? bujoOccurrences(snap, through) : [], [snap, through]);
  const current = entries.find(({ id }) => id === editor?.id);
  const schedules = latestBujoSchedules(snap?.schedules ?? []);
  const counts = tab === 'stats' && snap ? bujoMonthlyStats(entries, snap.schedules, month, now) : [];
  const close = () => { setEditor(null); setDirty(false); };
  const changeTab = (next: Tab) => {
    if (next === tab || api.busy || (dirty && !confirm('目前有尚未儲存的內容，確定要離開嗎？'))) return;
    close();
    setMorePage(null);
    setTab(next);
    window.scrollTo(0, 0);
  };

  return <div className="app bujo-app">
    <header className="topbar">
      <AppSwitcher current="bujo" homeUrl={home} date={date} confirmLeave={dirty} />
      <h1>子彈筆記</h1>
      <AppTabs items={tabs} current={tab} placement="top" onChange={changeTab} />
      {api.status === 'ready' && <button className="icon-btn" type="button" aria-label="重新整理" disabled={api.busy}
        onClick={() => void api.refresh()}><Icon name="refresh" /></button>}
    </header>
    {api.local && <div className="mode-banner">本機測試模式 · 資料存在這個瀏覽器</div>}
    {api.error && api.status !== 'connect' && <p className="bujo-error" role="alert">{api.error}</p>}
    {api.notice && <p className="bujo-notice" role="status">{api.notice}</p>}
    <main aria-busy={api.busy}>
      {api.status === 'loading' && <p className="muted center">讀取中⋯</p>}
      {api.status === 'connect' && <GoogleConnectPrompt onConnect={api.connect} busy={api.busy} error={api.error} />}
      {api.status === 'error' && <button className="primary" type="button" disabled={api.busy}
        onClick={() => void api.refresh()}>重新讀取</button>}
      {api.status === 'ready' && snap && <>
        {tab === 'add' && <TaskEditor api={api} date={date} onDirty={() => setDirty(true)}
          onClose={() => changeTab('calendar')} onSaved={(day) => {
            if (day) setDate(day);
            close();
            setTab('calendar');
          }} />}
        {tab === 'calendar' && (current && editor
          ? editor.kind === 'task'
            ? <TaskEditor api={api} date={date} task={snap.tasks.find(({ id }) => id === current.id)}
              onDirty={() => setDirty(true)} onClose={() => {
                if (!dirty || confirm('確定要放棄修改嗎？')) close();
              }} onSaved={(day) => { if (day) setDate(current.completedDate ?? day); close(); }} />
            : <EntryDetails key={current.id} entry={current} now={now} api={api} close={close}
              onEdit={() => setEditor({ kind: 'task', id: current.id })} onOutcome={(day) => { setDate(day); close(); }} />
          : <>
            <MonthCalendar selected={date} setDate={setDate} onVisibleEndChange={setCalendarEnd} dayInfo={(day) => {
              // （2026-12-28 使用者決定：待完成、已完成、未完成各自顯示色點，同日可並列。）
              const data = bujoDayEntries(entries, day, now);
              const marks = [
                ...(data.open.length ? [{ label: day > today ? '預定待辦' : '待完成', color: 'var(--accent)' }] : []),
                ...(data.completed.length ? [{ label: '已完成', color: 'var(--ok)' }] : []),
                ...(data.missed.length ? [{ label: '未完成', color: 'var(--warn)' }] : []),
              ];
              return marks.length ? { label: marks.map((mark) => mark.label).join('、'), marks } : null;
            }} />
            <DayList entries={entries} day={date} now={now} api={api}
              onDetails={(id) => { setEditor({ kind: 'details', id }); window.scrollTo(0, 0); }} />
          </>)}
        {tab === 'stats' && <section className="card">
          <DateSwitcher
            title={`${month.slice(0, 4)} 年 ${month.slice(5)} 月`}
            previousLabel="上個月"
            nextLabel="下個月"
            onPrevious={() => setMonth(shiftMonth(month, -1))}
            onNext={() => setMonth(shiftMonth(month, 1))}
            nextDisabled={month >= today.slice(0, 7)}
            reset={{ label: '回到本月', onClick: () => setMonth(today.slice(0, 7)) }}
          />
          <h2>重複待辦統計</h2>
          {counts.length ? <table className="bujo-stats">
            <thead><tr><th scope="col">待辦</th><th scope="col">完成次數</th><th scope="col">漏做次數</th></tr></thead>
            <tbody>{counts.map((row) => <tr key={row.seriesId}><th scope="row">{row.title}</th><td>{row.completed}</td><td>{row.missed}</td></tr>)}</tbody>
          </table> : <p className="muted">這個月沒有已出現的重複待辦。</p>}
        </section>}
        {tab === 'more' && (editor?.kind === 'schedule' && schedules.some(({ id }) => id === editor.id)
          ? <TaskEditor api={api} date={date} schedule={schedules.find(({ id }) => id === editor.id)}
            onDirty={() => setDirty(true)} onClose={() => {
              if (!dirty || confirm('確定要放棄修改嗎？')) close();
            }} onSaved={close} />
          : morePage ? <>
            <button className="link" type="button" onClick={() => { setMorePage(null); window.scrollTo(0, 0); }}>
              <Icon name="left" size={18} /> 返回更多
            </button>
            {morePage === 'schedules' ? <ScheduleList api={api} schedules={schedules} onEdit={(id) => {
              setEditor({ kind: 'schedule', id }); window.scrollTo(0, 0);
            }} /> : <MoreData api={api} />}
          </> : <nav className="app-menu-rows" aria-label="更多功能">
            <MoreMenuRow icon="calendar" title="重複待辦" detail="查看、修改與停用排程" onClick={() => setMorePage('schedules')} />
            <MoreMenuRow icon="clipboard" title="資料與試算表" detail="開啟子彈筆記試算表與查看資料問題" onClick={() => setMorePage('data')} />
            <VersionMenuRow />
          </nav>)}
      </>}
    </main>
    <AppTabs items={tabs} current={tab} placement="bottom" onChange={changeTab} />
  </div>;
}
