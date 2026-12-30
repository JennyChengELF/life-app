import { ConflictError, type Backend, type RowUpdate, type RowValues, type TableRow, type TableWrite } from './backend';
import { newId } from './ids';
import { checkMoodName, decodeMoods, defaultMoodRows, joinMoodNames, moodKindLabel, readNoteMoods, readNoteTime,
  type MoodKind, type NoteMood } from './note-moods';
import { checkNoteSymbols, DEFAULT_NOTE_SYMBOLS, NOTE_SYMBOL_KEYS, readNoteSymbols, type NoteSymbols } from './note-query';
import { readTagIds, writeTagIds } from './shared-tags';
import { addDays, parseDateText, startOfDay, toHHmm } from './time';

/** 句內提及的位置與原文；人物、地點改名後，句子仍保留當時的文字。 */
interface MentionSpan {
  start: number;
  text: string;
}
export interface NoteMention extends MentionSpan {
  personId: string;
}
export interface NotePlaceMention extends MentionSpan {
  placeId: string;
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
  /** HH:mm；空白 = 沒填時間。 */
  time: string;
  content: string;
  moodIds: string[];
  /** 試算表裡對不到情緒清單的名稱，保留到使用者修改。 */
  unknownMoods: string[];
  details: string;
  tagIds: string[];
  mentions: NoteMention[];
  /** 使用者直接在試算表建立的關聯，沒有句內提及位置。 */
  linkedPeopleIds: string[];
  placeMentions: NotePlaceMention[];
  linkedPlaceIds: string[];
  dates: NoteFocus[];
}

export interface LifeNote extends LifeNoteDraft {
  peopleIds: string[];
  placeIds: string[];
  moods: NoteMood[];
  createdAt: number;
  updatedAt: number;
}

export interface MoodDraft {
  id: string;
  name: string;
  kind: MoodKind;
  archived: boolean;
}

/** 只記心情的隨記沒有內容，改用情緒名稱代表。 */
export const noteTitle = (note: Pick<LifeNote, 'content' | 'moods' | 'unknownMoods'>) =>
  note.content.trim() ? note.content : [...note.moods.map((mood) => mood.name), ...note.unknownMoods].join('・');

// （2026-12-30 使用者決定：同一天由晚到早；沒填時間的用填寫當下的時間排序。）
const sortTime = (note: LifeNote) => note.time || toHHmm(note.createdAt);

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

function mentionMatches(content: string, mention: MentionSpan) {
  return Number.isInteger(mention.start) && mention.start >= 0 && mention.text.length > 1 &&
    content.slice(mention.start, mention.start + mention.text.length) === mention.text;
}

/** 保留改動區間以外的提及。用游標界定改動位置，避免把重複出現的名字當成同一處。 */
export function shiftNoteMentions<T extends MentionSpan>(before: string, after: string, mentions: T[], caret = after.length): T[] {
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

function mentionsFrom(value: unknown, content: string): MentionSpan[] {
  try {
    const data: unknown = JSON.parse(String(value ?? '[]'));
    if (!Array.isArray(data)) return [];
    return data.flatMap((item) => {
      if (typeof item?.start !== 'number' || typeof item?.text !== 'string') return [];
      const mention = { start: item.start, text: item.text };
      return mentionMatches(content, mention) ? [mention] : [];
    });
  } catch {
    return [];
  }
}

/** 每個人物或地點各存一列，同一筆多處提及合在一起。 */
function mentionRows(content: string, linked: string[], mentions: (MentionSpan & { id: string })[]) {
  const wanted = new Map(linked.map((id) => [id, [] as MentionSpan[]]));
  for (const { id, start, text } of mentions.filter((item) => mentionMatches(content, item))) {
    wanted.set(id, [...(wanted.get(id) ?? []), { start, text }]);
  }
  return [...wanted].map(([id, spans]) => [id, spans.length ? JSON.stringify(spans) : null] as const);
}

export class LifeNoteStore {
  constructor(private readonly backend: Backend) {}

  private read() {
    return Promise.all([this.backend.read('lifeNotes'), this.backend.read('lifeNotePeople'),
      this.backend.read('lifeNoteDates'), this.backend.read('lifeNoteMoods'), this.backend.read('lifeNotePlaces')]);
  }

  private write(writes: TableWrite[]) {
    if (!this.backend.writeBatch) throw new Error('這個資料來源不支援一起儲存隨記與關聯。');
    return this.backend.writeBatch(writes.filter(({ append, update }) => append?.length || update?.length));
  }

  async load({ repair = false, peopleIds, now = Date.now() }: {
    repair?: boolean; peopleIds?: string[]; now?: number;
  } = {}) {
    if (peopleIds?.length === 0) return { notes: [], moods: [], symbols: DEFAULT_NOTE_SYMBOLS, issues: [] };
    const [[noteRows, personRows, dateRows, savedMoodRows, placeRows], settingRows] = await Promise.all([
      this.read(), this.backend.read('lifeNoteSettings')]);
    const { symbols, issues: symbolIssues } = readNoteSymbols(settingRows);
    let moodRows = savedMoodRows;
    if (repair && !moodRows.some((row) => !row.empty)) {
      await this.backend.append('lifeNoteMoods', defaultMoodRows(now));
      moodRows = await this.backend.read('lifeNoteMoods');
    }
    const { moods, issues: moodIssues, update: moodFixes } = decodeMoods(moodRows, now);
    const notes = new Map<string, LifeNote>();
    const issues = [...moodIssues, ...symbolIssues];
    const writes: TableWrite[] = repair ? [{ table: 'lifeNoteMoods', update: moodFixes }] : [];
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
    const placeFixes = fixes('lifeNotePlaces');
    const dateFixes = fixes('lifeNoteDates');
    for (const row of noteRows.filter(isLive)) {
      const { values } = row;
      const date = valueText(values.date);
      const content = String(values.content ?? '');
      const { found, unknownMoods, renamed } = readNoteMoods(values.moods, moods);
      const time = readNoteTime(values.time);
      if (!noteDate(date) || !(content.trim() || found.length || unknownMoods.length) || (rowId(row) && notes.has(rowId(row)))) {
        issues.push(`lifeNotes 第 ${row.rowNumber} 列的日期、內容或編號有誤`);
        continue;
      }
      const id = system(row, noteFixes, true);
      if (!id) continue;
      if (time == null) issues.push(`lifeNotes 第 ${row.rowNumber} 列（${date}）的時間看不懂，請填 24 小時制，例如 14:30`);
      for (const name of unknownMoods) issues.push(`lifeNotes 第 ${row.rowNumber} 列（${date}）的情緒「${name}」找不到，請改成情緒設定裡的名稱`);
      // 情緒改名後，把舊紀錄裡的名稱一起換新；中斷時下次載入會接著補。
      if (repair && renamed) {
        const names = joinMoodNames([...found.map((mood) => mood.name), ...unknownMoods]);
        const pending = noteFixes.find((fix) => fix.rowNumber === row.rowNumber);
        if (pending) pending.values.moods = names;
        else noteFixes.push(changed(row, { moods: names }));
      }
      notes.set(id, {
        id, date, time: time ?? '', content, moods: found, moodIds: found.map((mood) => mood.id), unknownMoods, details: valueText(values.details), tagIds: readTagIds(values.tagIds),
        peopleIds: [], linkedPeopleIds: [], mentions: [], placeIds: [], linkedPlaceIds: [], placeMentions: [], dates: [],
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
      const mentions = mentionsFrom(row.values.mentions, note.content);
      if (mentions.length) note.mentions.push(...mentions.map((mention) => ({ ...mention, personId })));
      else note.linkedPeopleIds.push(personId);
    }
    for (const row of placeRows.filter(isLive)) {
      const noteId = valueText(row.values.noteId);
      if (deleted.has(noteId)) continue;
      const note = notes.get(noteId);
      const placeId = valueText(row.values.placeId);
      if (!note || !placeId || note.placeIds.includes(placeId)) {
        issues.push(`lifeNotePlaces 第 ${row.rowNumber} 列的關聯缺漏或重複`);
        continue;
      }
      system(row, placeFixes);
      note.placeIds.push(placeId);
      const mentions = mentionsFrom(row.values.mentions, note.content);
      if (mentions.length) note.placeMentions.push(...mentions.map((mention) => ({ ...mention, placeId })));
      else note.linkedPlaceIds.push(placeId);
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
    const sorted = [...notes.values()].sort((a, b) => b.date.localeCompare(a.date) || sortTime(b).localeCompare(sortTime(a)) || b.createdAt - a.createdAt || b.id.localeCompare(a.id));
    return { notes: peopleIds ? notesForPeople(sorted, peopleIds) : sorted, moods, symbols, issues };
  }

  async save(draft: LifeNoteDraft, original: LifeNote | null, now = Date.now()) {
    if (!noteDate(draft.date)) throw new Error('請選擇記錄日期。');
    // （2026-12-30 使用者決定：內容與情緒至少填一項。）
    if (!draft.content.trim() && !draft.moodIds.length) throw new Error('寫一句話或選一個情緒。');
    if (draft.dates.some((date) => !validFocus(date))) throw new Error('請填關注日期，結束日不能早於開始日。');
    await this.persist(draft, original, false, now);
  }

  async remove(note: LifeNote, now = Date.now()) {
    await this.persist(note, note, true, now);
  }

  /** 改符號只影響之後輸入；既有隨記的原文與關聯不變。 */
  async saveSymbols(input: NoteSymbols, now = Date.now()) {
    const symbols = checkNoteSymbols(input);
    const rows = (await this.backend.read('lifeNoteSettings')).filter(isLive);
    const update: RowUpdate[] = [];
    const append: RowValues[] = [];
    for (const kind of ['person', 'place'] as const) {
      const key = NOTE_SYMBOL_KEYS[kind];
      const matches = rows.filter((row) => row.values.key === key);
      const values = { value: symbols[kind], updatedAt: now };
      for (const row of matches) update.push({ rowNumber: row.rowNumber, expectId: rowId(row), values });
      if (!matches.length) append.push({ ...values, id: newId(now), key, createdAt: now });
    }
    await this.write([{ table: 'lifeNoteSettings', update, append }]);
  }

  /** 新增或修改情緒。改名時記下舊名稱，讓舊紀錄跟著改。 */
  async saveMood(draft: MoodDraft, original: NoteMood | null, now = Date.now()) {
    const name = checkMoodName(draft.name);
    const rows = await this.backend.read('lifeNoteMoods');
    const { moods } = decodeMoods(rows, now);
    const rowOf = (id: string) => rows.find((row) => isLive(row) && rowId(row) === id);
    const current = moods.find((mood) => mood.id === draft.id);
    if (original ? !current || !rowOf(draft.id) || current.name !== original.name || current.kind !== original.kind ||
      current.archived !== original.archived : !!current) throw new ConflictError();
    const others = moods.filter((mood) => mood.id !== draft.id);
    const same = others.find((mood) => mood.name === name);
    if (same) throw new Error(`已經有情緒「${name}」（${moodKindLabel(same.kind)}${same.archived ? '，已停用' : ''}）`);
    // 舊名稱要拿來當新情緒時，先把還留著舊名稱的紀錄換成新名稱，才不會混在一起。
    const formerOwner = others.find((mood) => mood.formerNames.includes(name));
    const writes: TableWrite[] = [];
    if (formerOwner) {
      await this.load({ repair: true, now });
      writes.push({ table: 'lifeNoteMoods', update: [{ rowNumber: rowOf(formerOwner.id)!.rowNumber, expectId: formerOwner.id,
        values: { formerNames: joinMoodNames(formerOwner.formerNames.filter((former) => former !== name)), updatedAt: now } }] });
    }
    const values = {
      name, kind: moodKindLabel(draft.kind), archived: draft.archived || null, updatedAt: now,
      ...(current?.kind === draft.kind ? {} : {
        sort: others.reduce((max, mood) => mood.kind === draft.kind && Number.isFinite(mood.sort) ? Math.max(max, mood.sort) : max, 0) + 1,
      }),
    };
    writes.push(current ? { table: 'lifeNoteMoods', update: [{ rowNumber: rowOf(draft.id)!.rowNumber, expectId: draft.id, values: {
      ...values, formerNames: joinMoodNames([...new Set([...current.formerNames, current.name])].filter((former) => former !== name)),
    } }] } : { table: 'lifeNoteMoods', append: [{ ...values, id: draft.id, createdAt: now }] });
    await this.write(writes);
  }

  /** 依畫面上的順序重新編號（同一分類）。 */
  async sortMoods(ids: string[], now = Date.now()) {
    const rows = await this.backend.read('lifeNoteMoods');
    await this.write([{ table: 'lifeNoteMoods', update: ids.map((id, index) => {
      const row = rows.find((item) => isLive(item) && rowId(item) === id);
      if (!row) throw new ConflictError();
      return { rowNumber: row.rowNumber, expectId: id, values: { sort: index + 1, updatedAt: now } };
    }) }]);
  }

  private async persist(draft: LifeNoteDraft, original: LifeNote | null, deleting: boolean, now: number) {
    const [notes, people, dates, moodRows, places] = await this.read();
    const found = notes.find((row) => rowId(row) === draft.id);
    if (original ? !found || !isLive(found) || found.values.updatedAt !== original.updatedAt : !!found) throw new ConflictError();
    const deleted = { deletedAt: now, updatedAt: now };
    const { moods } = decodeMoods(moodRows, now);
    const moodNames = deleting ? [] : draft.moodIds.map((id) => {
      const mood = moods.find((item) => item.id === id);
      if (!mood) throw new ConflictError();
      return mood.name;
    });
    const values = {
      date: draft.date, content: draft.content, details: draft.details.trim() || null,
      tagIds: writeTagIds(draft.tagIds), updatedAt: now,
      moods: joinMoodNames([...moodNames, ...draft.unknownMoods]),
      // 沒改時間就不寫，保留試算表裡看不懂、等使用者修改的內容。
      ...(original && original.time === draft.time ? {} : { time: draft.time || null }),
    };
    const main: TableWrite = found
      ? { table: 'lifeNotes', update: [changed(found, deleting ? deleted : values)] }
      : { table: 'lifeNotes', append: [{ ...values, id: draft.id, createdAt: now, createdVia: 'notes' }] };

    const personValues = new Map(mentionRows(draft.content, draft.linkedPeopleIds,
      draft.mentions.map((mention) => ({ ...mention, id: mention.personId }))).map(([personId, mentions]) => [personId, { personId, mentions }]));
    const placeValues = new Map(mentionRows(draft.content, draft.linkedPlaceIds,
      draft.placeMentions.map((mention) => ({ ...mention, id: mention.placeId }))).map(([placeId, mentions]) => [placeId, { placeId, mentions }]));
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
      sync('lifeNotePlaces', places, placeValues, (row) => valueText(row.values.placeId)),
      sync('lifeNoteDates', dates, dateValues, rowId),
    ]);
  }
}
