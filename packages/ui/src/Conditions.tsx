import { useMemo, useState } from 'react';
import type { ConditionApp, ConditionItem, ConditionLog, ConditionLogDraft, ConditionSnapshot, ConditionStore } from '@life/db';
import { CONDITION_SEVERITIES, conditionCounts, conditionFlag, newId, todayKey, toHHmm } from '@life/db';
import { TimeField } from './TimeField';

export interface ConditionDraft extends ConditionLogDraft {
  key: string;
  useGroupTime?: boolean;
}

export const draftCondition = (row: ConditionLog): ConditionDraft => ({
  key: row.id, id: row.id, symptom: row.symptom, severity: row.severity, time: row.time,
  note: row.note, useBowelTime: row.useBowelTime,
});

export const conditionTimeOn = (date: string, time: string) => time ? new Date(`${date}T${time}`).getTime() : null;

export function ConditionFields({ snapshot, app, personId, date, drafts, onChange, defaultTime = null }: {
  snapshot: ConditionSnapshot;
  app: ConditionApp;
  personId: string | null;
  date: string;
  drafts: ConditionDraft[];
  onChange: (drafts: ConditionDraft[]) => void;
  defaultTime?: number | null;
}) {
  const [frequent, setFrequent] = useState(false);
  const [search, setSearch] = useState('');
  const counts = useMemo(() => conditionCounts(snapshot.logs, personId), [snapshot.logs, personId]);
  const items = snapshot.items.filter((item) => item[conditionFlag[app]] && !item.archived
    && item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, 'zh-Hant'));
  const groups = new Map<string, ConditionItem[]>();
  for (const item of items) {
    const category = item.category ?? '其他';
    const group = groups.get(category);
    if (group) group.push(item);
    else groups.set(category, [item]);
  }
  const categories = [...groups].sort(([a], [b]) => Number(a === '其他') - Number(b === '其他'));
  const add = (item: ConditionItem) => {
    const key = newId();
    onChange([...drafts, {
      key, newId: key, symptom: item.name, severity: null, note: null, time: defaultTime,
      useBowelTime: app === 'bowel', useGroupTime: app === 'health',
    }]);
  };
  const options = (rows: ConditionItem[]) => <div className="condition-options">{rows.map((item) => <div key={item.id}>
    <button type="button" onClick={() => add(item)}>{item.name}{frequent && <small> · {item.category ?? '其他'}</small>}</button>
    {item.note && <details><summary className="muted small">{item.name}的填寫參考</summary><p>{item.note}</p></details>}
  </div>)}</div>;
  return <div className="condition-fields">
    <div className="condition-toolbar">
      <label className="field">搜尋症狀<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      <label className="field">症狀排序<select value={frequent ? 'frequency' : 'default'} onChange={(event) => setFrequent(event.target.value === 'frequency')}><option value="default">預設排序</option><option value="frequency">常記優先</option></select></label>
    </div>
    {items.length === 0 ? <p className="muted small">沒有可選的症狀</p> : frequent
      ? options([...items].sort((a, b) => (counts.get(b.name) ?? 0) - (counts.get(a.name) ?? 0)))
      : categories.map(([category, rows], index) => <details key={category} open={index === 0 || !!search.trim()}>
        <summary>{category}</summary>{options(rows)}
      </details>)}
    {drafts.map((draft) => <ConditionDetail key={draft.key} draft={draft} date={date} defaultTime={defaultTime} bowel={app === 'bowel'}
      reference={snapshot.items.find((item) => item.name === draft.symptom)?.note}
      onChange={(patch) => onChange(drafts.map((row) => row.key === draft.key ? { ...row, ...patch } : row))}
      onRemove={() => onChange(drafts.filter((row) => row.key !== draft.key))} />)}
  </div>;
}

function ConditionDetail({ draft, date, defaultTime, bowel, reference, onChange, onRemove }: {
  draft: ConditionDraft;
  date: string;
  defaultTime: number | null;
  bowel: boolean;
  reference?: string | null;
  onChange: (patch: Partial<ConditionDraft>) => void;
  onRemove: () => void;
}) {
  return <div className="condition-detail">
    <div className="row"><strong className="grow">{draft.symptom}</strong><button type="button" className="link danger-text" onClick={onRemove} aria-label={`移除${draft.symptom}`}>移除</button></div>
    <label className="field">程度<select value={draft.severity ?? ''} onChange={(event) => onChange({ severity: (event.target.value || null) as ConditionDraft['severity'] })}><option value="">未填</option>{CONDITION_SEVERITIES.map((level) => <option key={level}>{level}</option>)}</select></label>
    <details>
      <summary>時間、備註與填寫參考{(draft.time != null || draft.note) ? '（已填）' : ''}</summary>
      <TimeField label="時間（選填）" allowEmpty showNow={date === todayKey()} value={draft.time == null ? '' : toHHmm(draft.time)}
        onChange={(value) => onChange({ time: conditionTimeOn(date, value), useBowelTime: false, useGroupTime: false })} />
      {bowel && <button type="button" className="link" onClick={() => onChange({ time: defaultTime, useBowelTime: true })}>使用如廁時間</button>}
      <label className="field">這次的備註（選填）<input value={draft.note ?? ''} onChange={(event) => onChange({ note: event.target.value })} /></label>
      {reference && <p className="muted small">填寫參考：{reference}</p>}
    </details>
  </div>;
}

export function ConditionList({ logs }: { logs: readonly ConditionLog[] }) {
  return <ul className="condition-readonly">{logs.map((log) => <li key={log.id}>
    <strong>{log.symptom}</strong>{log.severity && <span>{log.severity}</span>}{log.time != null && <span>{toHHmm(log.time)}</span>}{log.note && <span>{log.note}</span>}
  </li>)}</ul>;
}

type RunConditionAction = (action: (store: ConditionStore) => Promise<void>) => Promise<boolean>;

export function ConditionSettings({ items, app, run, busy }: {
  items: ConditionItem[];
  app: ConditionApp;
  run: RunConditionAction;
  busy: boolean;
}) {
  const flag = conditionFlag[app];
  const [editing, setEditing] = useState<string | null>(null);
  return <section className="card">
    <h2>身體狀況項目</h2>
    {items.map((item) => <div className="condition-settings-row" key={item.id}>
      {editing === item.id
        ? <ConditionItemForm item={item} busy={busy} cancel={() => setEditing(null)}
          save={async (name, detail) => { if (await run((store) => store.updateItem(item, { name, ...detail }))) setEditing(null); }} />
        : <div className="row">
          <label className="grow"><input type="checkbox" disabled={busy || item.archived} checked={item[flag]} onChange={(event) => {
            const checked = event.target.checked;
            void run((store) => store.updateItem(item, { [flag]: checked }));
          }} /> {item.name} · {item.category ?? '其他'}{item.archived ? '（已停用）' : ''}</label>
          <button type="button" className="link" onClick={() => setEditing(item.id)}>編輯</button>
          <button type="button" className="link" disabled={busy} onClick={() => void run((store) => store.updateItem(item, { archived: !item.archived }))}>{item.archived ? '啟用' : '停用'}</button>
        </div>}
    </div>)}
    {editing === 'new' ? <ConditionItemForm busy={busy} cancel={() => setEditing(null)}
      save={async (name, detail) => { if (await run((store) => store.addItem(name, detail))) setEditing(null); }} />
      : <button type="button" onClick={() => setEditing('new')}>新增症狀項目</button>}
  </section>;
}

function ConditionItemForm({ item, busy, save, cancel }: {
  item?: ConditionItem;
  busy: boolean;
  save: (name: string, detail: { category: string; note: string; sort?: number }) => Promise<void>;
  cancel: () => void;
}) {
  const [name, setName] = useState(item?.name ?? '');
  const [category, setCategory] = useState(item?.category ?? '');
  const [note, setNote] = useState(item?.note ?? '');
  const [sort, setSort] = useState(item ? String(item.sort) : '');
  return <div>
    <label className="field">症狀名稱<input value={name} onChange={(event) => setName(event.target.value)} /></label>
    <label className="field">分類<input value={category} onChange={(event) => setCategory(event.target.value)} /></label>
    <label className="field">填寫參考<textarea value={note} onChange={(event) => setNote(event.target.value)} /></label>
    <label className="field">排序<input type="number" value={sort} onChange={(event) => setSort(event.target.value)} /></label>
    <div className="row"><button type="button" className="primary" disabled={busy || !name.trim()} onClick={() => void save(name, { category, note, sort: sort.trim() ? Number(sort) : undefined })}>儲存</button>
    <button type="button" onClick={cancel}>取消</button></div>
  </div>;
}
