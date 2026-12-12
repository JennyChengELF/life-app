import { useState } from 'react';
import { addDays, endOfDay, startOfDay, todayKey } from '@life/db';
import { DateSwitcher } from '@life/ui/date-switcher';

const PERIOD_LENGTHS = [30, 90, 365, 0] as const;
const PERIOD_LABELS = { 30: '30 天', 90: '90 天', 365: '1 年', 0: '全部' };
type PeriodLength = typeof PERIOD_LENGTHS[number];

export function useStatsPeriod(initialDays: PeriodLength) {
  const [days, setDays] = useState<PeriodLength>(initialDays);
  const [weeksAgo, setWeeksAgo] = useState(0);
  // （2026-12-13 使用者決定：保持顯示天數，每次前後移動七個日曆日。）
  const endDate = addDays(todayKey(), -7 * weeksAgo);
  const startDate = days ? addDays(endDate, 1 - days) : null;
  const range = startDate ? { startDate, endDate, start: startOfDay(startDate), end: endOfDay(endDate) } : undefined;
  return {
    days, setDays, range,
    contains: (time: number) => !range || (time >= range.start && time <= range.end),
    atLatest: weeksAgo === 0,
    previous: () => setWeeksAgo((weeks) => weeks + 1),
    next: () => setWeeksAgo((weeks) => Math.max(0, weeks - 1)),
    reset: () => setWeeksAgo(0),
  };
}

type StatsPeriod = ReturnType<typeof useStatsPeriod>;

export function StatsPeriodHeading({ period, title = '趨勢', lengths = PERIOD_LENGTHS }: {
  period: StatsPeriod; title?: string; lengths?: readonly PeriodLength[];
}) {
  const { days, setDays, range, atLatest, previous, next, reset } = period;
  return <>
    <div className="chart-head">
      <h2>{title}</h2>
      <div className="seg" role="group" aria-label="顯示期間">
        {lengths.map((length) => <button type="button" key={length} className={days === length ? 'active' : ''}
          aria-pressed={days === length} onClick={() => setDays(length)}>{PERIOD_LABELS[length]}</button>)}
      </div>
    </div>
    {range && <DateSwitcher
      title={<span aria-live="polite">{range.startDate.replaceAll('-', '/')} ～ {range.endDate.replaceAll('-', '/')}</span>}
      previousLabel="往前一週" nextLabel="往後一週" onPrevious={previous} onNext={next} nextDisabled={atLatest}
      reset={atLatest ? undefined : { label: '回到最近期間', onClick: reset }}
    />}
  </>;
}
