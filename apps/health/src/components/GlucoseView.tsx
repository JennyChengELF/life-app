import { useState } from 'react';
import type { BloodGlucose, GlucoseMeal, GlucoseTiming, HealthSnapshot, Judge, LabQualifier } from '@life/db';
import { GLUCOSE_MEALS, GLUCOSE_TIMINGS, glucoseAttentionReasons, guessTiming, HBA1C_CODE, judgeGlucose, judgeLab, fastingLabResults, formatLabValue, startOfDay } from '@life/db';
import type { HealthApi } from '../useHealth';
import type { Nav, VitalForm } from '../App';
import { fmtDateTime, parseNum } from '../format';
import { TrendChart } from './TrendChart';
import { AttentionReasons, Badge, Choice, NumField, useTimeInput, VitalFormShell } from './vital';
import { StatsPeriodHeading, useStatsPeriod } from './StatsPeriod';

type GlucoseDisplay = BloodGlucose & { lab?: { reportId: string; place: string; judge: Judge | null; qualifier?: LabQualifier | null; unit: string } };
function glucoseWithReports(snap: HealthSnapshot): GlucoseDisplay[] {
  const labRows: GlucoseDisplay[] = fastingLabResults(snap.labItems, snap.labReports, snap.labResults).map(({ result, item, report, date, judge }) => ({
    id: `lab-${result.id}`, rowNumber: result.rowNumber, date, time: startOfDay(date) + 12 * 3600e3, note: result.note, personId: report.personId ?? null,
    timing: '空腹', meal: null, mgdl: result.value!, lab: { reportId: report.id, place: report.place ?? '', judge, qualifier: result.qualifier, unit: item.unit },
  }));
  return [...snap.glucose, ...labRows].sort((a, b) => a.time - b.time);
}

export function GlucoseView({ api, snap, nav, form }: { api: HealthApi; snap: HealthSnapshot; nav: Nav; form: VitalForm | null }) {
  const combined = glucoseWithReports(snap);
  const used = GLUCOSE_TIMINGS.filter((t) => combined.some((x) => x.timing === t));
  // 預設看最常量的時機（不同時機的標準不同，混在一起的趨勢圖看不出東西）
  const [timing, setTiming] = useState<GlucoseTiming | '全部'>(() => {
    const count = (t: GlucoseTiming) => combined.filter((x) => x.timing === t).length;
    return [...used].sort((a, b) => count(b) - count(a))[0] ?? '全部';
  });
  const [mealFilter, setMealFilter] = useState<GlucoseMeal | '全部' | '未指定'>('全部');
  const [selected, setSelected] = useState<BloodGlucose | null>(null);
  if (form) return <GlucoseForm api={api} nav={nav} rec={form.rec as BloodGlucose | null} initialTime={form.initialTime} />;
  if (selected) return <section className="card"><button type="button" className="link" onClick={() => setSelected(null)}>返回血糖統計</button><h2>血糖詳細內容</h2><p className="big-num">{selected.mgdl} <small>mg/dL</small></p><p>{selected.timing}{(selected.timing === '飯前' || selected.timing === '飯後2小時') && `・${selected.meal ?? '未指定'}`}</p><p className="muted">{fmtDateTime(selected.time)}</p><AttentionReasons reasons={glucoseAttentionReasons(selected.timing, selected.mgdl)} />{selected.note && <p>備註：{selected.note}</p>}<button type="button" className="primary" onClick={() => nav.vital('glucose', { rec: selected }, 'stats')}>編輯</button></section>;
  const timingList = timing === '全部' ? combined : combined.filter((x) => x.timing === timing);
  const list = mealFilter === '全部' || (timing !== '飯前' && timing !== '飯後2小時') ? timingList : timingList.filter((item) => mealFilter === '未指定' ? item.meal == null : item.meal === mealFilter);
  return (
    <div className="vital">
      <Hba1cCard snap={snap} nav={nav} />
      {combined.length === 0 ? (
        <p className="muted center-text">還沒有血糖紀錄</p>
      ) : (
        <>
          {used.length > 1 && (
            <div className="chips">
              {(['全部', ...used] as const).map((t) => (
                <button key={t} className={timing === t ? 'active' : ''} onClick={() => setTiming(t)}>
                  {t}
                </button>
              ))}
            </div>
          )}
          {(timing === '飯前' || timing === '飯後2小時') && <div className="chips">{(['全部', ...GLUCOSE_MEALS, '未指定'] as const).map((meal) => <button key={meal} className={mealFilter === meal ? 'active' : ''} onClick={() => setMealFilter(meal)}>{meal === '全部' ? '全部餐別' : meal}</button>)}</div>}
          <GlucoseTrend list={list} mixed={timing === '全部' && used.length > 1} />
          <GlucoseHistory list={list} onPick={(record) => record.lab ? nav.lab({ mode: 'detail', id: record.lab.reportId }, 'glucose') : setSelected(record)} />
        </>
      )}
    </div>
  );
}

function GlucoseTrend({ list, mixed }: { list: GlucoseDisplay[]; mixed: boolean }) {
  const period = useStatsPeriod(90);
  const pts = list.filter((x) => period.contains(x.time) && (!x.lab || x.lab.unit.trim().toLowerCase() === 'mg/dl')).map((x) => ({ time: x.time, value: x.mgdl, source: x.lab ? 'lab' as const : undefined, qualifier: x.lab?.qualifier }));
  return (
    <section className="card">
      <StatsPeriodHeading period={period} />
      {mixed ? (
        <p className="muted small">不同測量時機的標準不一樣，點上面的時機分開看趨勢。</p>
      ) : (
        <><TrendChart points={pts} unit="mg/dL" format={(v) => String(Math.round(v))} dateRange={period.range} />
          {list.some((record) => record.lab && record.lab.unit.trim().toLowerCase() !== 'mg/dl') && <p className="muted small">健檢中其他單位的血糖結果顯示於清單。</p>}</>
      )}
    </section>
  );
}

function GlucoseHistory({ list, onPick }: { list: GlucoseDisplay[]; onPick: (record: GlucoseDisplay) => void }) {
  const [limit, setLimit] = useState(30);
  const [attentionOnly, setAttentionOnly] = useState(false);
  const allRows = [...list].reverse();
  const rows = attentionOnly ? allRows.filter((x) => x.lab ? x.lab.judge?.level === 'bad' || x.lab.judge?.level === 'warn' : glucoseAttentionReasons(x.timing, x.mgdl).length > 0) : allRows;
  return (
    <section className="card">
      <div className="chart-head">
        <h2>紀錄</h2>
        <div className="seg">
          <button className={!attentionOnly ? 'active' : ''} onClick={() => { setAttentionOnly(false); setLimit(30); }}>全部</button>
          <button className={attentionOnly ? 'active' : ''} onClick={() => { setAttentionOnly(true); setLimit(30); }}>只看需注意</button>
        </div>
      </div>
      {rows.length === 0 ? <p className="muted center-text">沒有需要注意的血糖紀錄</p> : <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>時間</th>
              <th>時機</th>
              <th>
                血糖 <small>mg/dL</small>
              </th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((x) => (
              <tr key={x.id} onClick={() => onPick(x)} title="點一下看詳細內容">
                <td className="nowrap">
                  {x.lab ? x.date : fmtDateTime(x.time)}
                  {x.note && ' 📝'}
                </td>
                <td className="num">{x.timing}{x.lab && <small className="muted"> ・ 健檢{x.lab.place && `・${x.lab.place}`}</small>}{(x.timing === '飯前' || x.timing === '飯後2小時') && <small className="muted"> · {x.meal ?? '未指定'}</small>}</td>
                <td className="num">{x.lab?.qualifier ?? ''}{x.mgdl}{x.lab && x.lab.unit.toLowerCase() !== 'mg/dl' && <small> {x.lab.unit || '單位待補'}</small>}</td>
                <td className="num">
                  <Badge judge={x.lab ? x.lab.judge : judgeGlucose(x.timing, x.mgdl)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
      {rows.length > limit && (
        <button className="link" onClick={() => setLimit(limit + 50)}>
          顯示更多（還有 {rows.length - limit} 筆）
        </button>
      )}
    </section>
  );
}

const STANDARD: Record<GlucoseTiming, string> = {
  空腹: '70–99 正常、100–125 偏高、126 以上高',
  飯前: '70–99 正常、100–125 偏高、126 以上高',
  飯後2小時: '低於 140 正常、140–199 偏高、200 以上高',
  睡前: '200 以上高',
  隨機: '200 以上高',
};

const guessMeal = (time: number): GlucoseMeal => {
  const hour = new Date(time).getHours();
  return hour < 11 ? '早餐' : hour < 16 ? '午餐' : '晚餐';
};

function GlucoseForm({ api, nav, rec, initialTime }: { api: HealthApi; nav: Nav; rec: BloodGlucose | null; initialTime?: number }) {
  const [personId, setPersonId] = useState(rec?.personId ?? null);
  const [time, setTimeRaw] = useTimeInput(rec?.time ?? initialTime);
  const [note, setNote] = useState(rec?.note ?? '');
  const [mgdl, setMgdl] = useState(rec ? String(rec.mgdl) : '');
  const [timing, setTiming] = useState<GlucoseTiming>(rec?.timing ?? guessTiming(Date.now()));
  const [meal, setMeal] = useState<GlucoseMeal | null>(rec?.meal ?? guessMeal(rec?.time ?? initialTime ?? Date.now()));
  const [mealPicked, setMealPicked] = useState(!!rec);
  /** 使用者自己選過時機後，改時間就不再自動猜 */
  const [picked, setPicked] = useState(!!rec);
  const setTime = (t: string) => {
    setTimeRaw(t);
    const ms = new Date(t).getTime();
    if (!picked && Number.isFinite(ms)) setTiming(guessTiming(ms));
    if (!mealPicked && Number.isFinite(ms)) setMeal(guessMeal(ms));
  };
  const v = parseNum(mgdl);
  const judge = v != null && v > 0 ? judgeGlucose(timing, v) : null;
  const reasons = v != null && v > 0 ? glucoseAttentionReasons(timing, v) : [];

  return (
    <div className="body-form">
      <VitalFormShell
        personId={personId}
        setPersonId={setPersonId}
        title={rec ? '修改血糖' : '記一筆血糖'}
        api={api}
        editing={!!rec}
        time={time}
        setTime={setTime}
        note={note}
        setNote={setNote}
        onClose={nav.closeForm}
        onSave={async (ms, n) => {
          const input = { timing, meal, mgdl: parseNum(mgdl) ?? NaN };
          const ok = await api.run((st) => (rec ? st.updateGlucose(rec, input, ms, n, personId) : st.addGlucose(input, ms, n, personId)).then(() => true));
          if (ok) api.showToast({ kind: 'info', text: rec ? '已修改' : `已記錄血糖 ${input.mgdl}（${timing}${meal ? `・${meal}` : ''}）` });
          return !!ok;
        }}
        onDelete={async () => !!(await api.run((st) => st.deleteVital('healthBloodGlucose', rec!).then(() => true)))}
      >
        <div className="field">
          測量時機
          <Choice
            options={GLUCOSE_TIMINGS}
            value={timing}
            onChange={(t) => {
              setTiming(t);
              setPicked(true);
            }}
          />
          {!picked && <span className="field-help">依時間自動選的，不對可以改</span>}
        </div>
        {(timing === '飯前' || timing === '飯後2小時') && (
          <div className="field">
            哪一餐（可不選）
            <Choice options={GLUCOSE_MEALS} value={meal} onChange={(value) => { setMeal(value); setMealPicked(true); }} />
            {meal && <button type="button" className="link" onClick={() => { setMeal(null); setMealPicked(true); }}>清除餐別</button>}
          </div>
        )}
        <NumField label="血糖" unit="mg/dL" value={mgdl} onChange={setMgdl} autoFocus={!rec} hint={judge && <Badge judge={judge} />} />
        <AttentionReasons reasons={reasons} />
      </VitalFormShell>
      <p className="muted small">
        {timing}的標準：{STANDARD[timing]}；任何時機低於 70 偏低、低於 54 低血糖。
      </p>
    </div>
  );
}

/** 最近一次的糖化血色素（存在健檢報告裡）；點了看那份報告 */
function Hba1cCard({ snap, nav }: { snap: HealthSnapshot; nav: Nav }) {
  const item = snap.labItems.find((i) => i.code === HBA1C_CODE);
  if (!item) return null;
  const dateOf = (r: (typeof snap.labResults)[number]) => r.date ?? snap.labReports.find((x) => x.id === r.reportId)?.date ?? '';
  const list = snap.labResults.filter((r) => r.item === item.name && r.value != null).sort((a, b) => dateOf(a).localeCompare(dateOf(b)));
  const last = list[list.length - 1];
  if (!last) return null;
  const prev = list[list.length - 2];
  return (
    <section className="card sum-card" onClick={() => nav.lab({ mode: 'detail', id: last.reportId }, 'glucose')}>
      <div className="sum-head">
        <h2>糖化血色素 HbA1c</h2>
        <span className="muted small">{dateOf(last).replace(/-/g, '/')}</span>
      </div>
      <div className="big-num">
        {formatLabValue(last)} <small>%{prev?.value != null && ` · 上次 ${formatLabValue(prev)}`}</small> <Badge judge={judgeLab(last, item)} />
      </div>
    </section>
  );
}
