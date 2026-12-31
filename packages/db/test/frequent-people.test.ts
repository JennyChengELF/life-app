import { describe, expect, it } from 'vitest';
import type { BujoSchedule, BujoTask } from '../src/bujo';
import type { CalendarEvent, CalendarSnapshot } from '../src/calendar';
import { frequentBujoPeople, frequentCalendarPeople, frequentMoneyPeople, frequentNotePeople, rankPeople } from '../src/frequent-people';
import type { Line } from '../src/money';

const today = '2026-12-31';

describe('常用人物', () => {
  it('依次數排序，同次數時最近使用者優先，每筆對同一人只計一次', () => {
    expect(rankPeople([
      { key: '1', date: '2026-01-01', people: ['常', '常', '常'] },
      { key: '2', date: '2026-02-01', people: ['常', '舊'] },
      { key: '3', date: '2026-03-01', people: ['新', null] },
    ], today)).toEqual(['常', '新', '舊']);
  });

  it('只計最近一年；未來的紀錄視為今天使用', () => {
    expect(rankPeople([
      { key: '1', date: '2025-12-30', people: ['過期'] },
      { key: '2', date: '2025-12-31', people: ['剛好一年'] },
      { key: '3', date: '2028-01-01', people: ['未來'] },
      { key: '4', date: today, people: ['今天'] },
      { key: '5', date: '', people: ['沒日期'] },
    ], today)).toEqual(['未來', '今天', '剛好一年']);
  });

  it('記帳合併先付的人與明細人物', () => {
    const line = (person: string | null) => ({ person }) as Line;
    expect(frequentMoneyPeople([
      { id: '1', date: today, paidBy: '小美', lines: [line('小美'), line('阿明')] },
      { id: '2', date: '2026-05-01', paidBy: null, lines: [line('阿明'), line(null)] },
    ], today)).toEqual(['阿明', '小美']);
  });

  it('隨記依提及人物計算', () => {
    expect(frequentNotePeople([{ id: '1', date: today, peopleIds: ['a'] }, { id: '2', date: '2024-01-01', peopleIds: ['b'] }], today)).toEqual(['a']);
  });

  it('重複行程與單次修改只算一次，仍在進行的舊行程計入，紀念日與已結束的不計', () => {
    const event = (values: Partial<CalendarEvent>) => ({
      title: '測試', groupId: 'g', parentEventId: null, timeType: 'allDay', startDate: today, endDate: today, startTime: null, endTime: null,
      startTimeZone: null, endTimeZone: null, startUtcOffset: null, endUtcOffset: null, startDisambiguation: 'earlier', endDisambiguation: 'earlier',
      timeMode: 'fixedZone', locationType: null, startPlace: null, endPlace: null, url: null, note: null, status: 'scheduled',
      systemSource: null, recurrence: null, recurrenceParentId: null, recurrenceInstanceKey: null, recurrenceExceptions: [], peopleIds: [], ...values,
    }) as CalendarEvent;
    const weekly = { frequency: 'weekly', interval: 1, weekDays: [1], end: 'never' } as unknown as CalendarEvent['recurrence'];
    const daily = { frequency: 'daily', interval: 1, end: 'count', count: 3 } as unknown as CalendarEvent['recurrence'];
    const snapshot = {
      events: [
        event({ id: 'o1', recurrenceParentId: 'm1', recurrenceInstanceKey: '2026-12-07', startDate: '2026-12-07', peopleIds: ['課'] }),
        event({ id: 'e1', peopleIds: ['友'] }), event({ id: 'e2', startDate: '2026-06-01', endDate: '2026-06-01', peopleIds: ['友'] }),
        event({ id: 'x', systemSource: 'personAnniversary', peopleIds: ['壽星'] }),
      ],
      recurrenceMasters: [
        event({ id: 'm1', startDate: '2024-01-01', endDate: '2024-01-01', recurrence: weekly, peopleIds: ['課'] }),
        event({ id: 'm2', startDate: '2024-01-01', endDate: '2024-01-01', recurrence: daily, peopleIds: ['結束'] }),
      ],
    } as unknown as CalendarSnapshot;
    expect(frequentCalendarPeople(snapshot, today)).toEqual(['友', '課']);
  });

  it('每週待辦的歷次修改只算一次，停止超過一年的不計', () => {
    const schedule = (values: Partial<BujoSchedule>) => ({ stopped: false, peopleIds: [], ...values }) as BujoSchedule;
    const at = (day: string) => new Date(`${day}T12:00:00`).getTime();
    expect(frequentBujoPeople({
      tasks: [{ id: 't1', dueDate: today, peopleIds: ['乙'] }, { id: 't2', dueDate: '2026-02-01', peopleIds: ['乙'] }] as BujoTask[],
      schedules: [
        schedule({ seriesId: 's1', effectiveAt: at('2024-01-01'), peopleIds: ['甲'] }),
        schedule({ seriesId: 's1', effectiveAt: at('2026-06-01'), peopleIds: ['甲'] }),
        schedule({ seriesId: 's2', effectiveAt: at('2024-01-01'), peopleIds: ['丙'] }),
        schedule({ seriesId: 's2', effectiveAt: at('2024-06-01'), stopped: true, peopleIds: ['丙'] }),
      ],
    }, today)).toEqual(['乙', '甲']);
  });
});
