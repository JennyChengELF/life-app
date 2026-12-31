import { useState } from 'react';
import { PeopleFields } from '@life/ui/people-fields';
import { HEALTH_FAMILY_COLOR, type HealthPerson, type HealthSnapshot } from '@life/db';
import type { HealthApi } from '../useHealth';

export function RecordPersonField({ people, value, onChange, label = '記錄對象', includeInactive = false }: {
  people: HealthPerson[];
  value: string | null;
  onChange: (id: string | null) => void;
  label?: string;
  includeInactive?: boolean;
}) {
  return <label className="field">
    {label}
    <select value={value ?? ''} onChange={(event) => onChange(event.target.value || null)}>
      {people.filter((person) => includeInactive || person.enabled || person.id === value).map((person) => (
        <option key={person.id ?? ''} value={person.id ?? ''}>
          {person.name}{person.enabled ? '' : '（已停用）'}
        </option>
      ))}
    </select>
  </label>;
}

export function RecordPeopleSettings({ api, snap }: { api: HealthApi; snap: HealthSnapshot }) {
  const [selected, setSelected] = useState('');
  const [color, setColor] = useState(HEALTH_FAMILY_COLOR);
  const available = snap.availablePeople.filter(({ id }) => !snap.people.some((person) => person.id === id));
  const add = async () => {
    const person = available.find(({ id }) => id === selected);
    if (!person) return;
    const saved = await api.run((store) => store.saveRecordPerson({ ...person, color, enabled: true }).then(() => true));
    if (saved) {
      setSelected('');
      setColor(HEALTH_FAMILY_COLOR);
    }
  };
  return <section className="card">
    <h2>記錄對象</h2>
    <p className="muted small">從「綜合 → 人物」選擇要代記的人。停用後仍可以查閱舊紀錄。</p>
    <div className="health-people-list">
      {snap.people.map((person) => (
        <RecordPersonRow
          key={person.id ?? ''}
          api={api}
          person={person}
          canEnable={snap.availablePeople.some(({ id }) => id === person.id)}
        />
      ))}
    </div>
    {available.length > 0 && <div className="health-person-add">
      <PeopleFields label="從綜合人物加入" single busy={api.busy} selected={selected ? [selected] : []}
        people={available.map(({ id, name, fullName }) => ({ id, nickname: name, fullName, archived: false }))}
        onChange={([id]) => setSelected(id ?? '')} />
      <label className="field">日曆顏色
        <input type="color" value={color} onChange={(event) => setColor(event.target.value)} />
      </label>
      <button type="button" className="primary" onClick={add} disabled={!selected || api.busy}>加入</button>
    </div>}
  </section>;
}

function RecordPersonRow({ api, person, canEnable }: { api: HealthApi; person: HealthPerson; canEnable: boolean }) {
  const [draftColor, setDraftColor] = useState<string | null>(null);
  const save = async (next: HealthPerson) => {
    const saved = await api.run((store) => store.saveRecordPerson(next).then(() => true));
    if (saved) setDraftColor(null);
  };
  return <div className="health-person-row">
    <span className="health-person-dot" style={{ backgroundColor: person.color }} aria-hidden="true" />
    <strong>{person.name}</strong>
    {!person.enabled && <span className="small muted">已停用</span>}
    {draftColor === null ? <>
      <button type="button" onClick={() => setDraftColor(person.color)} disabled={api.busy}>改顏色</button>
      {person.id !== null && (person.enabled || canEnable) && <button type="button" disabled={api.busy} onClick={() => save({ ...person, enabled: !person.enabled })}>{person.enabled ? '停用' : '恢復'}</button>}
    </> : <>
      <input type="color" aria-label={`${person.name}的日曆顏色`} value={draftColor} onChange={(event) => setDraftColor(event.target.value)} />
      <div className="card-actions">
        <button type="button" className="primary" onClick={() => save({ ...person, color: draftColor })} disabled={api.busy}>儲存</button>
        <button type="button" onClick={() => setDraftColor(null)} disabled={api.busy}>取消</button>
      </div>
    </>}
  </div>;
}
