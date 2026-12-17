import { useEffect, useState } from 'react';
import { addDays, newId, noteDate, noteFocusInRange, notesForPeople, noteWeek, todayKey, type LifeNote, type LifeNoteDraft } from '@life/db';
import { AppSwitcher } from '@life/ui/app-switcher';
import { GoogleConnectPrompt } from '@life/ui/google-connect-prompt';
import { AppTabs, type AppTabItem } from '@life/ui/app-tabs';
import { Icon } from '@life/ui/icon';
import { MoreMenuRow, VersionMenuRow } from '@life/ui/more-menu-row';
import { MonthCalendar } from '@life/ui/month-calendar';
import { PeopleFields, personLabel } from '@life/ui/people-fields';
import { tagLabel } from '@life/ui/tag-picker';
import { WeekDateStrip } from '@life/ui/week-date-strip';
import { NoteEditor } from './NoteEditor';
import { useNotes, type NotesApi } from './useNotes';

type Tab = 'add' | 'notes' | 'people' | 'focus' | 'more';
// （2026-12-13 使用者決定：生活隨記採內容導向分頁，第一版不做統計。）
const tabs: AppTabItem<Tab>[] = [
  { key: 'add', label: '新增', icon: 'plus' },
  { key: 'notes', label: '隨記', icon: 'book' },
  { key: 'people', label: '人物', icon: 'user' },
  { key: 'focus', label: '關注', icon: 'calendar' },
  { key: 'more', label: '更多', icon: 'more' },
];
const homeUrl = import.meta.env.DEV ? `${location.protocol}//${location.hostname}:5172/` : '../';
const params = new URLSearchParams(location.search);
const directoryHref = `${homeUrl}${params.has('local') ? '?local' : ''}#people`;

function getInitialDate() {
  const date = params.get('date') ?? '';
  return noteDate(date) ? date : todayKey();
}

const blank = (date: string): LifeNoteDraft => ({
  id: newId(), date, content: '', details: '', tagIds: [], mentions: [], linkedPeopleIds: [], dates: [],
});
function noteFromHash() {
  const match = location.hash.match(/^#note\/([0-9A-Z]+)$/i);
  return match?.[1] ?? '';
}

export function App() {
  const [tab, setTab] = useState<Tab>(() => noteFromHash() || params.has('date') ? 'notes' : 'add');
  const [date, setDate] = useState(getInitialDate);
  const [draft, setDraft] = useState(() => blank(getInitialDate()));
  const [original, setOriginal] = useState<LifeNote | null>(null);
  const [returnTab, setReturnTab] = useState<Tab>('notes');
  const [dirty, setDirty] = useState(false);
  const [all, setAll] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [range, setRange] = useState(() => noteWeek(todayKey()));
  const [dataPage, setDataPage] = useState(false);
  const [requested, setRequested] = useState(noteFromHash);
  const [missing, setMissing] = useState(false);
  const [formError, setFormError] = useState('');
  const api = useNotes(tab === 'add' || tab === 'notes' || tab === 'focus' || !!requested ||
    (tab === 'people' && selected.length > 0) || (tab === 'more' && dataPage));
  const notes = api.snapshot?.notes ?? [];

  const leave = () => !api.busy && (!dirty || confirm('要放棄尚未儲存的隨記嗎？'));
  const reset = (day: string) => {
    setDraft(blank(day));
    setOriginal(null);
    setDirty(false);
    setFormError('');
  };
  const open = (note: LifeNote, from: Tab = tab) => {
    setOriginal(note);
    setDraft(note);
    setDirty(false);
    setFormError('');
    setReturnTab(from);
    setTab('add');
  };
  useEffect(() => {
    if (!requested || !api.snapshot) return;
    const note = api.snapshot.notes.find((item) => item.id === requested);
    if (note) open(note, 'notes');
    else setMissing(true);
    setRequested('');
    history.replaceState(null, '', location.pathname + location.search);
  }, [requested, api.snapshot]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    // 僅在表單實際有未儲存內容時提醒。
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const changeTab = (next: Tab) => {
    if (next === tab || !leave()) return;
    reset(next === 'add' ? todayKey() : date);
    setMissing(false);
    setDataPage(false);
    setTab(next);
  };
  const finish = () => {
    reset(original ? date : draft.date);
    if (original) setTab(returnTab);
  };
  const save = async () => {
    if (draft.dates.some(({ startDate, endDate }) => !noteDate(startDate) || (endDate && (!noteDate(endDate) || endDate < startDate)))) {
      setFormError('請填每一項關注的開始日，結束日不能早於開始日。');
      return;
    }
    if (await api.save(() => api.store.save(draft, original), '已儲存隨記')) {
      if (!original) {
        // （2026-12-17 使用者決定：新增成功後顯示這筆隨記日期的清單。）
        setDate(draft.date);
        setAll(false);
        setTab('notes');
        window.scrollTo(0, 0);
      }
      finish();
    }
  };
  const remove = async () => {
    if (original && confirm('要刪除這筆隨記及它的關注日期嗎？') &&
      await api.save(() => api.store.remove(original), '已刪除隨記')) finish();
  };
  const chooseWeek = (step: number) => setRange(step ? noteWeek(addDays(range.start || todayKey(), step * 7)) : noteWeek(todayKey()));
  const matches = range.start <= range.end && noteDate(range.start) && noteDate(range.end);

  return <div className="app notes-app">
    <header className="topbar">
      <AppSwitcher current="notes" homeUrl={homeUrl} date={tab === 'add' ? draft.date : date} confirmLeave={dirty} />
      <h1>生活隨記</h1>
      <AppTabs items={tabs} current={tab} onChange={changeTab} placement="top" />
      {api.status === 'ready' && <>
        <button type="button" className="icon-btn" disabled={api.busy} aria-label="重新整理" onClick={() => void api.refresh()}><Icon name="refresh" /></button>
      </>}
    </header>
    {((api.error && api.status !== 'connect') || formError || missing) && <p className="msg warn" role="alert">{formError || api.error || '找不到這筆隨記，可能已經刪除。'}</p>}
    {api.notice && <p className="msg" role="status">{api.notice}</p>}
    {api.status === 'loading' && <p role="status">讀取中⋯⋯</p>}
    {api.status === 'connect' && <GoogleConnectPrompt onConnect={api.connect} busy={api.busy} error={api.error} />}
    {api.status === 'error' && <button type="button" onClick={() => void api.refresh()}>重試</button>}
    {api.status === 'ready' && <>
      <main className="notes-stack">
        {tab === 'add' && <>
          <WeekDateStrip selected={draft.date} setDate={(day) => {
            setDraft({ ...draft, date: day });
            if (original) setDirty(true);
          }} />
          <FocusList heading={draft.date === todayKey() ? '今日關注' : `${draft.date} 的關注`}
            notes={notes} start={draft.date} end={draft.date} open={(note) => {
              if (!leave()) return;
              open(note, 'notes');
            }} />
          <NoteEditor key={draft.id} draft={draft} api={api} editing={!!original} directoryHref={directoryHref}
            onChange={(next) => { setDraft(next); setDirty(true); setFormError(''); }} onSave={() => void save()}
            onCancel={() => { if (leave()) finish(); }} onDelete={() => void remove()} />
        </>}
        {tab === 'notes' && <>
          <div className="notes-row" aria-label="隨記檢視">
            <button type="button" aria-pressed={!all} className={!all ? 'primary' : ''} onClick={() => setAll(false)}>按日查看</button>
            <button type="button" aria-pressed={all} className={all ? 'primary' : ''} onClick={() => setAll(true)}>全部隨記</button>
          </div>
          {!all && <MonthCalendar selected={date} setDate={setDate} dayInfo={(day) =>
            notes.some((note) => note.date === day) ? { marks: [{ kind: 'dot' }], label: '有隨記' } : null} />}
          {api.snapshot ? <NoteList heading={all ? '全部隨記' : `${date} 的隨記`} notes={all ? notes : notes.filter((note) => note.date === date)}
            api={api} open={(note) => open(note)} group={all} /> : <LoadState api={api} />}
          <button type="button" className="calendar-add-button" aria-label="新增隨記" onClick={() => {
            reset(date);
            setTab('add');
          }}><Icon name="plus" /></button>
        </>}
        {tab === 'people' && <>
          <section className="card notes-people">
            <h2>人物動態</h2>
            <PeopleFields label="選擇人物" includeArchived people={api.people} selected={selected} onChange={setSelected} busy={false} />
            {selected.length > 0 && <button type="button" className="link" onClick={() => setSelected([])}>清除全部</button>}
            {!selected.length && <p className="muted">請先選擇一位或多位人物。</p>}
          </section>
          {selected.length > 0 && (api.snapshot
            ? <NoteList heading="相關隨記" notes={notesForPeople(notes, selected)} api={api} open={(note) => open(note)} group />
            : <LoadState api={api} />)}
        </>}
        {tab === 'focus' && <>
          <section className="card">
            <h2>查詢關注日期</h2>
            <div className="note-dates">
              <label className="field">查詢開始日<input type="date" value={range.start}
                onChange={(event) => setRange({ ...range, start: event.target.value })} /></label>
              <label className="field">查詢結束日<input type="date" value={range.end}
                onChange={(event) => setRange({ ...range, end: event.target.value })} /></label>
            </div>
            <div className="notes-row">
              <button type="button" onClick={() => chooseWeek(-1)}>上一週</button>
              <button type="button" onClick={() => chooseWeek(0)}>回本週</button>
              <button type="button" onClick={() => chooseWeek(1)}>下一週</button>
            </div>
            {!matches && <p className="field-help warn">請填寫起訖日，結束日不能早於開始日。</p>}
          </section>
          {matches && (api.snapshot
            ? <FocusList heading="關注事項" notes={notes} start={range.start} end={range.end} open={(note) => open(note)} />
            : <LoadState api={api} />)}
        </>}
        {tab === 'more' && (dataPage ? <section className="card">
          <button type="button" className="link" onClick={() => setDataPage(false)}>‹ 返回更多</button>
          <h2>資料與試算表</h2>
          {api.local ? <p>本機測試模式，資料存在這個瀏覽器。</p> : api.fileUrl
            ? <a className="btn" href={api.fileUrl} target="_blank" rel="noreferrer">開啟「生活APP－生活隨記」試算表 ↗</a>
            : <LoadState api={api} />}
          {!!api.snapshot?.issues.length && <><h3>需要補齊的資料</h3><ul>{api.snapshot.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul></>}
        </section> : <section>
          <h2>更多</h2>
          <div className="app-menu-rows">
            <MoreMenuRow icon="clipboard" title="資料與試算表" detail="開啟試算表與查看資料問題" onClick={() => setDataPage(true)} />
            <VersionMenuRow />
          </div>
        </section>)}
      </main>
    </>}
    <AppTabs items={tabs} current={tab} onChange={changeTab} placement="bottom" />
  </div>;
}

function LoadState({ api }: { api: NotesApi }) {
  return api.error ? <button type="button" disabled={api.busy} onClick={() => void api.refresh(true)}>重試讀取隨記</button>
    : <p role="status" className="muted">讀取隨記中⋯⋯</p>;
}

function NoteList({ heading, notes, api, open, group }: {
  heading: string; notes: LifeNote[]; api: NotesApi; open: (note: LifeNote) => void; group?: boolean;
}) {
  const groups = new Map<string, LifeNote[]>();
  for (const note of notes) {
    const key = group ? note.date : '';
    const rows = groups.get(key) ?? [];
    rows.push(note);
    groups.set(key, rows);
  }
  return <section className="card notes-stack">
    <h2>{heading}</h2>
    {!notes.length && <p className="muted">沒有符合的隨記。</p>}
    {[...groups].map(([day, rows]) => <section key={day}>
      {day && <h3>{day}</h3>}
      <ul className="notes-list">{rows.map((note) => <li key={note.id}>
        <button type="button" className="link note-content" onClick={() => open(note)}>{note.content}</button>
        {note.details && <small>{note.details}</small>}
        {note.peopleIds.length > 0 && <small>{note.peopleIds.map((id) =>
          personLabel(api.people.find((person) => person.id === id))).join('、')}</small>}
        {note.tagIds.length > 0 && <small>{note.tagIds.map((id) => tagLabel(api.tags, id)).join('　')}</small>}
      </li>)}</ul>
    </section>)}
  </section>;
}

function FocusList({ heading, notes, start, end, open }: {
  heading: string; notes: LifeNote[]; start: string; end: string; open: (note: LifeNote) => void;
}) {
  const results = noteFocusInRange(notes, start, end);
  const today = todayKey();
  return <section className="card">
    <h2>{heading}</h2>
    {!results.length && <p className="muted">這段日期沒有關注事項。</p>}
    <ul className="notes-list">{results.map(({ note, date }) => <li key={`${note.id}/${date.id}`}>
      <button type="button" className="link note-content" onClick={() => open(note)}>{date.focusText || note.content}</button>
      <small>{date.startDate}{date.endDate && date.endDate !== date.startDate && ` ～ ${date.endDate}`}
        {date.originalDateText && `（${date.originalDateText}）`}
        {date.endDate && date.startDate < today && today <= date.endDate && ' ・ 進行中'}</small>
      {date.focusText && <small className="note-content">{note.content}</small>}
    </li>)}</ul>
  </section>;
}
