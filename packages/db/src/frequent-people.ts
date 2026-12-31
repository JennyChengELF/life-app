import type { BujoSnapshot } from './bujo';
import { expandCalendarEvents, type CalendarSnapshot } from './calendar';
import type { LifeNote } from './life-notes';
import type { Txn } from './money';
import { todayKey, toDateKey } from './time';

/** 一筆紀錄用到的人物；key 相同的視為同一筆（例如重複行程及其單次修改）。 */
export interface PeopleUse {
  key: string;
  date: string;
  people: (string | null | undefined)[];
}

const yearBefore = (today: string) => `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;

/**
 * 最近一年常用人物，多到少；次數相同時最近使用者優先。
 * （2026-12-31 使用者決定：各 APP 依自身最近一年的紀錄計算，每筆紀錄對同一人物計一次。）
 */
export function rankPeople(uses: PeopleUse[], today = todayKey()): string[] {
  const from = yearBefore(today);
  const seen = new Map<string, { keys: Set<string>; last: string }>();
  for (const { key, date, people } of uses) {
    if (!date || date < from) continue;
    // 先排好的未來紀錄也算用過，但不因日期較遠而排到前面。
    const used = date > today ? today : date;
    for (const id of people) {
      if (!id) continue;
      const person = seen.get(id) ?? { keys: new Set<string>(), last: '' };
      person.keys.add(key);
      if (used > person.last) person.last = used;
      seen.set(id, person);
    }
  }
  return [...seen].sort(([, a], [, b]) => b.keys.size - a.keys.size || b.last.localeCompare(a.last)).map(([id]) => id);
}

/** （2026-12-31 使用者決定：記帳各人物欄位合併計算，共用同一份。）記帳以暱稱關聯人物。 */
export function frequentMoneyPeople(txns: Pick<Txn, 'id' | 'date' | 'paidBy' | 'lines'>[], today?: string) {
  return rankPeople(txns.map((txn) => ({ key: txn.id, date: txn.date, people: [txn.paidBy, ...txn.lines.map((line) => line.person)] })), today);
}

export function frequentNotePeople(notes: Pick<LifeNote, 'id' | 'date' | 'peopleIds'>[], today?: string) {
  return rankPeople(notes.map((note) => ({ key: note.id, date: note.date, people: note.peopleIds })), today);
}

/** （2026-12-31 使用者決定：重複行程只算一次，自動產生的紀念日不計入。） */
export function frequentCalendarPeople(snapshot: CalendarSnapshot, today = todayKey()) {
  const uses: PeopleUse[] = snapshot.events.filter((event) => !event.systemSource && event.peopleIds?.length)
    .map((event) => ({ key: event.recurrenceParentId ?? event.id, date: event.startDate, people: event.peopleIds! }));
  for (const master of snapshot.recurrenceMasters) {
    if (!master.peopleIds?.length) continue;
    // 很久以前開始、最近一年仍有發生的重複行程，以最近一次的日期計算。
    const last = master.startDate > today ? master.startDate
      : expandCalendarEvents({ ...snapshot, events: [], recurrenceMasters: [master] }, yearBefore(today), today).at(-1)?.startDate;
    if (last) uses.push({ key: master.id, date: last, people: master.peopleIds });
  }
  return rankPeople(uses, today);
}

/** 每週待辦的歷次修改屬於同一系列，只算一次。 */
export function frequentBujoPeople({ tasks, schedules }: Pick<BujoSnapshot, 'tasks' | 'schedules'>, today = todayKey()) {
  const uses: PeopleUse[] = tasks.map((task) => ({ key: task.id, date: task.dueDate, people: task.peopleIds ?? [] }));
  for (const schedule of schedules) {
    if (schedule.stopped || !schedule.peopleIds?.length) continue;
    const next = schedules.filter((item) => item.seriesId === schedule.seriesId && item.effectiveAt > schedule.effectiveAt)
      .reduce((earliest, item) => Math.min(earliest, item.effectiveAt), Infinity);
    uses.push({ key: schedule.seriesId, date: next === Infinity ? today : toDateKey(next), people: schedule.peopleIds });
  }
  return rankPeople(uses, today);
}
