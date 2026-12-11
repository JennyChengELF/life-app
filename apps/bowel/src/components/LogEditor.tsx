import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { BowelInput, BowelLog, BowelType, SingleField } from '@life/db';
import { BOWEL_TYPES, bowelNoSpecialObservation, judgeBowel, legacyBowelObservationNames, parseDateTimeText, SINGLE_FIELDS, toDateKey, toInputDateTime, typeLabel } from '@life/db';
import type { BowelApi } from '../useBowel';
import { COLOR_SWATCH, TypeIcon } from './icons';
import { DateTimeField } from '@life/ui/date-time-field';
import { ConditionFields, conditionTimeOn, draftCondition } from '@life/ui/conditions';
import { toHHmm } from '@life/db';

type Patch = Partial<BowelInput> & { time?: number };

/** 「更多」裡的單選欄位（排出時）；沒排出只有感受、順暢度（2026-11-18 確認） */
const MORE_PASSED: SingleField[] = ['afterFeeling', 'ease', 'urgency', 'duration', 'smellLevel', 'smellType'];
const MORE_NOT_PASSED: SingleField[] = ['afterFeeling', 'ease'];

/**
 * 一筆紀錄的詳細欄位：每點一個選項就自動存（2026-11-18 確認）。
 * 剛新增、還沒寫進試算表的（rowNumber < 0）先記在 pending，寫好後一起存。
 */
export function LogEditor(props: { api: BowelApi; log: BowelLog; onClose: () => void; onMoved: (date: string) => void }) {
  const { api, log } = props;
  const [d, setD] = useState<BowelLog>(log);
  const [time, setTime] = useState(toInputDateTime(log.time));
  const [note, setNote] = useState(log.note ?? '');
  const [conditionEdits, setConditionEdits] = useState<{
    original: NonNullable<BowelApi['conditions']>['logs'];
    drafts: ReturnType<typeof draftCondition>[];
  } | null>(null);
  const originalConditions = conditionEdits?.original ?? api.conditions?.logs.filter((row) => row.bowelId === log.id) ?? [];
  const conditionDrafts = conditionEdits?.drafts ?? originalConditions.map(draftCondition);
  const legacy = legacyBowelObservationNames(d.symptoms);
  const legacyOnly = legacy.filter((name) => !conditionDrafts.some((row) => row.symptom === name));
  const linkedSymptoms = conditionDrafts.map((row) => row.symptom);
  const noSpecialObservation = bowelNoSpecialObservation({ ...d, linkedSymptoms });
  const filledDetails = d.passed ? MORE_PASSED.filter((k) => d[k] != null).length + Number(!!note.trim()) : 0;
  const filledMore = filledDetails + Number(!!api.conditions && (noSpecialObservation || linkedSymptoms.length > 0 || legacy.length > 0));
  const [more, setMore] = useState(false);
  const moreId = useId();
  const latest = useRef(log);
  latest.current = log;
  const pending = useRef<Patch>({});
  const movedTime = useRef<number | null>(null);

  const write = (patch: Patch) =>
    api.run(
      async (s, conditions) => {
        await s.updateLog(latest.current, patch);
        if (patch.time !== undefined) await conditions.moveBowelLogs(log.id, patch.time);
      },
      (s) => ({ ...s, logs: s.logs.map((l) => (l.id === log.id ? { ...l, ...patch, ...(patch.time ? { date: toDateKey(patch.time) } : {}) } : l)) }),
    );

  // 新增的那一筆寫進試算表後，把等著的修改存進去
  useEffect(() => {
    if (log.rowNumber < 0 || !Object.keys(pending.current).length) return;
    const p = pending.current;
    pending.current = {};
    write(p);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [log.rowNumber]);

  const commit = (patch: Patch) => {
    const selected = patch.types;
    const full: Patch = selected
      ? selected.length
        ? { ...patch, passed: true }
        : { ...patch, passed: false, amount: null, color: null }
      : patch.passed === false
        ? { ...patch, types: [], amount: null, color: null }
        : patch;
    setD((x) => ({ ...x, ...full, ...(full.time === undefined ? {} : { date: toDateKey(full.time) }) }));
    if (latest.current.rowNumber < 0) pending.current = { ...pending.current, ...full };
    else write(full);
  };

  const toggleType = (t: BowelType) => {
    let next: BowelType[];
    if (d.types.includes(t)) next = d.types.filter((x) => x !== t);
    else if (t === '未觀察') next = ['未觀察'];
    else next = [...d.types.filter((x) => x !== '未觀察'), t];
    commit({ types: next });
  };
  const single = (k: SingleField) => (
    <Field key={k} label={SINGLE_FIELDS[k].label}>
      <Chips
        options={SINGLE_FIELDS[k].options}
        isOn={(o) => d[k] === o}
        onTap={(o) => commit({ [k]: d[k] === o ? null : o } as Patch)}
        swatch={k === 'color' ? (o) => COLOR_SWATCH[o] : undefined}
      />
    </Field>
  );

  const saveTime = (v: string) => {
    setTime(v);
    const ms = parseDateTimeText(v.replace('T', ' '));
    if (ms == null || ms === d.time) return;
    if (ms > Date.now() + 5 * 60000) return api.showToast({ kind: 'error', text: '時間不能是未來' });
    movedTime.current = ms;
    if (conditionEdits) {
      const date = toDateKey(ms);
      setConditionEdits({ ...conditionEdits, drafts: conditionDrafts.map((draft) => ({
        ...draft, time: draft.useBowelTime ? ms : draft.time == null ? null : conditionTimeOn(date, toHHmm(draft.time)),
      })) });
    }
    commit({ time: ms });
    if (toDateKey(ms) !== toDateKey(d.time)) props.onMoved(toDateKey(ms));
  };
  const saveNote = () => {
    const n = note.trim() || null;
    if (n !== (d.note ?? null)) commit({ note: n });
  };
  const close = async () => {
    const ok = await api.run(async (store, conditions) => {
      const n = note.trim() || null;
      if (n !== (latest.current.note ?? null)) await store.updateLog(latest.current, { note: n });
      if (movedTime.current !== null) {
        if (latest.current.time !== movedTime.current) await store.updateLog(latest.current, { time: movedTime.current });
        await conditions.moveBowelLogs(log.id, movedTime.current);
      }
      if (conditionEdits) {
        // （2026-12-05 使用者決定：新項目只用上方的如廁時間；保留舊的自訂時刻。）
        const timedDrafts = conditionDrafts.map((row) => !row.id ? { ...row, time: d.time, useBowelTime: true } : row);
        await conditions.saveLogs(d.date, timedDrafts, originalConditions, { bowelId: log.id, personId: null });
        if (timedDrafts.length && bowelNoSpecialObservation({ ...d, linkedSymptoms: [] })) {
          await store.updateLog(latest.current, { noSpecialObservation: false });
        }
      }
      return true;
    });
    if (ok) props.onClose();
  };
  const remove = async () => {
    if (!confirm('確定要刪除這筆紀錄嗎？')) return;
    const ok = await api.run(async (s, conditions) => {
      await conditions.deleteBowelLogs(log.id);
      await s.deleteLog(latest.current);
      return true;
    });
    if (ok) props.onClose();
  };

  const judge = judgeBowel({ ...d, linkedSymptoms });
  const saving = api.busy || log.rowNumber < 0;
  const noteField = (
    <label className="field">
      備註
      <input type="text" value={note} onChange={(e) => setNote(e.target.value)}
        onBlur={(event) => { if (!event.relatedTarget?.closest('.sticky-form-actions, .bowel-delete-action')) saveNote(); }} maxLength={200} />
    </label>
  );

  return (
    <div className="editor bowel-editor">
      <div className="ed-head">
        <DateTimeField value={time} onChange={saveTime} label="排便日期" maxDate={toDateKey(Date.now())} />
        <span className="ed-kind">{d.passed ? '💩 有排出' : '尚未選型態（沒排出）'}</span>
        {judge && <span className={`lv ${judge.level}`}>{judge.label}</span>}
      </div>
      {judge?.seeDoctor && <p className="msg warn small">⚠️ {judge.reasons.join('、')}：建議就醫檢查</p>}

      <Field label="型態（可複選；沒選＝沒排出）">
        <div className="choice types">
          {BOWEL_TYPES.map((t) => (
            <button key={t} role="checkbox" aria-checked={d.types.includes(t)} className={d.types.includes(t) ? 'active' : ''} onClick={() => toggleType(t)}>
              <TypeIcon type={t} />
              {typeLabel(t)}
            </button>
          ))}
        </div>
      </Field>

      {d.passed ? <>{single('amount')}{single('color')}</> : <>{MORE_NOT_PASSED.map(single)}{noteField}</>}

      {/* （2026-12-11 使用者決定：新增與編輯的當次身體狀況收在表單內的「更多」。） */}
      {(d.passed || api.conditions) && <>
        <button type="button" className="link more-btn" onClick={() => setMore(!more)} aria-expanded={more} aria-controls={moreId}>
          {more ? '收起 ▴' : `更多${filledMore ? `（已填 ${filledMore} 項）` : ''} ▾`}
        </button>
        <div id={moreId} hidden={!more}>
          {d.passed && <>{MORE_PASSED.map(single)}{noteField}</>}
          {api.conditions && <section className="card"><h2>當次身體狀況</h2>
            <div className="choice"><button type="button" className={noSpecialObservation ? 'active' : ''}
              aria-pressed={noSpecialObservation} disabled={!!linkedSymptoms.length || !!legacy.length}
              onClick={() => commit({ noSpecialObservation: !noSpecialObservation })}>無特殊狀況</button></div>
            {legacyOnly.length > 0 && <p className="muted small">舊紀錄：{legacyOnly.join('、')}</p>}
            <ConditionFields snapshot={api.conditions} app="bowel" personId={null} date={d.date} defaultTime={d.time}
              drafts={conditionDrafts} onChange={(drafts) => setConditionEdits({ original: originalConditions, drafts })} />
          </section>}
        </div>
      </>}
      <div className="card-actions bowel-delete-action">
        <button type="button" className="danger" onClick={remove} disabled={saving}>刪除紀錄</button>
      </div>
      <div className="sticky-form-actions">
        <button type="button" className="primary" disabled={saving} onClick={() => void close()}>完成</button>
        {/* （2026-12-11 使用者決定：取消與刪除分開。取消離開表單，保留已自動儲存的紀錄。） */}
        <button type="button" disabled={saving} onClick={props.onClose} aria-describedby="bowel-cancel-help">取消</button>
        {saving && <span className="muted small" role="status">儲存中⋯⋯</span>}
        <p id="bowel-cancel-help" className="field-help bowel-cancel-help">取消只捨棄尚未儲存的修改。已自動儲存的紀錄會保留。</p>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      {label}
      {children}
    </div>
  );
}

function Chips<T extends string>(props: { options: readonly T[]; isOn: (o: T) => boolean; onTap: (o: T) => void; swatch?: (o: T) => string | undefined }) {
  return (
    <div className="choice">
      {props.options.map((o) => {
        const sw = props.swatch?.(o);
        return (
          <button key={o} aria-pressed={props.isOn(o)} className={props.isOn(o) ? 'active' : ''} onClick={() => props.onTap(o)}>
            {sw && <i className="swatch" style={{ background: sw }} />}
            {o}
          </button>
        );
      })}
    </div>
  );
}
