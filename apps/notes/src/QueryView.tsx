import { useMemo, useState, type ReactNode } from 'react';
import { blankNoteQuery, frequentNotePeople, hasNoteQuery, moodKindLabel, noteQueryRange, searchNotes, todayKey,
  type LifeNote, type NoteDatePreset, type NoteMood, type NoteQuery } from '@life/db';
import { listPeople, MorePeople, personLabel } from '@life/ui/people-fields';
import { tagLabel } from '@life/ui/tag-picker';
import { placeLabel, type NotesApi } from './useNotes';

const PRESETS: [NoteDatePreset, string][] = [
  ['all', '不限日期'], ['today', '今天'], ['week', '本週'], ['month', '本月'], ['year', '本年'], ['custom', '自訂'],
];
type Row = 'date' | 'people' | 'places' | 'tags' | 'moods';
/** 自訂選項的搜尋與排序；有提供時固定顯示搜尋欄位。 */
type FindOptions = (search: string) => { ids: string[]; more: number };
type Option = { id: string; label: string; group?: string };

/** （2026-12-30 使用者決定：取代人物分頁，可依日期、人物、地點、標籤、情緒、文字組合查詢。） */
export function QueryView({ api, moods, notes, query, onChange, results }: {
  api: NotesApi;
  moods: NoteMood[];
  notes: LifeNote[];
  query: NoteQuery;
  onChange: (query: NoteQuery) => void;
  results: (notes: LifeNote[]) => ReactNode;
}) {
  const [open, setOpen] = useState<Row | null>(null);
  const today = todayKey();
  const frequent = useMemo(() => frequentNotePeople(notes), [notes]);
  const set = (values: Partial<NoteQuery>) => onChange({ ...query, ...values });
  const range = noteQueryRange(query, today);
  const invalid = query.preset === 'custom' && !!range.start && !!range.end && range.end < range.start;
  const dateText = query.preset === 'custom' ? range.start || range.end ? `${range.start || '不限'} ～ ${range.end || '不限'}` : '自訂'
    : PRESETS.find(([key]) => key === query.preset)![1];
  const toggleRow = (row: Row) => setOpen(open === row ? null : row);
  // 地點只列隨記提過的，不列出整份店家清單。
  const usedPlaces = [...new Set([...notes.flatMap((note) => note.placeIds), ...query.placeIds])]
    .map((id) => ({ id, label: placeLabel(api.places, id) })).sort((a, b) => a.label.localeCompare(b.label, 'zh-Hant'));
  const row = (key: Exclude<Row, 'date'>, label: string, field: 'peopleIds' | 'placeIds' | 'tagIds' | 'moodIds', options: Option[], empty: string, find?: FindOptions) =>
    <FilterRow label={label} options={options} empty={empty} find={find} selected={query[field]} open={open === key} toggle={() => toggleRow(key)}
      onChange={(ids) => set({ [field]: ids })} />;

  return <>
    <section className="card">
      <h2>查詢隨記</h2>
      <label className="field">文字（選填）<input type="search" value={query.text} placeholder="搜尋內容與補充"
        onChange={(event) => set({ text: event.target.value })} /></label>
      <div className="query-row">
        <div className="query-head">
          <button type="button" className="link query-toggle" aria-expanded={open === 'date'} onClick={() => toggleRow('date')}>日期 {open === 'date' ? '▴' : '▾'}</button>
          {query.preset === 'all' ? <span className="muted">不限日期</span>
            : <button type="button" className="chip" aria-label={`移除日期條件 ${dateText}`} onClick={() => set({ preset: 'all' })}>{dateText} ×</button>}
        </div>
        {open === 'date' && <div className="query-options">
          <div className="chips">{PRESETS.map(([key, label]) => <button key={key} type="button" className={query.preset === key ? 'active' : ''}
            aria-pressed={query.preset === key} onClick={() => set({ preset: key })}>{label}</button>)}</div>
          {query.preset === 'custom' && <div className="note-dates">
            <label className="field">開始日<input type="date" value={query.start} onChange={(event) => set({ start: event.target.value })} /></label>
            <label className="field">結束日<input type="date" value={query.end} onChange={(event) => set({ end: event.target.value })} /></label>
          </div>}
        </div>}
        {invalid && <p className="field-help warn" role="alert">結束日不能早於開始日。</p>}
      </div>
      {row('people', '人物', 'peopleIds', api.people.map((person) => ({ id: person.id, label: personLabel(person) })), '目前沒有共用人物。',
        (search) => {
          // 已選的人物顯示在上方；停用的人物仍可查詢過去的隨記。
          const { shown, more } = listPeople(api.people.filter((person) => !query.peopleIds.includes(person.id)), search, frequent);
          return { ids: shown.map((person) => person.id), more };
        })}
      {row('places', '地點', 'placeIds', usedPlaces, '還沒有隨記提過地點。')}
      {row('tags', '標籤', 'tagIds', api.tags.map((tag) => ({ id: tag.id, label: tagLabel(api.tags, tag.id) })), '目前沒有共用標籤。')}
      {row('moods', '情緒', 'moodIds', moods.map((mood) => ({
        id: mood.id, label: `${mood.name}${mood.archived ? '（已停用）' : ''}`, group: moodKindLabel(mood.kind) })), '目前沒有情緒。')}
      {hasNoteQuery(query) && <button type="button" className="link" onClick={() => { onChange(blankNoteQuery()); setOpen(null); }}>清除全部條件</button>}
    </section>
    {hasNoteQuery(query) ? !invalid && results(searchNotes(notes, query, today)) : <p className="card muted">請選擇條件。</p>}
  </>;
}

function FilterRow({ label, options, selected, open, empty, find, toggle, onChange }: {
  label: string; options: Option[]; selected: string[]; open: boolean; empty: string; find?: FindOptions; toggle: () => void; onChange: (ids: string[]) => void;
}) {
  const [search, setSearch] = useState('');
  const needle = search.trim().toLocaleLowerCase();
  const found = find?.(search);
  const shown = found ? found.ids.flatMap((id) => options.find((option) => option.id === id) ?? [])
    : options.filter((option) => option.label.toLocaleLowerCase().includes(needle));
  const groups = [...new Set(shown.map((option) => option.group ?? ''))];
  return <div className="query-row">
    <div className="query-head">
      <button type="button" className="link query-toggle" aria-expanded={open} onClick={toggle}>{label} {open ? '▴' : '▾'}</button>
      {selected.map((id) => {
        const name = options.find((option) => option.id === id)?.label ?? `找不到的${label}`;
        return <button key={id} type="button" className="chip" aria-label={`移除${label}條件 ${name}`} onClick={() => onChange(selected.filter((item) => item !== id))}>{name} ×</button>;
      })}
    </div>
    {open && <div className="query-options">
      {(find || (options.length > 8 && !options[0].group)) && <input type="search" value={search} aria-label={`搜尋${label}`} placeholder={find ? '搜尋暱稱或姓名' : `搜尋${label}`}
        onChange={(event) => setSearch(event.target.value)} />}
      {!shown.length && <p className="muted small">{options.length ? '沒有符合的選項。' : empty}</p>}
      {groups.map((group) => <div key={group}>
        {group && <small className="muted">{group}</small>}
        <div className="chips">{shown.filter((option) => (option.group ?? '') === group).map((option) => {
          const active = selected.includes(option.id);
          return <button key={option.id} type="button" className={active ? 'active' : ''} aria-pressed={active}
            onClick={() => onChange(active ? selected.filter((id) => id !== option.id) : [...selected, option.id])}>{option.label}</button>;
        })}</div>
      </div>)}
      {found && <MorePeople count={found.more} />}
    </div>}
  </div>;
}
