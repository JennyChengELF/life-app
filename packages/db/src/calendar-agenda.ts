import { addDateDays, calendarParentKey, dateDiffDays, expandCalendarEvents, expandPersonAnniversaries, PERSON_ANNIVERSARY_SOURCE, sortCalendarEvents, type CalendarEvent, type CalendarSnapshot } from './calendar';
import { TAIWAN_CALENDAR_GROUP_SOURCE } from './taiwan-calendar';

export function defaultAgendaRange(today: string) {
  const [year, month, day] = today.split('-').map(Number);
  const shift = (months: number) => {
    const date = new Date(Date.UTC(year, month - 1 + months, 1));
    const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(day, lastDay));
    return date.toISOString().slice(0, 10);
  };
  // （2026-12-11 使用者決定：行程表預設以今天為中心，往前、往後各半年。）
  return { start: shift(-6), end: shift(6) };
}

export function agendaContentOptions(snapshot: CalendarSnapshot) {
  const groups = snapshot.groups.filter((group) => !group.hidden);
  const anniversary = groups.find((group) => group.sourceType === PERSON_ANNIVERSARY_SOURCE);
  const taiwan = groups.find((group) => group.sourceType === TAIWAN_CALENDAR_GROUP_SOURCE);
  return [
    ...(anniversary ? [{ key: 'birthday', label: '生日' }, { key: 'memorial', label: '忌日' }] : []),
    ...(taiwan ? [{ key: `group:${taiwan.id}`, label: taiwan.name }] : []),
    ...groups.filter((group) => group !== anniversary && group !== taiwan)
      .map((group) => ({ key: `group:${group.id}`, label: group.name })),
  ];
}

export function agendaResults(snapshot: CalendarSnapshot, selected: ReadonlySet<string>, range: { start: string; end: string } | null, today: string, showCancelled: boolean) {
  const children = new Map<string, CalendarEvent[]>();
  if (!selected.size || (range && (!range.start || !range.end || range.start > range.end))) return { roots: [], children };

  const matches = (event: CalendarEvent) => selected.has(event.anniversaryKind ?? `group:${event.groupId}`)
    && (showCancelled || event.status !== 'cancelled');
  const saved = snapshot.events.filter(matches);
  const events = [...saved];
  const defaults = defaultAgendaRange(today);

  for (const master of snapshot.recurrenceMasters.filter(matches)) {
    const rule = master.recurrence;
    if (!rule) continue;
    const duration = dateDiffDays(master.startDate, master.endDate);
    const from = range ? addDateDays(range.start, -duration) : master.startDate;
    // 「不限期間」列出所有存檔與有限系列。沒有結束日的系列預覽到預設結束日。
    const to = range?.end ?? (rule.until || (rule.end === 'count' ? '9999-12-31' : defaults.end));
    const overrides = snapshot.events.filter((event) => event.recurrenceParentId === master.id);
    const occurrences = expandCalendarEvents({ ...snapshot, events: overrides, recurrenceMasters: [master] }, from, to);
    for (const event of occurrences) {
      if (event.rowNumber === 0) events.push(event);
    }
  }

  if (selected.has('birthday') || selected.has('memorial')) {
    // 跨年查詢時，以行事曆已有資料涵蓋的年度展開每年自動產生的紀念日。
    let firstYear = today.slice(0, 4);
    let lastYear = defaults.end.slice(0, 4);
    if (!range) {
      for (const event of [...snapshot.events, ...snapshot.recurrenceMasters]) {
        if (event.startDate.slice(0, 4) < firstYear) firstYear = event.startDate.slice(0, 4);
        if (event.endDate.slice(0, 4) > lastYear) lastYear = event.endDate.slice(0, 4);
      }
    }
    for (const event of expandPersonAnniversaries(snapshot, range?.start ?? `${firstYear}-01-01`, range?.end ?? `${lastYear}-12-31`)) {
      if (matches(event)) events.push(event);
    }
  }

  // 有符合的細項即應列出，即使它的主行程在另一個未勾選的群組。
  const shown = sortCalendarEvents(events.filter((event) => !range || (event.startDate <= range.end && event.endDate >= range.start)));
  const ids = new Set(shown.map(calendarParentKey));
  const roots: CalendarEvent[] = [];
  for (const event of shown) {
    if (!event.parentEventId || !ids.has(event.parentEventId)) {
      roots.push(event);
      continue;
    }
    const list = children.get(event.parentEventId) ?? [];
    list.push(event);
    children.set(event.parentEventId, list);
  }
  return { roots, children };
}
