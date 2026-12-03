import { describe, expect, it, vi } from 'vitest';
import {
  CalendarStore, LocalBackend, TABLES, calendarElapsedText, calendarStats, decodeCell, expandCalendarEvents,
  memoryStorage, type CalendarEventInput,
} from '../src';

async function setup() {
  const backend = new LocalBackend(memoryStorage());
  const store = new CalendarStore(backend);
  const { defaultGroupId } = await store.load();
  const makeEvent = (title: string, date: string, options: Partial<CalendarEventInput> = {}): CalendarEventInput => ({
    title, groupId: defaultGroupId, status: 'scheduled', parentEventId: null,
    timeType: 'allDay', timeMode: 'fixedZone', startDate: date, endDate: date,
    startTime: null, endTime: null, startTimeZone: null, endTimeZone: null,
    locationType: null, startPlace: null, endPlace: null, url: null, note: null,
    ...options,
  });
  return { backend, store, makeEvent };
}

describe('行事曆統計', () => {
  it('按曆法算年、月、天，省略為零的單位', () => {
    expect(calendarElapsedText('2025-12-03', '2026-12-03')).toBe('1年');
    expect(calendarElapsedText('2026-01-03', '2026-12-04')).toBe('11月1天');
    expect(calendarElapsedText('2026-01-31', '2026-03-01')).toBe('1月1天');
    expect(calendarElapsedText('2026-12-01', '2026-12-03')).toBe('2天');
    expect(calendarElapsedText('2026-12-03', '2026-12-03')).toBe('0天');
  });

  it('停止日當天仍在主清單，之後固定算到停止日；同時勾選時維持週年倒數', async () => {
    const { store, makeEvent } = await setup();
    await store.addEvent(makeEvent('紀念日', '2025-12-03', {
      elapsedEnabled: true, elapsedStopDate: '2026-12-03', countdownEnabled: true, bujoEnabled: true,
    }), 'anniversary');
    const snap = await store.load();
    expect(snap.events.find(({ id }) => id === 'anniversary')).toMatchObject({
      elapsedEnabled: true, elapsedStopDate: '2026-12-03', countdownEnabled: true, bujoEnabled: true,
    });
    const onStop = calendarStats(snap, '2026-12-03');
    expect(onStop.elapsed).toMatchObject([{ duration: '1年' }]);
    expect(onStop.elapsedHistory).toHaveLength(0);
    expect(onStop.countdown).toMatchObject([{ anniversary: 1, days: 0 }]);
    const after = calendarStats(snap, '2026-12-04');
    expect(after.elapsed).toHaveLength(0);
    expect(after.elapsedHistory).toMatchObject([{ duration: '1年', stopDate: '2026-12-03' }]);
    expect(after.countdown).toMatchObject([{ anniversary: 2, targetDate: '2027-12-03', days: 364 }]);
    expect(after.countdownHistory).toHaveLength(0);
    expect(calendarStats(snap, '2028-03-01').elapsedHistory).toEqual(after.elapsedHistory);
  });

  it('只勾倒數日的跨日行程以開始日到期，取消及未勾選的行程不列入', async () => {
    const { store, makeEvent } = await setup();
    await store.addEvent(makeEvent('活動', '2026-12-03', { endDate: '2026-12-05', countdownEnabled: true }), 'target');
    await store.addEvent(makeEvent('已取消', '2026-12-03', { status: 'cancelled', countdownEnabled: true }));
    await store.addEvent(makeEvent('未勾選', '2026-12-03'));
    const snap = await store.load();
    expect(calendarStats(snap, '2026-12-02').countdown).toMatchObject([{ id: 'target', days: 1 }]);
    const due = calendarStats(snap, '2026-12-03');
    expect(due.countdown).toHaveLength(0);
    expect(due.countdownHistory).toMatchObject([{ id: 'target', targetDate: '2026-12-03', days: 0 }]);
  });

  it('2 月 29 日的週年遇非閏年落在 2 月 28 日，閏年仍為 2 月 29 日', async () => {
    const { store, makeEvent } = await setup();
    await store.addEvent(makeEvent('閏日', '2024-02-29', { elapsedEnabled: true, countdownEnabled: true }));
    const snap = await store.load();
    expect(calendarStats(snap, '2025-02-28').countdown).toMatchObject([{ days: 0, targetDate: '2025-02-28' }]);
    expect(calendarStats(snap, '2028-02-28').countdown).toMatchObject([{ days: 1, targetDate: '2028-02-29' }]);
  });

  it('單次例外不另列，重複行程分段後仍以系列開始日計算', async () => {
    const { store, makeEvent } = await setup();
    await store.addEvent(makeEvent('健身', '2026-12-03', {
      elapsedEnabled: true, recurrence: { frequency: 'weekly', interval: 1, weekDays: [4], end: 'never' },
    }), 'weekly');
    const occurrence = async (date: string) => expandCalendarEvents(await store.load(), date, date)
      .find(({ recurrenceParentId }) => recurrenceParentId === 'weekly')!;
    const second = await occurrence('2026-12-10');
    await store.updateRecurringEvent(second, { ...second, title: '個別改名' }, 'single');
    const third = await occurrence('2026-12-17');
    await store.updateRecurringEvent(third, { ...third, title: '健身課', countdownEnabled: true }, 'future');
    const stats = calendarStats(await store.load(), '2026-12-18');
    expect(stats.elapsed).toMatchObject([{ id: 'weekly', title: '健身課', startDate: '2026-12-03', duration: '15天' }]);
    expect(stats.countdown).toMatchObject([{ id: 'weekly', targetDate: '2027-12-03' }]);
  });

  it('讀取直接在試算表輸入的設定，錯誤停止日期會列入需要處理的資料', async () => {
    const { backend, store } = await setup();
    const read = backend.read.bind(backend);
    vi.spyOn(backend, 'read').mockImplementation(async (table) => {
      const rows = await read(table);
      if (table !== 'calendarEvents') return rows;
      // LocalBackend stores app values directly. Apply the Sheets decoding for these raw rows.
      return rows.map((row) => {
        for (const column of TABLES.calendarEvents.columns) {
          const decoded = decodeCell(column.type, row.raw[column.name]);
          row.values[column.name] = decoded.ok ? decoded.value : null;
          if (!decoded.ok) row.errors.push(column.name);
        }
        return row;
      });
    });
    await backend.appendRaw('calendarEvents', {
      title: '直接輸入', startDate: '2025/12/03', elapsedEnabled: 'TRUE', elapsedStopDate: '2026/12/03',
    });
    await backend.appendRaw('calendarEvents', {
      title: '日期需修正', startDate: '2026/12/03', elapsedEnabled: 'TRUE', elapsedStopDate: '不是日期',
    });
    const snap = await store.load();
    const { elapsedHistory } = calendarStats(snap, '2026-12-04');
    expect(elapsedHistory).toMatchObject([{ title: '直接輸入', duration: '1年', stopDate: '2026-12-03' }]);
    expect(snap.issues).toContainEqual(expect.objectContaining({ table: 'calendarEvents', text: '停止累積日期格式不正確' }));
  });
});
