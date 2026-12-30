import type { RowUpdate, TableRow } from './backend';
import { newId } from './ids';

export const MOOD_KINDS = [
  { key: 'positive', label: '正向' },
  { key: 'neutral', label: '中性' },
  { key: 'negative', label: '負向' },
] as const;
export type MoodKind = typeof MOOD_KINDS[number]['key'];

export interface NoteMood {
  id: string;
  name: string;
  kind: MoodKind;
  sort: number;
  archived: boolean;
  /** 改名前的名稱。舊紀錄靠它對到同一種情緒。 */
  formerNames: string[];
}

export const moodKindLabel = (kind: MoodKind) => MOOD_KINDS.find((item) => item.key === kind)!.label;

// （2026-12-30 使用者決定：預設 14 種情緒及分類，之後都可自行調整。）
const DEFAULT_MOODS: [MoodKind, string[]][] = [
  ['positive', ['開心', '平靜', '期待', '感動', '滿足']],
  ['neutral', ['普通']],
  ['negative', ['生氣', '焦慮', '難過', '疲倦', '煩躁', '無奈', '失望', '孤單']],
];
export const defaultMoodRows = (now: number) => DEFAULT_MOODS.flatMap(([kind, names]) => names.map((name, index) => ({
  id: newId(now), name, kind: moodKindLabel(kind), sort: index + 1, createdAt: now, updatedAt: now,
})));

const SEPARATORS = /[、,，;；\n]/;
/** 試算表的情緒欄：多個名稱用頓號或逗號分開。 */
export const splitMoodNames = (value: unknown) =>
  [...new Set(String(value ?? '').split(SEPARATORS).map((name) => name.trim()).filter(Boolean))];
export const joinMoodNames = (names: string[]) => names.join('、') || null;

export function checkMoodName(input: string) {
  const name = input.trim();
  if (!name) throw new Error('請填情緒名稱');
  if (SEPARATORS.test(name)) throw new Error('情緒名稱不能包含頓號、逗號或分號');
  return name;
}

const text = (value: unknown) => String(value ?? '').trim();

/** repair 時補上使用者直接在試算表新增的列缺少的系統欄位。 */
export function decodeMoods(rows: TableRow[], now: number) {
  const moods: NoteMood[] = [];
  const issues: string[] = [];
  const update: RowUpdate[] = [];
  for (const row of rows) {
    if (row.empty || row.values.deletedAt != null || row.errors.includes('deletedAt')) continue;
    const name = text(row.values.name);
    const id = text(row.values.id) || newId(now);
    const kind = MOOD_KINDS.find((item) => item.label === text(row.values.kind))?.key;
    if (!name || SEPARATORS.test(name) || moods.some((mood) => mood.name === name || mood.id === id)) {
      issues.push(`lifeNoteMoods 第 ${row.rowNumber} 列的情緒名稱空白、重複或含有分隔符號`);
      continue;
    }
    if (!kind) issues.push(`lifeNoteMoods 第 ${row.rowNumber} 列「${name}」的分類請填正向、中性或負向，目前先當作中性`);
    if (!text(row.values.id)) update.push({ rowNumber: row.rowNumber, expectId: '', values: { id, createdAt: now, updatedAt: now } });
    moods.push({
      id, name, kind: kind ?? 'neutral', sort: typeof row.values.sort === 'number' ? row.values.sort : Infinity,
      archived: row.values.archived === true, formerNames: splitMoodNames(row.values.formerNames),
    });
  }
  // 固定依正向、中性、負向排列；同分類依使用者的順序。
  const rank = (mood: NoteMood) => MOOD_KINDS.findIndex((item) => item.key === mood.kind);
  moods.sort((a, b) => rank(a) - rank(b) || (a.sort === b.sort ? 0 : a.sort - b.sort));
  return { moods, issues, update };
}

/** 目前的名稱優先，再找改名前的名稱。 */
export const findMood = (moods: NoteMood[], name: string) =>
  moods.find((mood) => mood.name === name) ?? moods.find((mood) => mood.formerNames.includes(name));

/** 把情緒欄對成情緒；對不到的名稱原樣保留，提醒使用者修改。 */
export function readNoteMoods(value: unknown, moods: NoteMood[]) {
  const found: NoteMood[] = [];
  const unknownMoods: string[] = [];
  let renamed = false;
  for (const name of splitMoodNames(value)) {
    const mood = findMood(moods, name);
    if (!mood) unknownMoods.push(name);
    else {
      if (mood.name !== name) renamed = true;
      if (!found.includes(mood)) found.push(mood);
    }
  }
  return { found, unknownMoods, renamed };
}

/** 試算表直接輸入的時間可能讀成一天的比例（14:30 → 0.604…）。看不懂時回傳 null。 */
export function readNoteTime(value: unknown) {
  const raw = text(value);
  if (!raw) return '';
  const match = /^(\d{1,2})[:：](\d{2})(?:[:：]\d{2})?$/.exec(raw);
  let minutes = match && Number(match[1]) < 24 && Number(match[2]) < 60 ? Number(match[1]) * 60 + Number(match[2]) : null;
  if (minutes == null && /^0(\.\d+)?$/.test(raw)) minutes = Math.round(Number(raw) * 1440) % 1440;
  if (minutes == null) return null;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/**
 * 一天的情緒比例，合計為 1；沒有紀錄時回傳 null。
 * （2026-12-30 使用者決定：每筆等權，沒選心情算空白；同一筆有多種情緒時按各分類個數的比例分。）
 */
export function dayMoodShares(notes: { moods: Pick<NoteMood, 'kind'>[] }[]) {
  if (!notes.length) return null;
  const shares = { positive: 0, neutral: 0, negative: 0, blank: 0 };
  for (const { moods } of notes) {
    if (!moods.length) shares.blank += 1 / notes.length;
    for (const { kind } of moods) shares[kind] += 1 / moods.length / notes.length;
  }
  return shares;
}
