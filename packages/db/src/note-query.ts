import type { TableRow } from './backend';
import type { LifeNote } from './life-notes';
import { addDays, startOfDay } from './time';

/** 句子裡用來選人物、地點的快捷符號。 */
export interface NoteSymbols {
  person: string;
  place: string;
}
// （2026-12-30 使用者決定：人物預設 @、地點預設 &，都可自行修改。）
export const DEFAULT_NOTE_SYMBOLS: NoteSymbols = { person: '@', place: '&' };
export const NOTE_SYMBOL_KEYS = { person: 'personSymbol', place: 'placeSymbol' } as const;

/** 句子的分隔標點：出現後就不再搜尋，也不能當快捷符號。 */
const STOPS = '，。！？、;；';
const halfWidth = (value: string) => value.normalize('NFKC');

export function checkNoteSymbols(input: NoteSymbols): NoteSymbols {
  const symbols = { person: halfWidth(input.person.trim()), place: halfWidth(input.place.trim()) };
  for (const [label, symbol] of [['人物', symbols.person], ['地點', symbols.place]]) {
    if (!/^[\p{P}\p{S}]$/u.test(symbol) || [...STOPS].some((stop) => halfWidth(stop) === symbol)) {
      throw new Error(`${label}快捷符號請填一個符號，例如 @ 或 &，不能用文字、數字或句子的標點`);
    }
  }
  if (symbols.person === symbols.place) throw new Error('人物和地點的快捷符號不能相同');
  return symbols;
}

export function readNoteSymbols(rows: TableRow[]) {
  const valueOf = (key: string) => rows.filter((row) => !row.empty && row.values.deletedAt == null && row.values.key === key)
    .map((row) => String(row.values.value ?? '').trim()).find(Boolean);
  const symbols = {
    person: valueOf(NOTE_SYMBOL_KEYS.person) ?? DEFAULT_NOTE_SYMBOLS.person,
    place: valueOf(NOTE_SYMBOL_KEYS.place) ?? DEFAULT_NOTE_SYMBOLS.place,
  };
  try {
    return { symbols: checkNoteSymbols(symbols), issues: [] };
  } catch (error) {
    return { symbols: DEFAULT_NOTE_SYMBOLS, issues: [`lifeNoteSettings 的設定有誤，先使用 @ 和 &：${(error as Error).message}`] };
  }
}

export interface MentionTrigger {
  kind: keyof NoteSymbols;
  start: number;
  query: string;
}

/** 找出游標前正在輸入的快捷符號；全形、半形都算。沒有就回傳 null。 */
export function findMentionTrigger(content: string, caret: number, symbols: NoteSymbols): MentionTrigger | null {
  for (let start = caret - 1; start >= 0; start--) {
    const char = content[start];
    if (/[\r\n]/.test(char) || STOPS.includes(char)) return null;
    const symbol = halfWidth(char);
    const kind = symbol === symbols.person ? 'person' : symbol === symbols.place ? 'place' : null;
    // 前面接著英文或數字時是一般文字，例如 email 或 A&W。
    if (!kind || (start > 0 && !/[\s\p{P}\p{S}\p{Script=Han}]/u.test(content[start - 1]))) continue;
    const query = content.slice(start + 1, caret);
    // 「我 & 你」這類用法不跳選單。
    return kind === 'place' && /^\s/.test(query) ? null : { kind, start, query };
  }
  return null;
}

export type NoteDatePreset = 'all' | 'today' | 'week' | 'month' | 'year' | 'custom';
export interface NoteQuery {
  preset: NoteDatePreset;
  start: string;
  end: string;
  peopleIds: string[];
  placeIds: string[];
  tagIds: string[];
  moodIds: string[];
  text: string;
}
export const blankNoteQuery = (): NoteQuery => ({
  preset: 'all', start: '', end: '', peopleIds: [], placeIds: [], tagIds: [], moodIds: [], text: '',
});

/** 起訖日都包含；空白代表那一端不限。 */
export function noteQueryRange({ preset, start, end }: Pick<NoteQuery, 'preset' | 'start' | 'end'>, today: string) {
  if (preset === 'custom') return { start, end };
  if (preset === 'today') return { start: today, end: today };
  if (preset === 'week') {
    const first = addDays(today, -new Date(startOfDay(today)).getDay());
    return { start: first, end: addDays(first, 6) };
  }
  if (preset === 'month') return { start: `${today.slice(0, 7)}-01`, end: `${today.slice(0, 7)}-31` };
  if (preset === 'year') return { start: `${today.slice(0, 4)}-01-01`, end: `${today.slice(0, 4)}-12-31` };
  return { start: '', end: '' };
}

const wordsOf = (text: string) => text.toLocaleLowerCase().split(/\s+/).filter(Boolean);

export function hasNoteQuery(query: NoteQuery) {
  return (query.preset === 'custom' ? !!(query.start || query.end) : query.preset !== 'all') || wordsOf(query.text).length > 0 ||
    [query.peopleIds, query.placeIds, query.tagIds, query.moodIds].some((ids) => ids.length > 0);
}

/** （2026-12-30 使用者決定：同類條件符合任一即可，不同類條件須同時符合；沒有任何條件時不列結果。） */
export function searchNotes(notes: LifeNote[], query: NoteQuery, today: string) {
  if (!hasNoteQuery(query)) return [];
  const { start, end } = noteQueryRange(query, today);
  const words = wordsOf(query.text);
  const any = (wanted: string[], actual: string[]) => !wanted.length || wanted.some((id) => actual.includes(id));
  return notes.filter((note) => {
    const text = `${note.content}\n${note.details}`.toLocaleLowerCase();
    return (!start || note.date >= start) && (!end || note.date <= end) &&
      any(query.peopleIds, note.peopleIds) && any(query.placeIds, note.placeIds) &&
      any(query.tagIds, note.tagIds) && any(query.moodIds, note.moodIds) && words.every((word) => text.includes(word));
  });
}
