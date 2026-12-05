import { useState } from 'react';
import type { ConditionLog, ConditionSnapshot, ConditionStore, HealthSnapshot } from '@life/db';
import { conditionGroupTime, newId, todayKey, toHHmm } from '@life/db';
import { ConditionFields, conditionTimeOn, draftCondition, type ConditionDraft } from '@life/ui/conditions';
import { TimeField } from '@life/ui/time-field';
import { RecordPersonField } from './RecordPeople';

export function ConditionEditor({ snapshot, people, date, current, run, busy, onDone }: {
  snapshot: ConditionSnapshot;
  people: HealthSnapshot['people'];
  date: string;
  current: ConditionLog[];
  run: (action: (store: ConditionStore) => Promise<void>) => Promise<boolean>;
  busy: boolean;
  onDone: () => void;
}) {
  const first = current[0];
  const [person, setPerson] = useState(first?.personId ?? null);
  const [group] = useState(() => first?.groupId ?? newId());
  const [time, setTime] = useState(first ? conditionGroupTime(first) : null);
  const [drafts, setDrafts] = useState<ConditionDraft[]>(() => current.map((row) => ({
    ...draftCondition(row), useGroupTime: row.time === (first ? conditionGroupTime(first) : null),
  })));
  const save = async () => {
    if (await run((store) => store.saveLogs(date, drafts, current, { personId: person, groupId: group, groupTime: time }))) onDone();
  };
  const remove = async () => {
    if (confirm('刪除這一筆身體狀況及其中的症狀？') && await run((store) => store.saveLogs(date, [], current))) onDone();
  };
  return <section className="card">
    <h2>{first ? '編輯身體狀況' : '新增身體狀況'}</h2>
    <p>{date}</p>
    <RecordPersonField people={people} value={person} onChange={setPerson} />
    <TimeField label="本次時間（選填）" value={time == null ? '' : toHHmm(time)} allowEmpty showNow={date === todayKey()} onChange={(value) => {
      const next = conditionTimeOn(date, value);
      setTime(next);
      setDrafts((rows) => rows.map((row) => row.useGroupTime ? { ...row, time: next } : row));
    }} />
    <ConditionFields snapshot={snapshot} app="health" personId={person} date={date} defaultTime={time} drafts={drafts} onChange={setDrafts} />
    <div className="sticky-form-actions">
      <button type="button" className="primary" disabled={busy || !drafts.length} onClick={() => void save()}>儲存</button>
      <button type="button" disabled={busy} onClick={onDone}>取消</button>
      {first && <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>刪除</button>}
    </div>
  </section>;
}
