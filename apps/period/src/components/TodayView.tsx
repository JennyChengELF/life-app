import { useEffect, useState } from 'react';
import type { ConditionSnapshot, PeriodCycle, PeriodDay, PeriodSnapshot } from '@life/db';
import {
  cycleDifference,
  dateDiff,
  durationDifference,
  estimatedCycleEnd,
  PERIOD_CLOTS,
  PERIOD_COLORS,
  PERIOD_FLOWS,
  predictPeriod,
  todayKey,
} from '@life/db';
import { Icon } from '@life/ui/icon';
import { WeekDateStrip } from '@life/ui/week-date-strip';
import { ConditionFields, ConditionList, draftCondition, type ConditionDraft } from '@life/ui/conditions';
import type { PeriodApi } from '../usePeriod';
import { periodDateContext } from './DaySummary';

export function TodayView({ api, snap, conditions, date, setDate, goSettings, onDirtyChange, onDone }: { api: PeriodApi; snap: PeriodSnapshot; conditions: ConditionSnapshot; date: string; setDate: (d: string) => void; goSettings: () => void; onDirtyChange: (value: boolean) => void; onDone: () => void }) {
  const today = todayKey();
  const prediction = predictPeriod(snap);
  const { cycle: selectedCycle, predictionLabel } = periodDateContext(snap, date);
  const latest = snap.cycles[snap.cycles.length - 1] ?? null;
  const [editorDirty, setEditorDirty] = useState(false);
  const messages: string[] = [];
  if (prediction) {
    const until = dateDiff(today, prediction.nextStart);
    if (until === 0 && snap.settings.startDatePromptEnabled) messages.push('預計今天開始，是否已經來了？');
    else if (snap.settings.upcomingReminderEnabled && until >= 0 && until <= snap.settings.upcomingReminderDaysBefore) messages.push(until === 0 ? '預計今天開始' : `預計 ${until} 天後開始`);
    if (snap.settings.suppliesReminderEnabled && until >= 0 && until <= 3) messages.push('可以準備生理用品');
  }
  const cd = latest ? cycleDifference(snap.cycles, latest) : null;
  const dd = latest ? durationDifference(snap.cycles, latest) : null;
  if (cd) messages.push(`這次和你平常不同，時間比平均週期 ${cd.average} 天${cd.direction === 'longer' ? '長' : '短'} ${cd.difference} 天`);
  if (dd) messages.push(`這次和你平常不同，經期比平均 ${dd.average} 天${dd.direction === 'longer' ? '長' : '短'} ${dd.difference} 天`);

  let status = '非經期';
  if (selectedCycle) status = `經期第 ${dateDiff(selectedCycle.startDate, date) + 1} 天${selectedCycle.endDate ? '' : '・待確認結束日'}`;
  else if (predictionLabel) status = predictionLabel;
  else if (prediction) {
    const diff = dateDiff(date, prediction.nextStart);
    status = diff > 0 ? `預計 ${diff} 天後開始` : diff === 0 ? '預計今天開始' : `原預測 ${prediction.nextStart.replaceAll('-', '/')}，目前晚 ${Math.abs(diff)} 天`;
  }

  useEffect(() => onDirtyChange(editorDirty), [editorDirty, onDirtyChange]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!editorDirty) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [editorDirty]);

  const changeDate = (next: string) => {
    if (next === date) return;
    if (editorDirty && !confirm('這天的紀錄尚未儲存，確定要離開嗎？')) return;
    setDate(next);
  };
  return <>
    {messages.length > 0 && <div className="messages">{messages.map((m) => <div className="msg info" key={m}>{m}</div>)}</div>}
    <WeekDateStrip selected={date} setDate={changeDate} maxDate={today} />
    <section className="card status-card compact-status">
      <div className="status-label">{date.replaceAll('-', '/')} 狀態</div><div className="status-value">{status}</div>
      {!prediction && <button className="link" onClick={goSettings}>設定週期與經期天數</button>}
    </section>
    <PeriodControlCard api={api} date={date} cycle={selectedCycle} cycles={snap.cycles} settings={snap.settings} />
    <DailyDetails api={api} conditions={conditions} date={date} day={snap.days.find((x) => x.date === date) ?? null} onDirtyChange={setEditorDirty} onSaved={onDone} />
  </>;
}

function PeriodControlCard({ api, date, cycle, cycles, settings }: { api: PeriodApi; date: string; cycle: PeriodCycle | null; cycles: PeriodCycle[]; settings: PeriodSnapshot['settings'] }) {
  const [editing, setEditing] = useState(false);
  const [start, setStart] = useState(cycle?.startDate ?? date);
  const [end, setEnd] = useState(cycle?.endDate ?? '');
  const [note, setNote] = useState(cycle?.note ?? '');
  useEffect(() => {
    setEditing(false);
    setStart(cycle?.startDate ?? date);
    setEnd(cycle?.endDate ?? '');
    setNote(cycle?.note ?? '');
  }, [cycle?.id, cycle?.startDate, cycle?.endDate, cycle?.note, date]);

  const startPeriod = async () => {
    const ok = await api.run(async (p) => { await p.addCycle(date); return true; });
    if (ok) api.showToast(`已將 ${formatDate(date)} 設為經期開始日`);
  };
  const endPeriod = async () => {
    if (!cycle) return;
    const ok = await api.run(async (p) => { await p.updateCycle(cycle, { endDate: date }); return true; });
    if (ok) api.showToast(`已將 ${formatDate(date)} 設為經期最後一天`);
  };

  if (editing && cycle) return <section className="card cycle-card"><h2>修改正式經期</h2>
    <div className="two-cols"><label className="field">開始日<input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></label><label className="field">最後一天<input type="date" min={start} value={end} onChange={(e) => setEnd(e.target.value)} /></label></div>
    <label className="field">整次備註<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
    <div className="sticky-form-actions">
      <button className="primary" disabled={!start || (!!end && end < start) || api.busy} onClick={() => void api.run(async (p) => { await p.updateCycle(cycle, { startDate: start, endDate: end || null, note }); return true; }).then((ok) => ok && setEditing(false))}>儲存</button>
      <button onClick={() => setEditing(false)}>取消</button>
      <button className="danger" onClick={() => { if (confirm('刪除這次正式經期？每日出血與身體狀況會保留。')) void api.run((p) => p.deleteCycle(cycle)); }}>刪除這次經期</button>
    </div>
  </section>;

  const canStart = !cycle && date <= todayKey();
  const canEnd = !!cycle && !cycle.endDate && date >= cycle.startDate && date <= todayKey();
  return <section className="card period-control-card">
    <div className="section-title-row"><h2>經期</h2>{cycle && <button className="icon-btn subtle" aria-label="修改經期起訖" title="修改經期起訖" onClick={() => setEditing(true)}><Icon name="pencil" size={19} /></button>}</div>
    {canStart && <button className="period-state-btn start" disabled={api.busy} onClick={() => void startPeriod()}><span aria-hidden="true">▶</span>開始</button>}
    {canEnd && <button className="period-state-btn end" disabled={api.busy} onClick={() => void endPeriod()}><span aria-hidden="true">■</span>結束</button>}
    {cycle && !cycle.endDate && <p className="muted small estimated-end">預計結束：{formatDate(estimatedCycleEnd(cycles, settings, cycle))}（實際仍以你按「結束」的日期為準）</p>}
    {cycle?.endDate && <p className="period-range">{formatDate(cycle.startDate)} ～ {formatDate(cycle.endDate)}</p>}
    {!cycle && date > todayKey() && <p className="muted small">未來日期不能先設為經期開始。</p>}
  </section>;
}

function DailyDetails({ api, conditions, date, day, onDirtyChange, onSaved }: { api: PeriodApi; conditions: ConditionSnapshot; date: string; day: PeriodDay | null; onDirtyChange: (value: boolean) => void; onSaved: () => void }) {
  const dayLogs = conditions.logs.filter((x) => x.date === date && conditions.items.find((i) => i.name === x.symptom)?.showInPeriod);
  const currentLogs = dayLogs.filter((x) => !x.bowelId);
  const bowelLogs = dayLogs.filter((x) => x.bowelId);
  const bowelIds = [...new Set(bowelLogs.map((x) => x.bowelId!))];
  const bowelUrl = import.meta.env.DEV ? `http://${location.hostname}:5175/` : '../bowel/';
  const bowelParams = new URLSearchParams({ date, condition: '1' });
  if (new URLSearchParams(location.search).has('local')) bowelParams.set('local', '');
  const toDraft = () => currentLogs.map(draftCondition);
  const [flow, setFlow] = useState<PeriodDay['flow']>(day?.flow ?? null);
  const [colors, setColors] = useState<PeriodDay['colors']>(day?.colors ?? []);
  const [clotSize, setClot] = useState<PeriodDay['clotSize']>(day?.clotSize ?? null);
  const [note, setNote] = useState(day?.note ?? '');
  const [drafts, setDrafts] = useState<ConditionDraft[]>(toDraft);
  const [baseline, setBaseline] = useState(currentLogs);

  const reset = () => {
    setFlow(day?.flow ?? null);
    setColors(day?.colors ?? []);
    setClot(day?.clotSize ?? null);
    setNote(day?.note ?? '');
    setDrafts(toDraft());
    setBaseline(currentLogs);
  };
  useEffect(() => {
    reset();
  }, [date]);

  const originalDay = JSON.stringify({ flow: day?.flow ?? null, colors: day?.colors ?? [], clotSize: day?.clotSize ?? null, note: day?.note ?? '' });
  const editedDay = JSON.stringify({ flow, colors, clotSize, note });
  const originalConditions = JSON.stringify(baseline.map(draftCondition));
  const editedConditions = JSON.stringify(drafts);
  const dirty = originalDay !== editedDay || originalConditions !== editedConditions;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const toggleColor = (x: (typeof PERIOD_COLORS)[number]) => setColors(colors.includes(x) ? colors.filter((c) => c !== x) : [...colors, x]);
  const hasDayContent = !!flow || colors.length > 0 || !!clotSize || !!note.trim();
  const save = async () => {
    const ok = await api.run(async (p, c) => {
      if (originalDay !== editedDay) {
        if (hasDayContent) await p.saveDay(date, { flow, colors, clotSize, note }, day ?? undefined);
        else if (day) await p.deleteDay(day);
      }
      if (originalConditions !== editedConditions) await c.saveDayLogs(date, drafts, baseline);
      return true;
    });
    if (ok) {
      api.showToast('這天的紀錄已儲存');
      onSaved();
    }
  };
  const cancel = () => {
    if (dirty && !confirm('放棄尚未儲存的修改嗎？')) return;
    reset();
    onSaved();
  };

  return <div>
    <section className="card"><h2>這天的出血</h2>
      <Choice label="經血量" options={PERIOD_FLOWS} value={flow} setValue={setFlow} />
      <div className="field"><span>血色（可複選）</span><div className="choice">{PERIOD_COLORS.map((x) => <button key={x} className={colors.includes(x) ? 'active' : ''} onClick={() => toggleColor(x)}>{x}</button>)}</div></div>
      <Choice label="當日最大血塊" options={PERIOD_CLOTS} value={clotSize} setValue={setClot} />
    </section>
    <section className="card"><h2>備註</h2><label className="field">這天的備註（選填）<input value={note} onChange={(e) => setNote(e.target.value)} /></label></section>
    <section className="card"><h2>身體狀況</h2>
      {bowelIds.map((id) => <div className="condition-detail" key={id}>
        <ConditionList logs={bowelLogs.filter((log) => log.bowelId === id)} />
        <a href={`${bowelUrl}?${bowelParams}#edit/bowel/${encodeURIComponent(id)}`} target="_blank" rel="noreferrer">到廁所大事編輯</a>
      </div>)}
      <ConditionFields snapshot={conditions} app="period" personId={null} date={date} drafts={drafts} onChange={setDrafts} />
    </section>
    <div className="sticky-form-actions">
      <button className="primary" disabled={!dirty || api.busy} onClick={() => void save()}>{api.busy ? '儲存中…' : '儲存這天的紀錄'}</button>
      <button onClick={cancel}>取消</button>
      {dirty && <span className="muted small">尚未儲存</span>}
    </div>
  </div>;
}

function Choice<T extends string>({ label, options, value, setValue }: { label: string; options: readonly T[]; value: T | null; setValue: (v: T | null) => void }) {
  return <div className="field"><span>{label}</span><div className="choice">{options.map((x) => <button key={x} className={value === x ? 'active' : ''} onClick={() => setValue(value === x ? null : x)}>{x}</button>)}</div></div>;
}

const formatDate = (date: string) => date.replaceAll('-', '/');
