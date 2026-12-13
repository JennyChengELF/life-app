import { ConflictError, type Backend, type RowUpdate, type RowValues, type TableRow, type TableWrite } from './backend';
import { newId } from './ids';
import { readTagIds, writeTagIds } from './shared-tags';
import { addDays, parseDateText, startOfDay } from './time';

export interface NoteMention {
  personId: string;
  start: number;
  text: string;
}

export interface NoteFocus {
  id: string;
  startDate: string;
  endDate: string;
  focusText: string;
  originalDateText: string;
}

export interface LifeNoteDraft {
  id: string;
  date: string;
  content: string;
  details: string;
  tagIds: string[];
  mentions: NoteMention[];
  /** 使用者直接在試算表建立的關聯，沒有句內提及位置。 */
  linkedPeopleIds: string[];
  dates: NoteFocus[];
}

export interface LifeNote extends LifeNoteDraft {
  peopleIds: string[];
  createdAt: number;
  updatedAt: number;
}

export const noteDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && parseDateText(value) === value;

export function noteWeek(date: string) {
  const start = addDays(date, -new Date(startOfDay(date)).getDay());
  return { start, end: addDays(start, 6) };
}

// （2026-12-13 使用者決定：多人採任一符合，重疊的隨記只出現一次。）
export function notesForPeople(notes: LifeNote[], ids: string[]) {
  const selected = new Set(ids);
  return notes.filter((note) => note.peopleIds.some((id) => selected.has(id)));
}

export function noteFocusInRange(notes: LifeNote[], start: string, end: string) {
  if (!noteDate(start) || !noteDate(end) || end < start) return [];
  return notes.flatMap((note) => note.dates
    .filter((date) => date.startDate <= end && (date.endDate || date.startDate) >= start)
    .map((date) => ({ note, date })))
    .sort((a, b) => a.date.startDate.localeCompare(b.date.startDate) || a.date.id.localeCompare(b.date.id));
}

/** 只供提出建議。相對描述與未寫年份的日期仍須由使用者確認。 */
export function noteDateSuggestions(content: string, date: string) {
  const matches = content.matchAll(/(?<!\d)(?:\d{4}[/-])?\d{1,2}[/-]\d{1,2}(?![\d/-])|(?:下週|下周|本週|這週|月底|明天|後天)/g);
  return [...new Set([...matches].map((match) => match[0]))].flatMap((originalDateText) => {
    if (!/^\d/.test(originalDateText)) return [{ originalDateText, startDate: '' }];
    const parts = originalDateText.split(/[/-]/);
    if (parts.length === 2) parts.unshift(date.slice(0, 4));
    const startDate = [parts[0], ...parts.slice(1).map((part) => part.padStart(2, '0'))].join('-');
    return noteDate(startDate) ? [{ originalDateText, startDate }] : [];
  });
}

function mentionMatches(content: string, mention: NoteMention) {
  return Number.isInteger(mention.start) && mention.start >= 0 && mention.text.startsWith('@') &&
    content.slice(mention.start, mention.start + mention.text.length) === mention.text;
}

/** 保留改動區間以外的提及。用游標界定改動位置，避免把重複出現的名字當成同一處。 */
export function shiftNoteMentions(before: string, after: string, mentions: NoteMention[], caret = after.length) {
  if (before === after) return mentions;
  let suffix = 0;
  const suffixLimit = after.length - Math.max(0, Math.min(caret, after.length));
  while (suffix < Math.min(suffixLimit, before.length) && before.at(-suffix - 1) === after.at(-suffix - 1)) suffix++;
  let prefix = 0;
  while (prefix < Math.min(before.length, after.length) - suffix && before[prefix] === after[prefix]) prefix++;
  return mentions.flatMap((mention) => {
    if (mention.start + mention.text.length <= prefix) return [mention];
    if (mention.start < before.length - suffix) return [];
    const shifted = { ...mention, start: mention.start + after.length - before.length };
    return mentionMatches(after, shifted) ? [shifted] : [];
  });
}

const valueText = (value: unknown) => String(value ?? '').trim();
const isLive = (row: TableRow) => !row.empty && row.values.deletedAt == null && !row.errors.includes('deletedAt');
const rowId = (row: TableRow) => valueText(row.values.id);
const changed = (row: TableRow, values: RowValues): RowUpdate => ({
  rowNumber: row.rowNumber, expectId: rowId(row), expectRaw: row.raw, values,
});
const focusFrom = ({ values }: TableRow): NoteFocus => ({
  id: valueText(values.id), startDate: valueText(values.startDate), endDate: valueText(values.endDate),
  focusText: valueText(values.focusText), originalDateText: valueText(values.originalDateText),
});
const validFocus = (date: NoteFocus) => noteDate(date.startDate) &&
  (!date.endDate || (noteDate(date.endDate) && date.endDate >= date.startDate));

function mentionsFrom(value: unknown, content: string, personId: string): NoteMention[] {
  try {
    const data: unknown = JSON.parse(String(value ?? '[]'));
    if (!Array.isArray(data)) return [];
    return data.flatMap((item) => {
      if (typeof item?.start !== 'number' || typeof item?.text !== 'string') return [];
      const mention = { personId, start: item.start, text: item.text };
      return mentionMatches(content, mention) ? [mention] : [];
    });
  } catch {
    return [];
  }
}

export class LifeNoteStore {
  constructor(private readonly backend: Backend) {}

  private read() {
    return Promise.all([this.backend.read('lifeNotes'), this.backend.read('lifeNotePeople'), this.backend.read('lifeNoteDates')]);
  }

  private write(writes: TableWrite[]) {
    if (!this.backend.writeBatch) throw new Error('這個資料來源不支援一起儲存隨記與關聯。');
    return this.backend.writeBatch(writes.filter(({ append, update }) => append?.length || update?.length));
  }

  async load({ repair = false, peopleIds, now = Date.now() }: {
    repair?: boolean; peopleIds?: string[]; now?: number;
  } = {}) {
    if (peopleIds?.length === 0) return { notes: [], issues: [] };
    const [noteRows, personRows, dateRows] = await this.read();
    const notes = new Map<string, LifeNote>();
    const issues: string[] = [];
    const writes: TableWrite[] = [];
    const fixes = (table: TableWrite['table']) => {
      const update: RowUpdate[] = [];
      writes.push({ table, update });
      return update;
    };
    const system = (row: TableRow, update: RowUpdate[], source = false) => {
      const id = rowId(row) || (repair ? newId(now) : '');
      if (repair) {
        const values: RowValues = {};
        if (!rowId(row)) values.id = id;
        if (row.values.createdAt == null && !row.errors.includes('createdAt')) values.createdAt = now;
        if (row.values.updatedAt == null && !row.errors.includes('updatedAt')) values.updatedAt = now;
        if (source && !valueText(row.values.createdVia)) values.createdVia = 'sheet';
        if (Object.keys(values).length) update.push(changed(row, values));
      }
      return id;
    };
    const noteFixes = fixes('lifeNotes');
    const peopleFixes = fixes('lifeNotePeople');
    const dateFixes = fixes('lifeNoteDates');
    for (const row of noteRows.filter(isLive)) {
      const { values } = row;
      const date = valueText(values.date);
      const content = String(values.content ?? '');
      if (!noteDate(date) || !content.trim() || (rowId(row) && notes.has(rowId(row)))) {
        issues.push(`lifeNotes 第 ${row.rowNumber} 列的日期、內容或編號有誤`);
        continue;
      }
      const id = system(row, noteFixes, true);
      if (!id) continue;
      notes.set(id, {
        id, date, content, details: valueText(values.details), tagIds: readTagIds(values.tagIds),
        peopleIds: [], linkedPeopleIds: [], mentions: [], dates: [],
        createdAt: Number(values.createdAt ?? now), updatedAt: Number(values.updatedAt ?? now),
      });
    }
    const deleted = new Set(noteRows.filter((row) => row.values.deletedAt != null).map(rowId));
    for (const row of personRows.filter(isLive)) {
      const noteId = valueText(row.values.noteId);
      if (deleted.has(noteId)) continue;
      const note = notes.get(noteId);
      const personId = valueText(row.values.personId);
      if (!note || !personId || note.peopleIds.includes(personId)) {
        issues.push(`lifeNotePeople 第 ${row.rowNumber} 列的關聯缺漏或重複`);
        continue;
      }
      system(row, peopleFixes);
      note.peopleIds.push(personId);
      const mentions = mentionsFrom(row.values.mentions, note.content, personId);
      if (mentions.length) note.mentions.push(...mentions);
      else note.linkedPeopleIds.push(personId);
    }
    for (const row of dateRows.filter(isLive)) {
      const noteId = valueText(row.values.noteId);
      if (deleted.has(noteId)) continue;
      const note = notes.get(noteId);
      const date = focusFrom(row);
      if (!note || row.errors.includes('endDate') || !validFocus(date) || (date.id && note.dates.some((item) => item.id === date.id))) {
        issues.push(`lifeNoteDates 第 ${row.rowNumber} 列的隨記編號或區間有誤`);
        continue;
      }
      date.id = system(row, dateFixes);
      if (date.id) note.dates.push(date);
    }
    if (writes.some(({ update }) => update?.length)) await this.write(writes);
    const sorted = [...notes.values()].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt || b.id.localeCompare(a.id));
    return { notes: peopleIds ? notesForPeople(sorted, peopleIds) : sorted, issues };
  }

  async save(draft: LifeNoteDraft, original: LifeNote | null, now = Date.now()) {
    if (!noteDate(draft.date) || !draft.content.trim()) throw new Error('請選擇記錄日期並輸入隨記內容。');
    if (draft.dates.some((date) => !validFocus(date))) throw new Error('請填關注日期，結束日不能早於開始日。');
    await this.persist(draft, original, false, now);
  }

  async remove(note: LifeNote, now = Date.now()) {
    await this.persist(note, note, true, now);
  }

  private async persist(draft: LifeNoteDraft, original: LifeNote | null, deleting: boolean, now: number) {
    const [notes, people, dates] = await this.read();
    const found = notes.find((row) => rowId(row) === draft.id);
    if (original ? !found || !isLive(found) || found.values.updatedAt !== original.updatedAt : !!found) throw new ConflictError();
    const deleted = { deletedAt: now, updatedAt: now };
    const values = {
      date: draft.date, content: draft.content, details: draft.details.trim() || null,
      tagIds: writeTagIds(draft.tagIds), updatedAt: now,
    };
    const main: TableWrite = found
      ? { table: 'lifeNotes', update: [changed(found, deleting ? deleted : values)] }
      : { table: 'lifeNotes', append: [{ ...values, id: draft.id, createdAt: now, createdVia: 'notes' }] };

    const wantedPeople = new Map(draft.linkedPeopleIds.map((id) => [id, [] as { start: number; text: string }[]]));
    for (const { personId, start, text } of draft.mentions.filter((item) => mentionMatches(draft.content, item))) {
      const entries = wantedPeople.get(personId) ?? [];
      entries.push({ start, text });
      wantedPeople.set(personId, entries);
    }
    const personValues = new Map([...wantedPeople].map(([personId, mentions]) => [personId, {
      personId, mentions: mentions.length ? JSON.stringify(mentions) : null,
    }]));
    const dateValues = new Map(draft.dates.map((date) => [date.id, {
      startDate: date.startDate, endDate: date.endDate || null, focusText: date.focusText.trim() || null,
      originalDateText: date.originalDateText.trim() || null,
    }]));

    // （2026-12-13 使用者決定：刪除主表時，一起軟刪除人物及日期關聯。）
    const sync = (table: TableWrite['table'], rows: TableRow[], wanted: Map<string, RowValues>, key: (row: TableRow) => string): TableWrite => {
      const append: RowValues[] = [];
      const update: RowUpdate[] = [];
      for (const row of rows.filter((item) => isLive(item) && valueText(item.values.noteId) === draft.id)) {
        const id = key(row);
        const next = deleting ? undefined : wanted.get(id);
        if (!next) update.push(changed(row, deleted));
        else {
          wanted.delete(id);
          if (Object.entries(next).some(([name, value]) => (row.values[name] ?? null) !== value)) {
            update.push(changed(row, { ...next, updatedAt: now }));
          }
        }
      }
      if (!deleting) for (const [id, next] of wanted) {
        append.push({ ...next, noteId: draft.id, id: table === 'lifeNoteDates' ? id : newId(now), createdAt: now, updatedAt: now });
      }
      return { table, append, update };
    };
    await this.write([
      main,
      sync('lifeNotePeople', people, personValues, (row) => valueText(row.values.personId)),
      sync('lifeNoteDates', dates, dateValues, rowId),
    ]);
  }
}
