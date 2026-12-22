import { useEffect, useState } from 'react';
import type { BodyFieldKey, BodyMeasurement, BodyTrendPeriod, HealthSnapshot, PeriodCycle } from '@life/db';
import { BODY_TIMINGS, bodyField, bodyTrendAverages, bodyValue, previousBodyValue } from '@life/db';
import type { HealthApi } from '../useHealth';
import { fieldLabel, fmt, fmtDateTime } from '../format';
import { TrendChart } from './TrendChart';
import { RecordHistory } from './RecordHistory';
import { StatsPeriodHeading, useStatsPeriod } from './StatsPeriod';

/** 身體分頁：最新數值、趨勢、紀錄 */
export function BodyTab({ api, snap, showPersonalPeriods, onEdit }: {
  api: HealthApi; snap: HealthSnapshot; showPersonalPeriods: boolean; onEdit: (record: BodyMeasurement) => void;
}) {
  const fields = snap.settings.bodyFields;
  const latest = BODY_TIMINGS.map((timing) => [...snap.body].reverse().find((item) => item.timing === timing) ?? null).filter((item): item is BodyMeasurement => !!item);

  return (
    <div className="body-tab">
      {latest.length ? (
        <>
          <LatestCard snap={snap} latest={latest} fields={fields} />
          <TrendCard snap={snap} fields={fields} onEdit={onEdit} loadPeriodCycles={showPersonalPeriods ? api.loadPeriodCycles : undefined} />
        </>
      ) : (
        <p className="muted center-text">還沒有身體量測紀錄</p>
      )}
      {api.busy && <p className="muted small center-text">更新中⋯⋯</p>}
    </div>
  );
}

function LatestCard({ snap, latest, fields }: { snap: HealthSnapshot; latest: BodyMeasurement[]; fields: BodyFieldKey[] }) {
  return (
    <section className="card">
      <h2>各時段最近一次</h2>
      {latest.map((measurement) => <div key={measurement.id} className="latest-timing"><div className="sum-head"><b>{measurement.timing}</b><span className="muted small">{fmtDateTime(measurement.time)}</span></div><div className="stat-grid">{fields.map((k) => {
        const v = bodyValue(measurement, k, snap);
        const prev = v == null ? null : previousBodyValue(snap, measurement, k);
        const diff = v != null && prev != null ? Number((v - prev).toFixed(bodyField(k).decimals)) : null;
        return <div key={k} className="stat-tile"><div className="stat-label">{fieldLabel(k)}</div><div className="stat-value">{fmt(k, v)}{bodyField(k).unit && v != null && <small> {bodyField(k).unit}</small>}</div><div className="stat-diff">{v != null && prev == null ? `第一次${measurement.timing}紀錄` : diff == null ? '' : diff === 0 ? '持平' : `${diff > 0 ? '▲' : '▼'} ${Math.abs(diff).toFixed(bodyField(k).decimals)}`}</div></div>;
      })}</div></div>)}
    </section>
  );
}

function TrendCard({ snap, fields, onEdit, loadPeriodCycles }: {
  snap: HealthSnapshot; fields: BodyFieldKey[]; onEdit: (record: BodyMeasurement) => void; loadPeriodCycles?: HealthApi['loadPeriodCycles'];
}) {
  const [key, setKey] = useState<BodyFieldKey>(fields[0] ?? 'kg');
  const period = useStatsPeriod(90);
  const [mode, setMode] = useState<'record' | BodyTrendPeriod>('record');
  const [periods, setPeriods] = useState<PeriodCycle[]>([]);
  const [periodsUnavailable, setPeriodsUnavailable] = useState(false);
  const k = fields.includes(key) ? key : 'kg';
  const showPeriods = k === 'kg' && !!loadPeriodCycles;
  useEffect(() => {
    if (!showPeriods || !loadPeriodCycles) return;
    let active = true;
    void loadPeriodCycles().then((cycles) => {
      if (!active) return;
      setPeriods(cycles);
      setPeriodsUnavailable(false);
    }).catch(() => {
      if (!active) return;
      setPeriods([]);
      setPeriodsUnavailable(true);
    });
    return () => { active = false; };
  }, [showPeriods, loadPeriodCycles, snap.loadedAt]);
  const records = snap.body.filter((record) => period.contains(record.time));
  const source = snap.body
    .map((m) => ({ time: m.time, date: m.date, timing: m.timing, value: bodyValue(m, k, snap), labReportId: m.labReportId }))
    .filter((p): p is typeof p & { value: number } => p.value != null);
  const visibleSource = source.filter((point) => period.contains(point.time));
  const averages = mode === 'record' ? [] : bodyTrendAverages(visibleSource, mode);
  const series = BODY_TIMINGS.map((timing) => ({
    label: timing,
    points: mode === 'record'
      ? visibleSource.filter((p) => p.timing === timing).map((p) => ({ time: p.time, value: p.value, source: p.labReportId ? 'lab' as const : undefined }))
      : averages.filter((p) => p.timing === timing).map((p) => {
        const start = period.range && p.startDate < period.range.startDate ? period.range.startDate : p.startDate;
        const end = period.range && p.endDate > period.range.endDate ? period.range.endDate : p.endDate;
        return {
          time: Math.max(p.time, period.range?.start ?? -Infinity),
          value: p.value,
          label: mode === 'week'
            ? `${shortDate(start)}～${shortDate(end)}（${p.days} 天）`
            : `${p.startDate.slice(0, 7).replace('-', '/')}（${p.days} 天）`,
        };
      }),
  }));
  const f = bodyField(k);
  const latestDate = source.reduce((latest, { date }) => date > latest ? date : latest, '');
  // 2026-12-04 使用者決定：在自己的體重圖標示實際生理期。未填結束日就只標開始日。
  const periodBands = showPeriods && latestDate && periods.length ? {
    legend: '生理期',
    through: latestDate,
    ranges: periods.map(({ startDate, endDate }) => ({
      startDate, endDate: endDate ?? startDate,
      label: endDate ? [startDate, endDate].join(' ～ ') : startDate + '（尚未記錄結束日）',
    })),
  } : undefined;
  return (
    <section className={k === 'kg' ? 'card weight-trend' : 'card'}>
      <StatsPeriodHeading period={period} />
      <div className="seg trend-mode">
        <button className={mode === 'record' ? 'active' : ''} onClick={() => setMode('record')}>每筆</button>
        <button className={mode === 'week' ? 'active' : ''} onClick={() => setMode('week')}>每週平均</button>
        <button className={mode === 'month' ? 'active' : ''} onClick={() => setMode('month')}>每月平均</button>
      </div>
      <div className="chips">
        {fields.map((x) => (
          <button key={x} className={x === k ? 'active' : ''} onClick={() => setKey(x)}>
            {fieldLabel(x)}
          </button>
        ))}
      </div>
      <TrendChart series={series} unit={f.unit} format={(v) => fmt(k, v)} dateRange={period.range} dayBands={periodBands} />
      {showPeriods && periodsUnavailable && <p className="muted small">暫時無法讀取生理期紀錄。</p>}
      {mode !== 'record' && <p className="muted small">同一天同一時段有多筆時先取當天平均；沒有量的日期不列入平均天數。</p>}
      <RecordHistory records={records} describe={(record) => `${record.timing}・${fmt('kg', record.kg)} kg`} onEdit={onEdit} />
    </section>
  );
}

const shortDate = (date: string) => {
  const [, month, day] = date.split('-').map(Number);
  return `${month}/${day}`;
};
