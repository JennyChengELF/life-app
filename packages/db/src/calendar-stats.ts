import { addDateDays, dateDiffDays, type CalendarEvent, type CalendarSnapshot } from './calendar';

function dateAfterMonths(date: string, months: number) {
  const [year, month, day] = date.split('-').map(Number);
  const offset = year * 12 + month - 1 + months;
  const targetYear = Math.floor(offset / 12);
  const targetMonth = offset % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}

export function calendarElapsedText(start: string, through: string) {
  if (start >= through) return '0天';
  const [startYear, startMonth] = start.split('-').map(Number);
  const [endYear, endMonth] = through.split('-').map(Number);
  let months = (endYear - startYear) * 12 + endMonth - startMonth;
  if (dateAfterMonths(start, months) > through) months--;
  const days = dateDiffDays(dateAfterMonths(start, months), through);
  return [
    months >= 12 ? `${Math.floor(months / 12)}年` : '',
    months % 12 ? `${months % 12}月` : '',
    days ? `${days}天` : '',
  ].join('') || '0天';
}

interface StatsEvent {
  id: string;
  title: string;
  startDate: string;
}

interface ElapsedEntry extends StatsEvent {
  duration: string;
}

interface CountdownEntry extends StatsEvent {
  targetDate: string;
  days: number;
  anniversary: number | null;
}

function statsEvents(snapshot: Pick<CalendarSnapshot, 'events' | 'recurrenceMasters'>) {
  const standalone = snapshot.events.filter((event) => !event.systemSource && !event.recurrenceParentId && event.status === 'scheduled');
  const series = new Map<string, { startDate: string; event?: CalendarEvent }>();
  // （2026-12-03 使用者決定：重複系列只列一筆，以系列開始日計算，單次例外不另列。）
  // 分段沿用既有系列編號；依原訂日期排列，避免改期使前後段顛倒。
  const originalDate = (event: CalendarEvent) => addDateDays(event.startDate, -(event.bujoDateShift ?? 0));
  const masters = snapshot.recurrenceMasters
    .map((event) => ({ event, original: originalDate(event) }))
    .sort((a, b) => a.original.localeCompare(b.original) || a.event.createdAt - b.event.createdAt);
  for (const { event } of masters) {
    const id = event.bujoSeriesId ?? event.id;
    const previous = series.get(id);
    series.set(id, {
      startDate: previous?.startDate ?? event.startDate,
      event: event.status === 'scheduled' ? event : previous?.event,
    });
  }
  return [...standalone, ...[...series].flatMap(([id, { event, startDate }]) => event ? [{ ...event, id, startDate }] : [])];
}

export function calendarStats(snapshot: Pick<CalendarSnapshot, 'events' | 'recurrenceMasters'>, today: string) {
  const elapsed: ElapsedEntry[] = [];
  const elapsedHistory: (ElapsedEntry & { stopDate: string })[] = [];
  const countdown: CountdownEntry[] = [];
  const countdownHistory: CountdownEntry[] = [];
  for (const { id, title, startDate, elapsedEnabled, elapsedStopDate, countdownEnabled } of statsEvents(snapshot)) {
    if (elapsedEnabled && startDate <= today) {
      const stopDate = elapsedStopDate ?? null;
      // （2026-12-03 使用者決定：停止日當天仍在主清單，隔天進歷史並固定算到停止日。）
      if (stopDate && stopDate < today) {
        elapsedHistory.push({ id, title, startDate, stopDate, duration: calendarElapsedText(startDate, stopDate) });
      } else {
        elapsed.push({ id, title, startDate, duration: calendarElapsedText(startDate, today) });
      }
    }
    if (!countdownEnabled) continue;
    let targetDate = startDate;
    let anniversary = null;
    if (elapsedEnabled) {
      anniversary = Math.max(1, Number(today.slice(0, 4)) - Number(startDate.slice(0, 4)));
      targetDate = dateAfterMonths(startDate, anniversary * 12);
      // （2026-12-03 使用者決定：週年當天仍顯示，隔天推進到下一個週年。）
      if (targetDate < today) {
        anniversary += 1;
        targetDate = dateAfterMonths(startDate, anniversary * 12);
      }
    }
    const days = dateDiffDays(today, targetDate);
    const list = anniversary === null && days <= 0 ? countdownHistory : countdown;
    list.push({ id, title, startDate, targetDate, days, anniversary });
  }
  return {
    elapsed: elapsed.sort((a, b) => a.startDate.localeCompare(b.startDate)),
    elapsedHistory: elapsedHistory.sort((a, b) => b.stopDate.localeCompare(a.stopDate)),
    countdown: countdown.sort((a, b) => a.days - b.days),
    countdownHistory: countdownHistory.sort((a, b) => b.targetDate.localeCompare(a.targetDate)),
  };
}
