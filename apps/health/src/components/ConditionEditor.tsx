import { useState } from 'react';
import type { ConditionLog, ConditionSnapshot, ConditionStore, HealthSnapshot } from '@life/db';
import { conditionGroupTime, newId, todayKey, toHHmm } from '@life/db';
import { ConditionFields, conditionTimeOn, draftCondition } from '@life/ui/conditions';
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
  const originalTime = first ? conditionGroupTime(first) : null;
  const [time, setTime] = useState(originalTime);
  const [drafts, setDrafts] = useState(() => current.map(draftCondition));
  const save = async () => {
    // （2026-12-05 使用者決定：新症狀沿用本次時間；只改備註等內容時保留舊的個別時間。）
    const timedDrafts = drafts.map((row) => !row.id || time !== originalTime ? { ...row, time } : row);
    if (await run((store) => store.saveLogs(date, timedDrafts, current, { personId: person, groupId: group, groupTime: time }))) onDone();
  };
  const remove = async () => {
    if (confirm('刪除這一筆身體狀況及其中的症狀？') && await run((store) => store.saveLogs(date, [], current))) onDone();
  };
  return <section className="card">
    <h2>{first ? '編輯身體狀況' : '新增身體狀況'}</h2>
    <p>{date}</p>
    <RecordPersonField people={people} value={person} onChange={setPerson} />
    <TimeField label="本次時間（選填）" value={time == null ? '' : toHHmm(time)} allowEmpty showNow={date === todayKey()} onChange={(value) => setTime(conditionTimeOn(date, value))} />
    <ConditionFields snapshot={snapshot} app="health" personId={person} date={date} defaultTime={time} drafts={drafts} onChange={setDrafts} />
    <div className="sticky-form-actions">
      <button type="button" className="primary" disabled={busy || !drafts.length} onClick={() => void save()}>儲存</button>
      <button type="button" disabled={busy} onClick={onDone}>取消</button>
      {first && <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>刪除</button>}
    </div>
  </section>;
}
