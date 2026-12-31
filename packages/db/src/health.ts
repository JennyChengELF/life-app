/**
 * 健康 APP 的資料存取與規則：身體量測、偶爾量測、血壓、血糖、體溫。
 * 資料存在「生活APP-健康」試算表。血壓、血糖、體溫的判斷規則在 vitals.ts。
 */
import type { Backend, RowUpdate, RowValues, TableRow, TableWrite } from './backend';
import { newId } from './ids';
import { addSharedOrganization } from './shared-organizations';
import type { TableName } from './schema';
import { addDays, startOfDay, toDateKey } from './time';
import type { BloodGlucose, BloodPressure, BpPeriods, GlucoseMeal, GlucoseTiming, Temperature, TempKind, TempSite } from './vitals';
import type { LabItem, LabKind, LabReport, LabResult, LabQualifier, LabInterpretation } from './lab';
import { DEFAULT_LAB_ITEMS, defaultLabCategory, LAB_INTERPRETATIONS, LAB_KINDS, LAB_UNCATEGORIZED, normalizeLabText, parseLabNumber, resolveLabItem, splitOptions } from './lab';
import {
  BP_RANGE,
  DEFAULT_BP_PERIODS,
  formatRange,
  GLUCOSE_RANGE,
  GLUCOSE_TIMINGS,
  GLUCOSE_MEALS,
  parseRange,
  rangesOverlap,
  TEMP_KINDS,
  TEMP_RANGE,
  TEMP_SITES,
} from './vitals';

// ───────────── 身體量測的項目 ─────────────

export type BodyFieldKey =
  | 'kg'
  | 'bodyFatPct'
  | 'bodyFatKg'
  | 'visceralFatLevel'
  | 'bmi'
  | 'skeletalMusclePct'
  | 'skeletalMuscleKg'
  | 'muscleKg'
  | 'bodyAge'
  | 'bmrKcal';

/** 可以輸入的數值欄位（BMI 輸入的是體重計顯示的 bmiScale） */
export type BodyValueCol =
  | 'kg'
  | 'bodyFatPct'
  | 'bodyFatKg'
  | 'visceralFatLevel'
  | 'bmiScale'
  | 'skeletalMusclePct'
  | 'skeletalMuscleKg'
  | 'muscleKg'
  | 'bodyAge'
  | 'bmrKcal';

export interface BodyFieldDef {
  key: BodyFieldKey;
  /** 存在試算表的欄位 */
  col: BodyValueCol;
  label: string;
  unit: string;
  /** 輸入的小數位數 */
  decimals: number;
  min: number;
  max: number;
}

export const BODY_FIELDS: BodyFieldDef[] = [
  { key: 'kg', col: 'kg', label: '體重', unit: 'kg', decimals: 1, min: 2, max: 400 },
  { key: 'bodyFatPct', col: 'bodyFatPct', label: '體脂肪', unit: '%', decimals: 1, min: 1, max: 80 },
  { key: 'bodyFatKg', col: 'bodyFatKg', label: '體脂肪', unit: 'kg', decimals: 1, min: 0.5, max: 300 },
  { key: 'visceralFatLevel', col: 'visceralFatLevel', label: '內臟脂肪程度', unit: '', decimals: 1, min: 0.5, max: 60 },
  { key: 'bmi', col: 'bmiScale', label: 'BMI', unit: '', decimals: 1, min: 5, max: 90 },
  { key: 'skeletalMusclePct', col: 'skeletalMusclePct', label: '骨骼肌', unit: '%', decimals: 1, min: 1, max: 90 },
  { key: 'skeletalMuscleKg', col: 'skeletalMuscleKg', label: '骨骼肌', unit: 'kg', decimals: 1, min: 0.5, max: 200 },
  { key: 'muscleKg', col: 'muscleKg', label: '肌肉量', unit: 'kg', decimals: 1, min: 0.5, max: 250 },
  { key: 'bodyAge', col: 'bodyAge', label: '身體年齡', unit: '歲', decimals: 0, min: 1, max: 130 },
  { key: 'bmrKcal', col: 'bmrKcal', label: '基礎代謝', unit: 'kcal', decimals: 0, min: 200, max: 6000 },
];

export const bodyField = (key: BodyFieldKey) => BODY_FIELDS.find((f) => f.key === key)!;

/** 預設顯示的項目與順序（2026-11-17 確認；體脂肪、骨骼肌的 % 和 kg 都顯示） */
export const DEFAULT_BODY_FIELDS: BodyFieldKey[] = [
  'kg',
  'bodyFatPct',
  'bodyFatKg',
  'visceralFatLevel',
  'bmi',
  'skeletalMusclePct',
  'skeletalMuscleKg',
  'bodyAge',
  'bmrKcal',
];

/** 預設的偶爾量測項目（第一次使用時建立） */
export const HEIGHT_CODE = 'height';
export const DEFAULT_OCC_ITEMS: { name: string; unit: string; code?: string }[] = [
  { name: '身高', unit: 'cm', code: HEIGHT_CODE },
  { name: '胸圍', unit: 'cm' },
  { name: '上腹圍', unit: 'cm' },
  { name: '下腹圍', unit: 'cm' },
  { name: '腰圍', unit: 'cm' },
  { name: '臀圍', unit: 'cm' },
  { name: '右大腿', unit: 'cm' },
  { name: '左大腿', unit: 'cm' },
  { name: '右小腿', unit: 'cm' },
  { name: '左小腿', unit: 'cm' },
  { name: '右手臂', unit: 'cm' },
  { name: '左手臂', unit: 'cm' },
];

/** 體重計 BMI 和自動算的差這麼多才提醒（避免四捨五入誤差） */
export const BMI_TOLERANCE = 0.2;

/** 體重 × % 和填的 kg 差這麼多（kg）才提醒（四捨五入誤差最多約 0.1 kg） */
export const PCT_KG_TOLERANCE = 0.3;

/** 同一個東西有 % 和 kg 兩個欄位：體重 × % 應該等於 kg */
export const PCT_KG_PAIRS = [
  { key: 'bodyFat', label: '體脂肪', pct: 'bodyFatPct', kg: 'bodyFatKg', ok: 'bodyFatOk' },
  { key: 'skeletalMuscle', label: '骨骼肌', pct: 'skeletalMusclePct', kg: 'skeletalMuscleKg', ok: 'skeletalMuscleOk' },
] as const;
export type PctKgPair = (typeof PCT_KG_PAIRS)[number];
export type OkFlag = 'bmiOk' | PctKgPair['ok'];

// ───────────── 型別 ─────────────

export type BodyValues = Partial<Record<BodyValueCol, number | null>>;

/** 2026-11-21 使用者決定：身體量測依起床後／日間／睡前分開比較與畫趨勢。 */
export const BODY_TIMINGS = ['起床後', '日間', '睡前'] as const;
export type BodyTiming = (typeof BODY_TIMINGS)[number];

export interface BodyMeasurement extends BodyValues {
  labReportId?: string | null;
  personId?: string | null;
  rowNumber: number;
  id: string;
  time: number;
  date: string;
  timing: BodyTiming;
  kg: number;
  note: string | null;
  createdVia: string | null;
  /** 數值對不起來時，使用者確認不用改（體重計 BMI ≠ 自動算；體重 × % ≠ kg） */
  bmiOk: boolean;
  bodyFatOk: boolean;
  skeletalMuscleOk: boolean;
}

export interface OccItem {
  rowNumber: number;
  id: string;
  name: string;
  unit: string;
  sort: number;
  code: string | null;
}

export interface OccMeasurement {
  labReportId?: string | null;
  personId?: string | null;
  rowNumber: number;
  id: string;
  time: number;
  date: string;
  item: string;
  value: number;
  note: string | null;
}

export interface HealthSettings {
  /** 顯示哪些項目、順序 */
  bodyFields: BodyFieldKey[];
  /** 血壓 722 的早上 / 晚上時段 */
  bpPeriods: BpPeriods;
  /** 體溫的預設部位 */
  tempSite: Record<TempKind, TempSite>;
}

export const DEFAULT_TEMP_SITE: Record<TempKind, TempSite> = { 一般: '耳溫', 基礎: '口溫' };

export interface HealthIssue {
  table: TableName;
  rowNumber: number;
  id: string | null;
  raw: Record<string, unknown>;
  problems: string[];
}

/** 綜合 APP 共用的店家／機構，供健檢醫院選擇。 */
export interface HealthOrganization {
  rowNumber: number;
  name: string;
  kind: string | null;
  archived: boolean;
  sort: number | null;
}

export interface HealthPerson {
  id: string | null;
  name: string;
  color: string;
  enabled: boolean;
}

export const HEALTH_SELF_COLOR = '#2563eb';
export const HEALTH_FAMILY_COLOR = '#db2777';
const HEALTH_PERSON_KEY = 'health.person.';
const validPersonColor = (color: unknown): color is string => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color);

/** （2026-12-03 使用者決定：空白是自己；家人的量測、統計與健檢分開。） */
export const healthPersonId = (value: unknown): string | null => typeof value === 'string' ? value.trim() || null : null;
export const isOwnHealthRow = (row: TableRow) => healthPersonId(row.values.personId) === null;

/** 2026-11-23 使用者決定：健檢醫院只顯示醫療或尚未分類的啟用機構。 */
export function labOrganizationOptions(organizations: HealthOrganization[]): HealthOrganization[] {
  return organizations
    .filter((organization) => !organization.archived && (!organization.kind || organization.kind === '醫療'))
    .sort((a, b) => (a.sort ?? 1e9) - (b.sort ?? 1e9) || a.rowNumber - b.rowNumber);
}

export interface HealthSnapshot {
  people: HealthPerson[];
  availablePeople: { id: string; name: string; fullName: string | null }[];
  loadedAt: number;
  /** 依時間排序（舊 → 新） */
  body: BodyMeasurement[];
  /** 依排序 */
  items: OccItem[];
  /** 依時間排序（舊 → 新） */
  occ: OccMeasurement[];
  /** 依時間排序（舊 → 新） */
  bp: BloodPressure[];
  glucose: BloodGlucose[];
  temps: Temperature[];
  /** 健檢 / 檢驗：報告（依檢驗日期，舊 → 新）、項目清單（依排序）、結果 */
  labReports: LabReport[];
  labItems: LabItem[];
  labResults: LabResult[];
  /** 綜合 APP 的共用店家／機構（健檢表單會再篩選醫療或未分類）。 */
  organizations: HealthOrganization[];
  settings: HealthSettings;
  issues: HealthIssue[];
}

export function healthForPerson(snap: HealthSnapshot, personId: string | null): HealthSnapshot {
  const belongs = (record: { personId?: string | null }) => (record.personId ?? null) === personId;
  const labReports = snap.labReports.filter(belongs);
  const reportIds = new Set(labReports.map((report) => report.id));
  return {
    ...snap,
    body: snap.body.filter(belongs),
    occ: snap.occ.filter(belongs),
    bp: snap.bp.filter(belongs),
    glucose: snap.glucose.filter(belongs),
    temps: snap.temps.filter(belongs),
    labReports,
    labResults: snap.labResults.filter((result) => reportIds.has(result.reportId)),
  };
}

export function healthDayCounts(snap: HealthSnapshot): Map<string, number> {
  const counts = new Map<string, number>();
  const count = (date: string) => counts.set(date, (counts.get(date) ?? 0) + 1);
  for (const records of [snap.body, snap.bp, snap.glucose, snap.temps, snap.labReports, snap.occ]) {
    for (const record of records) count(record.date);
  }
  return counts;
}

// ───────────── 規則 ─────────────

export const round1 = (n: number) => Math.round(n * 10) / 10;

/** BMI = 體重 kg ÷ 身高 m²，取到小數一位 */
export function computeBmi(kg: number, heightCm: number): number {
  const m = heightCm / 100;
  return round1(kg / (m * m));
}

/**
 * 某個時間點用的身高：那個時間點以前最新的身高；
 * 如果那時還沒量過身高，用最早的一筆（例：先記了體重，後來才補填身高）。
 */
export function heightAt(snap: Pick<HealthSnapshot, 'items' | 'occ'>, time: number, personId: string | null = null): number | null {
  const item = snap.items.find((i) => i.code === HEIGHT_CODE);
  if (!item) return null;
  const hs = snap.occ.filter((o) => o.item === item.name && (o.personId ?? null) === personId);
  if (!hs.length) return null;
  let best: OccMeasurement | null = null;
  for (const h of hs) if (h.time <= time && (!best || h.time > best.time)) best = h;
  if (!best) best = hs.reduce((a, b) => (b.time < a.time ? b : a));
  return best.value;
}

export interface BmiInfo {
  /** 用身高算的（沒有身高 = null） */
  computed: number | null;
  height: number | null;
  /** 體重計顯示的 */
  scale: number | null;
  /** 兩個都有、差距 ≥ 0.2，而且還沒確認不用改 */
  mismatch: boolean;
}

export function bmiInfo(m: BodyMeasurement, snap: Pick<HealthSnapshot, 'items' | 'occ'>): BmiInfo {
  const height = heightAt(snap, m.time, m.personId ?? null);
  const computed = height ? computeBmi(m.kg, height) : null;
  const scale = m.bmiScale ?? null;
  const differs = computed != null && scale != null && Math.abs(computed - scale) >= BMI_TOLERANCE - 1e-9;
  return { computed, height, scale, mismatch: differs && !m.bmiOk };
}

export interface PctKgInfo {
  pair: PctKgPair;
  pct: number;
  kg: number;
  /** 體重 × % 算出來的 kg */
  kgFromPct: number;
  /** 體重和 kg 反推的 % */
  pctFromKg: number;
}

/** % 和 kg 都有、體重 × % 和 kg 差 ≥ 0.3 kg、而且還沒確認不用改的組 */
export function pctKgMismatches(m: BodyMeasurement): PctKgInfo[] {
  const out: PctKgInfo[] = [];
  for (const pair of PCT_KG_PAIRS) {
    const pct = m[pair.pct];
    const kg = m[pair.kg];
    if (pct == null || kg == null || m[pair.ok]) continue;
    const kgFromPct = Math.round(m.kg * pct * 10) / 1000;
    if (Math.abs(kgFromPct - kg) < PCT_KG_TOLERANCE - 1e-9) continue;
    out.push({ pair, pct, kg, kgFromPct, pctFromKg: Math.round((kg / m.kg) * 1000) / 10 });
  }
  return out;
}

/** 這筆有沒有數值對不起來（畫面提醒用）；回傳有問題的項目 */
export function mismatchFields(m: BodyMeasurement, snap: Pick<HealthSnapshot, 'items' | 'occ'>): BodyFieldKey[] {
  const keys: BodyFieldKey[] = bmiInfo(m, snap).mismatch ? ['bmi'] : [];
  for (const x of pctKgMismatches(m)) keys.push(x.pair.pct, x.pair.kg);
  return keys;
}

/** 畫面上顯示的值：BMI 優先用自動算的，沒有身高才用體重計的 */
export function bodyValue(m: BodyMeasurement, key: BodyFieldKey, snap: Pick<HealthSnapshot, 'items' | 'occ'>): number | null {
  if (key === 'bmi') {
    const b = bmiInfo(m, snap);
    return b.computed ?? b.scale;
  }
  return m[bodyField(key).col] ?? null;
}

/** 前一筆同時段、且有該項目數值的紀錄；不同時段不能互相比較。（2026-11-21 使用者決定） */
export function previousBodyValue(
  snap: Pick<HealthSnapshot, 'body' | 'items' | 'occ'>,
  m: BodyMeasurement,
  key: BodyFieldKey,
): number | null {
  const idx = snap.body.findIndex((item) => item.id === m.id);
  for (let i = idx - 1; i >= 0; i--) {
    if (snap.body[i].timing !== m.timing) continue;
    const value = bodyValue(snap.body[i], key, snap);
    if (value != null) return value;
  }
  return null;
}

export type BodyTrendPeriod = 'week' | 'month';

export interface BodyTrendInput {
  time: number;
  date: string;
  timing: BodyTiming;
  value: number;
}

export interface BodyTrendAverage {
  time: number;
  startDate: string;
  endDate: string;
  timing: BodyTiming;
  value: number;
  /** 實際有資料的天數；沒有量的日期不列入除數。 */
  days: number;
}

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/**
 * 身體量測的週／月平均：先平均同一天同一時段的多筆資料，再依實際有資料的天數平均。
 * 每週固定為星期日至星期六；跨月仍保留完整七天。（2026-11-21 使用者決定）
 */
export function bodyTrendAverages(points: BodyTrendInput[], period: BodyTrendPeriod): BodyTrendAverage[] {
  const daily = new Map<string, { date: string; timing: BodyTiming; values: number[] }>();
  for (const point of points) {
    const key = `${point.date}|${point.timing}`;
    const group = daily.get(key) ?? { date: point.date, timing: point.timing, values: [] };
    group.values.push(point.value);
    daily.set(key, group);
  }

  const buckets = new Map<string, { startDate: string; endDate: string; timing: BodyTiming; dailyValues: number[] }>();
  for (const day of daily.values()) {
    let startDate: string;
    let endDate: string;
    if (period === 'week') {
      const weekday = new Date(`${day.date}T00:00:00`).getDay();
      startDate = addDays(day.date, -weekday);
      endDate = addDays(startDate, 6);
    } else {
      startDate = `${day.date.slice(0, 7)}-01`;
      endDate = addDays(`${addDays(startDate, 32).slice(0, 7)}-01`, -1);
    }
    const key = `${startDate}|${day.timing}`;
    const bucket = buckets.get(key) ?? { startDate, endDate, timing: day.timing, dailyValues: [] };
    bucket.dailyValues.push(average(day.values));
    buckets.set(key, bucket);
  }

  return [...buckets.values()]
    .map((bucket) => ({
      time: startOfDay(bucket.startDate),
      startDate: bucket.startDate,
      endDate: bucket.endDate,
      timing: bucket.timing,
      value: average(bucket.dailyValues),
      days: bucket.dailyValues.length,
    }))
    .sort((a, b) => a.time - b.time || BODY_TIMINGS.indexOf(a.timing) - BODY_TIMINGS.indexOf(b.timing));
}

/** 設定值 → 項目清單（看不懂的忽略；體重一定要有） */
export function parseBodyFields(text: unknown): BodyFieldKey[] {
  if (typeof text !== 'string' || !text.trim()) return [...DEFAULT_BODY_FIELDS];
  const keys = text
    .split(',')
    .map((s) => s.trim())
    .filter((s, i, a): s is BodyFieldKey => BODY_FIELDS.some((f) => f.key === s) && a.indexOf(s) === i);
  if (!keys.includes('kg')) keys.unshift('kg');
  return keys;
}

// ───────────── 讀取時的整理 ─────────────

const str = (v: unknown) => (v == null ? null : String(v));
const num = (v: unknown) => (typeof v === 'number' ? v : null);
const isLive = (r: TableRow) => !r.empty && r.values.deletedAt == null;

function checkBodyRow(r: TableRow): string[] {
  const problems: string[] = [];
  if (r.errors.includes('time')) problems.push('時間格式看不懂（例：2026/11/17 07:30）');
  else if (num(r.values.time) == null) problems.push('沒有填時間');
  const kgDef = bodyField('kg');
  const kg = num(r.values.kg);
  if (r.errors.includes('kg')) problems.push('體重不是數字');
  else if (kg == null) problems.push('沒有填體重');
  else if (kg < kgDef.min || kg > kgDef.max) problems.push('體重的數值不合理');
  const timing = str(r.values.timing)?.trim();
  // 空白是舊資料，讀取時會自動補成「起床後」；只有填了未知內容才需要補齊。
  if (timing && !(BODY_TIMINGS as readonly string[]).includes(timing)) problems.push(`量測時段「${timing}」看不懂（請填：${BODY_TIMINGS.join('、')}）`);
  for (const f of BODY_FIELDS) {
    if (f.col === 'kg') continue;
    const label = f.key === 'bmi' ? 'BMI' : `${f.label}${f.unit ? ` ${f.unit}` : ''}`;
    if (r.errors.includes(f.col)) problems.push(`${label} 不是數字`);
    else {
      const v = num(r.values[f.col]);
      if (v != null && (v < f.min || v > f.max)) problems.push(`${label} 的數值不合理`);
    }
  }
  return problems;
}

function checkTime(r: TableRow, problems: string[]) {
  if (r.errors.includes('time')) problems.push('時間格式看不懂（例：2026/11/17 07:30）');
  else if (num(r.values.time) == null) problems.push('沒有填時間');
}

function checkNum(r: TableRow, col: string, label: string, [min, max]: readonly [number, number], required: boolean, problems: string[]) {
  const v = num(r.values[col]);
  if (r.errors.includes(col)) problems.push(`${label}不是數字`);
  else if (v == null) {
    if (required) problems.push(`沒有填${label}`);
  } else if (v < min || v > max) problems.push(`${label}的數值不合理`);
}

function checkChoice(r: TableRow, col: string, label: string, choices: readonly string[], required: boolean, problems: string[]) {
  const v = str(r.values[col])?.trim();
  if (!v) {
    if (required) problems.push(`沒有填${label}`);
  } else if (!choices.includes(v)) problems.push(`${label}「${v}」看不懂（請填：${choices.join('、')}）`);
}

function checkBpRow(r: TableRow): string[] {
  const p: string[] = [];
  checkTime(r, p);
  checkNum(r, 'systolic', '收縮壓', BP_RANGE.systolic, true, p);
  checkNum(r, 'diastolic', '舒張壓', BP_RANGE.diastolic, true, p);
  checkNum(r, 'pulse', '脈搏', BP_RANGE.pulse, false, p);
  if (!p.length && Number(r.values.diastolic) >= Number(r.values.systolic)) p.push('舒張壓（低）比收縮壓（高）還高，可能填反了');
  return p;
}

function checkGlucoseRow(r: TableRow): string[] {
  const p: string[] = [];
  checkTime(r, p);
  checkChoice(r, 'timing', '測量時機', GLUCOSE_TIMINGS, true, p);
  checkChoice(r, 'meal', '餐別', GLUCOSE_MEALS, false, p);
  checkNum(r, 'mgdl', '血糖', GLUCOSE_RANGE, true, p);
  return p;
}

function checkTempRow(r: TableRow): string[] {
  const p: string[] = [];
  checkTime(r, p);
  checkChoice(r, 'kind', '種類', TEMP_KINDS, true, p);
  checkChoice(r, 'site', '部位', TEMP_SITES, false, p);
  checkNum(r, 'celsius', '體溫', TEMP_RANGE, true, p);
  return p;
}

const baseOf = (r: TableRow) => ({
  personId: healthPersonId(r.values.personId),
  rowNumber: r.rowNumber,
  id: String(r.values.id),
  time: Number(r.values.time),
  date: String(r.values.date),
  note: str(r.values.note),
});

/** 補上使用者在試算表直接新增的列（id 等）、修正 date；有問題的列入「需要補齊」 */
function triage(
  table: TableName,
  rows: TableRow[],
  check: (r: TableRow) => string[],
  now: number,
): { valid: TableRow[]; fixes: RowUpdate[]; issues: HealthIssue[] } {
  const valid: TableRow[] = [];
  const fixes: RowUpdate[] = [];
  const issues: HealthIssue[] = [];
  for (const r of rows) {
    if (!isLive(r)) continue;
    const id = str(r.values.id);
    const problems = check(r);
    if (problems.length) {
      issues.push({ table, rowNumber: r.rowNumber, id, raw: r.raw, problems });
      continue;
    }
    const date = toDateKey(Number(r.values.time));
    if (!id) {
      const values: RowValues = { id: newId(now), date, createdVia: str(r.values.createdVia) ?? 'sheet', createdAt: now, updatedAt: now };
      fixes.push({ rowNumber: r.rowNumber, values, expectId: '' });
      valid.push({ ...r, values: { ...r.values, ...values } });
    } else {
      if (r.values.date !== date) fixes.push({ rowNumber: r.rowNumber, values: { date }, expectId: id });
      valid.push({ ...r, values: { ...r.values, date } });
    }
  }
  return { valid, fixes, issues };
}

function toBody(r: TableRow): BodyMeasurement {
  const m: BodyMeasurement = {
    labReportId: str(r.values.labReportId),
    personId: healthPersonId(r.values.personId),
    rowNumber: r.rowNumber,
    id: String(r.values.id),
    time: Number(r.values.time),
    date: String(r.values.date),
    timing: ((str(r.values.timing)?.trim() || '起床後') as BodyTiming),
    kg: Number(r.values.kg),
    note: str(r.values.note),
    createdVia: str(r.values.createdVia),
    bmiOk: r.values.bmiOk === true,
    bodyFatOk: r.values.bodyFatOk === true,
    skeletalMuscleOk: r.values.skeletalMuscleOk === true,
  };
  for (const f of BODY_FIELDS) if (f.col !== 'kg') m[f.col] = num(r.values[f.col]);
  return m;
}

/** 檢查輸入的數值；回傳整理過的值（小數位數依項目） */
export function cleanBodyValues(values: BodyValues): BodyValues {
  const out: BodyValues = {};
  for (const [col, v] of Object.entries(values) as [BodyValueCol, number | null | undefined][]) {
    const f = BODY_FIELDS.find((x) => x.col === col);
    if (!f || v === undefined) continue;
    if (v === null || Number.isNaN(v)) {
      if (col === 'kg') throw new Error('請輸入體重');
      out[col] = null;
      continue;
    }
    if (v < f.min || v > f.max) throw new Error(`${f.label}${f.unit ? `（${f.unit}）` : ''}的數值不合理`);
    const p = 10 ** f.decimals;
    out[col] = Math.round(v * p) / p;
  }
  return out;
}

export const validOccValue = (n: number) => Number.isFinite(n) && n > 0 && n < 100000;

function parseSettings(rows: TableRow[]): HealthSettings {
  const kv = new Map<string, unknown>();
  for (const r of rows) {
    const k = str(r.values.key)?.trim();
    if (k && !kv.has(k)) kv.set(k, r.values.value);
  }
  const defaults = { morning: parseRange(DEFAULT_BP_PERIODS.morning)!, evening: parseRange(DEFAULT_BP_PERIODS.evening)! };
  const morning = parseRange(kv.get('health.bpMorning')) ?? defaults.morning;
  const evening = parseRange(kv.get('health.bpEvening')) ?? defaults.evening;
  const site = (k: TempKind): TempSite => {
    const v = str(kv.get(`health.tempSite.${k}`))?.trim() ?? '';
    return (TEMP_SITES as readonly string[]).includes(v) ? (v as TempSite) : DEFAULT_TEMP_SITE[k];
  };
  return {
    bodyFields: parseBodyFields(kv.get('health.bodyFields')),
    // 試算表裡改成重疊的時段 → 用預設
    bpPeriods: rangesOverlap(morning, evening) ? defaults : { morning, evening },
    tempSite: { 一般: site('一般'), 基礎: site('基礎') },
  };
}

/** 檢查數值範圍；回傳四捨五入後的值 */
function checkRange(v: number, [min, max]: readonly [number, number], label: string, decimals = 0): number {
  if (!Number.isFinite(v)) throw new Error(`請輸入${label}`);
  if (v < min || v > max) throw new Error(`${label}的數值不合理`);
  const p = 10 ** decimals;
  return Math.round(v * p) / p;
}

export interface BpInput {
  systolic: number;
  diastolic: number;
  pulse: number | null;
}
export function cleanBp(v: BpInput): BpInput {
  const out = {
    systolic: checkRange(v.systolic, BP_RANGE.systolic, '收縮壓'),
    diastolic: checkRange(v.diastolic, BP_RANGE.diastolic, '舒張壓'),
    pulse: v.pulse == null ? null : checkRange(v.pulse, BP_RANGE.pulse, '脈搏'),
  };
  if (out.diastolic >= out.systolic) throw new Error('舒張壓（低）比收縮壓（高）還高，請確認是不是填反了');
  return out;
}

export interface GlucoseInput {
  timing: GlucoseTiming;
  meal?: GlucoseMeal | null;
  mgdl: number;
}
export function cleanGlucose(v: GlucoseInput): GlucoseInput {
  if (!GLUCOSE_TIMINGS.includes(v.timing)) throw new Error('請選測量時機');
  if (v.meal != null && !GLUCOSE_MEALS.includes(v.meal)) throw new Error('餐別看不懂');
  const meal = v.timing === '飯前' || v.timing === '飯後2小時' ? (v.meal ?? null) : null;
  return { timing: v.timing, meal, mgdl: checkRange(v.mgdl, GLUCOSE_RANGE, '血糖') };
}

export interface TempInput {
  kind: TempKind;
  site: TempSite | null;
  celsius: number;
}
export function cleanTemp(v: TempInput): TempInput {
  if (!TEMP_KINDS.includes(v.kind)) throw new Error('請選種類');
  if (v.site != null && !TEMP_SITES.includes(v.site)) throw new Error('部位看不懂');
  // 基礎體溫記到小數第 2 位
  return { kind: v.kind, site: v.site, celsius: checkRange(v.celsius, TEMP_RANGE, '體溫', v.kind === '基礎' ? 2 : 1) };
}

export type VitalTable = 'healthBloodPressure' | 'healthBloodGlucose' | 'healthTemperature';

// ───────────── 健檢 / 檢驗 ─────────────

function toLabItem(r: TableRow): LabItem {
  const v = r.values;
  return {
    rowNumber: r.rowNumber,
    id: String(v.id),
    name: String(v.name).trim(),
    category: str(v.category)?.trim() || LAB_UNCATEGORIZED,
    unit: str(v.unit)?.trim() ?? '',
    type: str(v.type)?.trim() === '文字' ? '文字' : '數字',
    refLow: num(v.refLow),
    refHigh: num(v.refHigh),
    redLow: num(v.redLow),
    redHigh: num(v.redHigh),
    options: splitOptions(v.options),
    warnOptions: splitOptions(v.warnOptions),
    badOptions: splitOptions(v.badOptions),
    sort: num(v.sort) ?? 0,
    code: str(v.code)?.trim() || null,
    aliases: splitOptions(v.aliases),
    important: v.important === true,
  };
}

/** 檢驗項目可以修改的欄位 */
export type LabItemInput = Pick<LabItem, 'name' | 'unit' | 'type' | 'refLow' | 'refHigh' | 'redLow' | 'redHigh' | 'options' | 'warnOptions' | 'badOptions'> & {
  category?: string;
  code?: string | null;
  aliases?: string[];
  important?: boolean;
};

function labItemValues(d: Partial<LabItemInput> & { name: string }): RowValues {
  return {
    name: d.name.trim(),
    category: d.category?.trim() || LAB_UNCATEGORIZED,
    unit: d.unit?.trim() ?? '',
    type: d.type ?? '數字',
    refLow: d.refLow ?? null,
    refHigh: d.refHigh ?? null,
    redLow: d.redLow ?? null,
    redHigh: d.redHigh ?? null,
    options: d.options?.join(',') || null,
    warnOptions: d.warnOptions?.join(',') || null,
    badOptions: d.badOptions?.join(',') || null,
    code: d.code ?? null,
    aliases: d.aliases?.map((alias) => alias.trim()).filter(Boolean).join(',') || null,
    important: d.important === true || null,
  };
}

export interface LabReportInput {
  personId?: string | null;
  date: string;
  kind: LabKind;
  place: string | null;
  note: string | null;
  measurements?: LabMeasurementsInput;
}

export interface LabMeasurementsInput {
  kg: number | null;
  height: number | null;
  waist: number | null;
  systolic: number | null;
  diastolic: number | null;
  pulse: number | null;
}
export interface LabPasteMapping { source: string; item: string; category: string; type: LabItem['type']; create: boolean }

/** 報告裡的一項；id 有值 = 修改原本的那一筆 */
export interface LabResultInput {
  id?: string;
  item: string;
  value: number | null;
  text: string | null;
  refLow: number | null;
  refHigh: number | null;
  qualifier?: LabQualifier | null;
  interpretation?: LabInterpretation | null;
  note?: string | null;
  date?: string | null;
}

const LAB_VALUE_LIMIT = 1e7;

function cleanResult(r: LabResultInput, items: LabItem[]): LabResultInput {
  const item = items.find((i) => i.name === r.item) ?? resolveLabItem(items, r.item);
  if (!item) throw new Error(`項目「${r.item}」不在檢驗項目清單裡`);
  const bad = (n: number | null) => n != null && (!Number.isFinite(n) || Math.abs(n) > LAB_VALUE_LIMIT);
  if (bad(r.value) || bad(r.refLow) || bad(r.refHigh)) throw new Error(`${r.item} 的數值不合理`);
  if (r.refLow != null && r.refHigh != null && r.refLow > r.refHigh) throw new Error(`${r.item} 的正常範圍下限比上限大`);
  if (r.interpretation && !LAB_INTERPRETATIONS.includes(r.interpretation)) throw new Error(`${r.item} 的報告判讀不正確`);
  if (r.qualifier && r.qualifier !== '<' && r.qualifier !== '>') throw new Error(`${r.item} 的數值符號不正確`);
  if (item.type === '文字') {
    const raw = r.text?.trim() ?? '';
    const text = normalizeLabText(raw);
    return { ...r, item: item.name, value: null, qualifier: null, text: text || null, ...(raw && raw !== text ? { note: [r.note, raw].filter(Boolean).join('；') } : {}) };
  }
  return { ...r, item: item.name, text: null };
}

/** 有填結果的才存 */
const hasResult = (r: LabResultInput) => r.value != null || !!r.text?.trim() || !!r.interpretation;

function checkLabItem(v: LabItemInput, existing: LabItem[], self: LabItem | null): LabItemInput {
  const name = v.name.trim();
  if (!name) throw new Error('請輸入項目名稱');
  if (existing.some((i) => i.id !== self?.id && i.name === name)) throw new Error('已經有這個項目了');
  const nums = [v.refLow, v.refHigh, v.redLow, v.redHigh];
  if (nums.some((n) => n != null && !Number.isFinite(n))) throw new Error('範圍要填數字');
  if (v.refLow != null && v.refHigh != null && v.refLow > v.refHigh) throw new Error('正常範圍的下限比上限大');
  if (v.type === '文字') {
    if (!v.options.length && (v.warnOptions.length || v.badOptions.length)) throw new Error('請先填文字選項');
    const unknown = [...v.warnOptions, ...v.badOptions].find((o) => !v.options.includes(o));
    if (unknown) throw new Error(`「${unknown}」不在選項裡`);
  }
  return { ...v, name };
}

// ───────────── 資料存取 ─────────────

export class HealthStore {
  async addLabOrganization(name: string) {
    const org = await addSharedOrganization(this.b, name, '醫療');
    if (org.archived || (org.kind && org.kind !== '醫療')) throw new Error('這個名稱已存在，但不是可選的醫院／診所');
    return org.name;
  }

  /** 讀取會順便寫入（補齊、建立預設資料），一次只跑一個 */
  private loadQueue: Promise<unknown> = Promise.resolve();

  constructor(
    private b: Backend,
    private via = 'health',
  ) {}

  load(now = Date.now()): Promise<HealthSnapshot> {
    const p = this.loadQueue.then(() => this.loadNow(now));
    this.loadQueue = p.catch(() => undefined);
    return p;
  }

  private async loadNow(now: number): Promise<HealthSnapshot> {
    const [bodyRows, itemRows, occRows, setRows, bpRows, gluRows, tempRows, repRows, labItemRows, resRows, organizationRows, peopleRows] = await Promise.all([
      this.b.read('healthBodyMeasurements'),
      this.b.read('healthOccasionalItems'),
      this.b.read('healthOccasionalMeasurements'),
      this.b.read('healthSettings'),
      this.b.read('healthBloodPressure'),
      this.b.read('healthBloodGlucose'),
      this.b.read('healthTemperature'),
      this.b.read('healthLabReports'),
      this.b.read('healthLabItems'),
      this.b.read('healthLabResults'),
      this.b.read('hubOrganizations'),
      this.via === 'health' ? this.b.read('hubPeople') : [],
    ]);
    const lab = await this.loadLab(repRows, labItemRows, resRows, now);

    const items = await this.ensureItems(itemRows, now);

    const bt = triage('healthBodyMeasurements', bodyRows, checkBodyRow, now);
    // 2026-11-21 使用者決定：既有未分類的身體量測全部先設為「起床後」，之後可自行修改。
    for (const row of bt.valid) {
      if (str(row.values.timing)?.trim()) continue;
      row.values.timing = '起床後';
      const existing = bt.fixes.find((fix) => fix.rowNumber === row.rowNumber);
      if (existing) existing.values.timing = '起床後';
      else bt.fixes.push({ rowNumber: row.rowNumber, values: { timing: '起床後', updatedAt: now }, expectId: String(row.values.id) });
    }
    const ot = triage(
      'healthOccasionalMeasurements',
      occRows,
      (r) => {
        const problems: string[] = [];
        if (r.errors.includes('time')) problems.push('時間格式看不懂（例：2026/11/17 07:30）');
        else if (num(r.values.time) == null) problems.push('沒有填時間');
        const item = str(r.values.item)?.trim();
        if (!item) problems.push('沒有填項目');
        else if (!items.some((i) => i.name === item)) problems.push(`項目「${item}」不在項目清單裡（請先在 APP 設定新增，或改成清單裡的名稱）`);
        if (r.errors.includes('value')) problems.push('數值不是數字');
        else if (num(r.values.value) == null) problems.push('沒有填數值');
        else if (!validOccValue(Number(r.values.value))) problems.push('數值不合理');
        return problems;
      },
      now,
    );
    const pt = triage('healthBloodPressure', bpRows, checkBpRow, now);
    const gt = triage('healthBloodGlucose', gluRows, checkGlucoseRow, now);
    const tt = triage('healthTemperature', tempRows, checkTempRow, now);
    const measurementFixes = [
      { table: 'healthBodyMeasurements' as const, update: bt.fixes },
      { table: 'healthOccasionalMeasurements' as const, update: ot.fixes },
      { table: 'healthBloodPressure' as const, update: pt.fixes },
      { table: 'healthBloodGlucose' as const, update: gt.fixes },
      { table: 'healthTemperature' as const, update: tt.fixes },
    ].filter(({ update }) => update.length);
    if (measurementFixes.length && this.b.writeBatch) await this.b.writeBatch(measurementFixes);
    else for (const { table, update } of measurementFixes) await this.b.update(table, update);
    const byTime = (a: { time: number }, b: { time: number }) => a.time - b.time;
    const bp: BloodPressure[] = pt.valid
      .map((r) => ({ ...baseOf(r), labReportId: str(r.values.labReportId), systolic: Number(r.values.systolic), diastolic: Number(r.values.diastolic), pulse: num(r.values.pulse) }))
      .sort(byTime);
    const glucose: BloodGlucose[] = gt.valid
      .map((r) => ({ ...baseOf(r), timing: String(r.values.timing).trim() as GlucoseTiming, meal: (str(r.values.meal)?.trim() || null) as GlucoseMeal | null, mgdl: Number(r.values.mgdl) }))
      .sort(byTime);
    const temps: Temperature[] = tt.valid
      .map((r) => ({
        ...baseOf(r),
        kind: String(r.values.kind).trim() as TempKind,
        site: (str(r.values.site)?.trim() || null) as TempSite | null,
        celsius: Number(r.values.celsius),
      }))
      .sort(byTime);

    const body = bt.valid.map(toBody).sort((a, b) => a.time - b.time);
    const occ: OccMeasurement[] = ot.valid
      .map((r) => ({
        labReportId: str(r.values.labReportId),
        personId: healthPersonId(r.values.personId),
        rowNumber: r.rowNumber,
        id: String(r.values.id),
        time: Number(r.values.time),
        date: String(r.values.date),
        item: String(r.values.item).trim(),
        value: Number(r.values.value),
        note: str(r.values.note),
      }))
      .sort((a, b) => a.time - b.time);

    const organizations: HealthOrganization[] = organizationRows
      .filter(isLive)
      .map((row) => ({
        rowNumber: row.rowNumber,
        name: str(row.values.name)?.trim() ?? '',
        kind: str(row.values.kind)?.trim() || null,
        archived: row.values.archived === true,
        sort: num(row.values.sort),
      }))
      .filter((organization) => !!organization.name);

    const snapshot: HealthSnapshot = {
      loadedAt: now,
      body,
      items,
      occ,
      bp,
      glucose,
      temps,
      labReports: lab.reports,
      labItems: lab.items,
      labResults: lab.results,
      organizations,
      ...await this.loadRecordPeople(peopleRows, setRows, [...body, ...occ, ...bp, ...glucose, ...temps, ...lab.reports], now),
      settings: parseSettings(setRows),
      issues: [...bt.issues, ...ot.issues, ...pt.issues, ...gt.issues, ...tt.issues, ...lab.issues],
    };
    // （2026-12-03 使用者決定：綜合首頁與它的提醒只使用自己的量測。）
    return this.via === 'hub' ? healthForPerson(snapshot, null) : snapshot;
  }

  private async loadRecordPeople(
    rows: TableRow[],
    settings: TableRow[],
    records: { personId?: string | null }[],
    now: number,
  ) {
    const shared = new Map<string, { name: string; fullName: string | null; active: boolean }>();
    const fixes: RowUpdate[] = [];
    const names = new Set<string>();
    for (const row of rows.filter(isLive)) {
      const name = str(row.values.name)?.trim();
      if (!name || names.has(name) || row.values.isSelf === true) continue;
      names.add(name);
      const currentId = healthPersonId(row.values.id);
      const id = currentId ?? newId(now);
      if (!currentId) fixes.push({ rowNumber: row.rowNumber, expectId: '', values: { id, createdAt: now, updatedAt: now } });
      shared.set(id, { name, fullName: str(row.values.fullName)?.trim() || null, active: row.values.archived !== true });
    }
    if (fixes.length) await this.b.update('hubPeople', fixes);

    const self: HealthPerson = { id: null, name: '我自己', color: HEALTH_SELF_COLOR, enabled: true };
    const people: HealthPerson[] = [self];
    const configured = new Set<string>();
    for (const row of settings.filter(isLive)) {
      const key = str(row.values.key);
      if (!key?.startsWith(HEALTH_PERSON_KEY)) continue;
      try {
        const saved = JSON.parse(String(row.values.value));
        if (!saved || typeof saved !== 'object') continue;
        const id = key.slice(HEALTH_PERSON_KEY.length);
        if (!id) {
          if (validPersonColor(saved.color)) self.color = saved.color;
          continue;
        }
        if (configured.has(id)) continue;
        configured.add(id);
        const person = shared.get(id);
        people.push({
          id,
          name: person?.name ?? (typeof saved.name === 'string' && saved.name.trim() ? saved.name : '未找到人物'),
          color: validPersonColor(saved.color) ? saved.color : HEALTH_FAMILY_COLOR,
          enabled: person?.active === true && saved.enabled === true,
        });
      } catch {
        // 試算表的設定格式有誤時，其餘紀錄仍可讀取。
      }
    }
    for (const { personId } of records) {
      if (!personId || configured.has(personId)) continue;
      configured.add(personId);
      people.push({ id: personId, name: shared.get(personId)?.name ?? '未找到人物', color: HEALTH_FAMILY_COLOR, enabled: false });
    }
    const availablePeople = [...shared].filter(([, person]) => person.active).map(([id, { name, fullName }]) => ({ id, name, fullName }));
    return { people, availablePeople };
  }

  /** （2026-12-03 使用者決定：從共用人物加入，選色與啟停只存健康設定。） */
  async saveRecordPerson(person: HealthPerson) {
    if (!validPersonColor(person.color)) throw new Error('請選擇有效的顏色');
    const { id, name, color, enabled } = person;
    await this.saveSetting(HEALTH_PERSON_KEY + (id ?? ''), JSON.stringify({ name, color, enabled: id == null || enabled }));
  }

  /** 健檢：項目清單（第一次建立預設項目）、報告、結果；補齊在試算表直接新增的列 */
  private async loadLab(repRows: TableRow[], itemRows: TableRow[], resRows: TableRow[], now: number) {
    const items = await this.ensureLabItems(itemRows, now);
    const issues: HealthIssue[] = [];
    const fill = (r: TableRow): RowValues | null =>
      r.values.id ? null : { id: newId(now), createdVia: str(r.values.createdVia) ?? 'sheet', createdAt: now, updatedAt: now };

    const repFixes: RowUpdate[] = [];
    const reports: LabReport[] = [];
    for (const r of repRows) {
      if (!isLive(r)) continue;
      const problems: string[] = [];
      const date = str(r.values.date);
      if (r.errors.includes('date')) problems.push('檢驗日期看不懂（例：2026/11/17）');
      else if (!date) problems.push('沒有填檢驗日期');
      const kind = str(r.values.kind)?.trim() || '健檢';
      if (!(LAB_KINDS as readonly string[]).includes(kind)) problems.push(`種類「${kind}」看不懂（請填：${LAB_KINDS.join('、')}）`);
      if (problems.length) {
        issues.push({ table: 'healthLabReports', rowNumber: r.rowNumber, id: str(r.values.id), raw: r.raw, problems });
        continue;
      }
      const f = fill(r);
      if (f) repFixes.push({ rowNumber: r.rowNumber, values: f, expectId: '' });
      reports.push({
        personId: healthPersonId(r.values.personId),
        rowNumber: r.rowNumber,
        id: String(f?.id ?? r.values.id),
        date: date!,
        kind: kind as LabKind,
        place: str(r.values.place)?.trim() || null,
        note: str(r.values.note),
      });
    }

    const resFixes: RowUpdate[] = [];
    const results: LabResult[] = [];
    for (const r of resRows) {
      if (!isLive(r)) continue;
      const problems: string[] = [];
      const reportId = str(r.values.reportId)?.trim();
      if (!reportId) problems.push('沒有填 reportId（哪一份報告）');
      else if (!reports.some((x) => x.id === reportId)) problems.push(`找不到報告「${reportId}」`);
      const name = str(r.values.item)?.trim();
      const item = items.find((i) => i.name === name) ?? (name ? resolveLabItem(items, name) : null);
      if (!name) problems.push('沒有填項目');
      else if (!item) problems.push(`項目「${name}」不在檢驗項目清單裡（請先在 APP 新增，或改成清單裡的名稱）`);
      const rawText = str(r.values.text)?.trim() || null;
      const text = rawText ? normalizeLabText(rawText) : null;
      const needsParsing = r.errors.includes('value') || typeof r.values.value === 'string';
      const parsed = needsParsing ? parseLabNumber(String(r.raw.value ?? '')) : { value: num(r.values.value), qualifier: null };
      const qualifier = (str(r.values.qualifier) || parsed.qualifier) as LabQualifier | null;
      const interpretation = str(r.values.interpretation) as LabInterpretation | null;
      if (Number.isNaN(parsed.value)) problems.push('數值不是數字');
      else if (parsed.value == null && !text && !interpretation) problems.push('沒有填結果（數值或文字）');
      if (qualifier && qualifier !== '<' && qualifier !== '>') problems.push('數值比較符號看不懂');
      if (interpretation && !LAB_INTERPRETATIONS.includes(interpretation)) problems.push('報告判讀看不懂');
      for (const c of ['refLow', 'refHigh']) if (r.errors.includes(c)) problems.push(`${c} 不是數字`);
      if (r.errors.includes('date')) problems.push('檢驗日期看不懂（例：2026/11/17）');
      if (problems.length) {
        issues.push({ table: 'healthLabResults', rowNumber: r.rowNumber, id: str(r.values.id), raw: r.raw, problems });
        continue;
      }
      const f = fill(r);
      const fixes: RowValues = { ...(f ?? {}) };
      let note = str(r.values.note);
      if (item?.name !== name) fixes.item = item!.name;
      if (needsParsing && parsed.value != null) Object.assign(fixes, { value: parsed.value, qualifier });
      if (rawText && rawText !== text) { note = [note, rawText].filter(Boolean).join('；'); Object.assign(fixes, { text, note }); }
      if (Object.keys(fixes).length) resFixes.push({ rowNumber: r.rowNumber, values: { ...fixes, updatedAt: now }, expectId: String(r.values.id ?? '') });
      results.push({
        rowNumber: r.rowNumber,
        id: String(f?.id ?? r.values.id),
        reportId: reportId!,
        item: item!.name,
        value: parsed.value,
        text,
        qualifier,
        interpretation,
        refLow: num(r.values.refLow),
        refHigh: num(r.values.refHigh),
        date: str(r.values.date),
        note,
      });
    }
    if (repFixes.length) await this.b.update('healthLabReports', repFixes);
    if (resFixes.length) await this.b.update('healthLabResults', resFixes);
    reports.sort((a, b) => a.date.localeCompare(b.date) || a.rowNumber - b.rowNumber);
    return { reports, items, results, issues };
  }

  /** 檢驗項目清單；第一次使用時建立預設項目；同名的只留第一個 */
  private async ensureLabItems(rows: TableRow[], now: number): Promise<LabItem[]> {
    const all = rows
      .filter((r) => isLive(r) && str(r.values.name)?.trim())
      .sort((a, b) => (num(a.values.sort) ?? 0) - (num(b.values.sort) ?? 0) || a.rowNumber - b.rowNumber);
    const items: LabItem[] = [];
    const updates: RowUpdate[] = [];
    for (const row of all) {
      const oldId = str(row.values.id) || '';
      const id = oldId || newId(now);
      const item = toLabItem({ ...row, values: { ...row.values, id } });
      const values: RowValues = oldId ? {} : { id, createdAt: row.values.createdAt ?? now, updatedAt: now };
      if (items.some((existing) => existing.name === item.name)) {
        updates.push({ rowNumber: item.rowNumber, values: { ...values, deletedAt: now, updatedAt: now }, expectId: oldId });
        continue;
      }
      const category = str(row.values.category)?.trim() ? undefined : defaultLabCategory(item.name, item.code);
      if (category) {
        item.category = category;
        Object.assign(values, { category, updatedAt: now });
      }
      if (Object.keys(values).length) updates.push({ rowNumber: item.rowNumber, values, expectId: oldId });
      items.push(item);
    }
    if (updates.length) await this.b.update('healthLabItems', updates);
    if (items.length || rows.some((r) => !r.empty)) return items;
    const seed = DEFAULT_LAB_ITEMS.map((d, i) => ({
      ...labItemValues({ ...d, category: defaultLabCategory(d.name, d.code) }), sort: i, id: newId(now), createdAt: now, updatedAt: now,
    }));
    const rowNums = await this.b.append('healthLabItems', seed);
    return seed.map((v, i) => toLabItem({ rowNumber: rowNums[i], values: v, errors: [], raw: {}, empty: false }));
  }

  /** 項目清單；第一次使用（清單是空的）時建立預設項目；同名的只留第一個 */
  private async ensureItems(rows: TableRow[], now: number): Promise<OccItem[]> {
    // 2026-12-03 使用者回報：直接在試算表新增的項目也要自動補齊系統欄位，不能因為沒有 id 而被忽略。
    const fixes: RowUpdate[] = [];
    const all: OccItem[] = rows
      .filter((r) => isLive(r) && str(r.values.name)?.trim())
      .map((r) => {
        const existingId = str(r.values.id)?.trim();
        const id = existingId || newId(now);
        if (!existingId) {
          const values = { id, createdAt: now, updatedAt: now };
          fixes.push({ rowNumber: r.rowNumber, values, expectId: '' });
          Object.assign(r.values, values);
        }
        return {
          rowNumber: r.rowNumber,
          id,
          name: String(r.values.name).trim(),
          unit: str(r.values.unit)?.trim() ?? '',
          sort: num(r.values.sort) ?? 0,
          code: str(r.values.code)?.trim() || null,
        };
      })
      .sort((a, b) => a.sort - b.sort || a.rowNumber - b.rowNumber);
    if (fixes.length) await this.b.update('healthOccasionalItems', fixes);
    const items: OccItem[] = [];
    const dupes: RowUpdate[] = [];
    for (const i of all) {
      if (items.some((x) => x.name === i.name)) dupes.push({ rowNumber: i.rowNumber, values: { deletedAt: now, updatedAt: now }, expectId: i.id });
      else items.push(i);
    }
    if (dupes.length) await this.b.update('healthOccasionalItems', dupes);
    if (items.length || rows.some((r) => !r.empty)) return items;
    const seed = DEFAULT_OCC_ITEMS.map((d, i) => ({ name: d.name, unit: d.unit, code: d.code ?? null, sort: i, id: newId(now), createdAt: now, updatedAt: now }));
    const rowNums = await this.b.append('healthOccasionalItems', seed);
    return seed.map((d, i) => ({ rowNumber: rowNums[i], id: d.id, name: d.name, unit: d.unit, sort: d.sort, code: d.code }));
  }

  // ───── 身體量測 ─────

  async addBody(values: BodyValues & { kg: number }, time = Date.now(), note: string | null = null, timing: BodyTiming = '起床後', personId: string | null = null): Promise<string> {
    const clean = cleanBodyValues(values);
    if (!BODY_TIMINGS.includes(timing)) throw new Error('請選量測時段');
    const now = Date.now();
    const id = newId(now);
    await this.b.append('healthBodyMeasurements', [
      { ...clean, time, timing, personId, note: note?.trim() || null, date: toDateKey(time), createdVia: this.via, id, createdAt: now, updatedAt: now },
    ]);
    return id;
  }

/**
   * 修改一筆。m 帶完整的舊資料時，只有數值真的改了才重新比對（清掉「不用改」）；
   * 只帶 rowNumber、id 時，有傳的相關欄位都當作改了。
   */
  async updateBody(
    m: Pick<BodyMeasurement, 'rowNumber' | 'id'> & Partial<BodyMeasurement>,
    patch: BodyValues & { time?: number; timing?: BodyTiming; note?: string | null; personId?: string | null } & Partial<Record<OkFlag, boolean>>,
  ) {
    const { time, timing, note, personId, bmiOk, bodyFatOk, skeletalMuscleOk, ...vals } = patch;
    const clean = cleanBodyValues(vals);
    const values: RowValues = { ...clean, updatedAt: Date.now() };
    if (time !== undefined) Object.assign(values, { time, date: toDateKey(time) });
    if (timing !== undefined) {
      if (!BODY_TIMINGS.includes(timing)) throw new Error('請選量測時段');
      values.timing = timing;
    }
    if (note !== undefined) values.note = note?.trim() || null;
    if (personId !== undefined) values.personId = personId;
    const changed = (col: BodyValueCol) => col in clean && (!(col in m) || (m[col] ?? null) !== (clean[col] ?? null));
    const flags: [OkFlag, boolean | undefined, BodyValueCol[]][] = [
      ['bmiOk', bmiOk, ['kg', 'bmiScale']],
      ...PCT_KG_PAIRS.map((p): [OkFlag, boolean | undefined, BodyValueCol[]] => [p.ok, p.ok === 'bodyFatOk' ? bodyFatOk : skeletalMuscleOk, ['kg', p.pct, p.kg]]),
    ];
    for (const [flag, given, cols] of flags) {
      if (given !== undefined) values[flag] = given;
      // 相關數值改了 → 重新比對
      else if (cols.some(changed) || (flag === 'bmiOk' && personId !== undefined && personId !== (m.personId ?? null))) values[flag] = null;
    }
    await this.b.update('healthBodyMeasurements', [{ rowNumber: m.rowNumber, values, expectId: m.id }]);
  }

  async deleteBody(m: Pick<BodyMeasurement, 'rowNumber' | 'id'>) {
    const now = Date.now();
    await this.b.update('healthBodyMeasurements', [{ rowNumber: m.rowNumber, values: { deletedAt: now, updatedAt: now }, expectId: m.id }]);
  }

  // ───── 血壓、血糖、體溫 ─────

  async addBp(v: BpInput, time = Date.now(), note: string | null = null, personId: string | null = null) {
    return this.addVital('healthBloodPressure', { ...cleanBp(v), personId }, time, note);
  }
  async updateBp(r: Pick<BloodPressure, 'rowNumber' | 'id'>, v: BpInput, time: number, note: string | null, personId?: string | null) {
    return this.updateVital('healthBloodPressure', r, { ...cleanBp(v), ...(personId === undefined ? {} : { personId }) }, time, note);
  }
  async addGlucose(v: GlucoseInput, time = Date.now(), note: string | null = null, personId: string | null = null) {
    return this.addVital('healthBloodGlucose', { ...cleanGlucose(v), personId }, time, note);
  }
  async updateGlucose(r: Pick<BloodGlucose, 'rowNumber' | 'id'>, v: GlucoseInput, time: number, note: string | null, personId?: string | null) {
    return this.updateVital('healthBloodGlucose', r, { ...cleanGlucose(v), ...(personId === undefined ? {} : { personId }) }, time, note);
  }
  async addTemp(v: TempInput, time = Date.now(), note: string | null = null, personId: string | null = null) {
    return this.addVital('healthTemperature', { ...cleanTemp(v), personId }, time, note);
  }
  async updateTemp(r: Pick<Temperature, 'rowNumber' | 'id'>, v: TempInput, time: number, note: string | null, personId?: string | null) {
    return this.updateVital('healthTemperature', r, { ...cleanTemp(v), ...(personId === undefined ? {} : { personId }) }, time, note);
  }

  async deleteVital(table: VitalTable, r: { rowNumber: number; id: string }) {
    const now = Date.now();
    await this.b.update(table, [{ rowNumber: r.rowNumber, values: { deletedAt: now, updatedAt: now }, expectId: r.id }]);
  }

  private async addVital(table: VitalTable, values: RowValues, time: number, note: string | null) {
    if (time > Date.now() + 5 * 60000) throw new Error('時間不能是未來');
    const now = Date.now();
    const id = newId(now);
    await this.b.append(table, [{ ...values, time, note: note?.trim() || null, date: toDateKey(time), createdVia: this.via, id, createdAt: now, updatedAt: now }]);
    return id;
  }

  private async updateVital(table: VitalTable, r: { rowNumber: number; id: string }, values: RowValues, time: number, note: string | null) {
    if (time > Date.now() + 5 * 60000) throw new Error('時間不能是未來');
    const v: RowValues = { ...values, time, date: toDateKey(time), note: note?.trim() || null, updatedAt: Date.now() };
    await this.b.update(table, [{ rowNumber: r.rowNumber, values: v, expectId: r.id }]);
  }

  // ───── 健檢 / 檢驗 ─────

  /**
   * 新增或修改一份報告和它的結果。
   * 修改時：rows 裡有 id 的更新、沒有 id 的新增、原本有但 rows 沒有（或沒填結果）的刪除
   */
  async saveLabReport(
    input: LabReportInput,
    rows: LabResultInput[],
    items: LabItem[],
    existing?: { report: LabReport; results: LabResult[] },
  ): Promise<string> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error('請輸入檢驗日期');
    if (!LAB_KINDS.includes(input.kind)) throw new Error('請選種類');
    const filled = rows.filter(hasResult).map((r) => cleanResult(r, items));
    if (!filled.length && (!input.measurements || Object.values(input.measurements).every((value) => value == null))) throw new Error('請至少填一個項目的結果');
    const names = filled.map((r) => r.item);
    const dup = names.find((n, i) => names.indexOf(n) !== i);
    if (dup) throw new Error(`「${dup}」重複了`);
    const now = Date.now();
    const report: RowValues = { date: input.date, kind: input.kind, place: input.place?.trim() || null, note: input.note?.trim() || null, updatedAt: now };
    if (input.personId !== undefined || !existing) report.personId = input.personId ?? null;
    const resultValues = (r: LabResultInput): RowValues => ({ item: r.item, value: r.value, text: r.text, refLow: r.refLow, refHigh: r.refHigh,
      qualifier: r.qualifier ?? null, interpretation: r.interpretation ?? null,
      ...(r.note !== undefined ? { note: r.note?.trim() || null } : {}), ...(r.date !== undefined ? { date: r.date || null } : {}), updatedAt: now });

    let reportId: string;
    const updates: RowUpdate[] = [];
    const appends: RowValues[] = [];
    let reportWrite: TableWrite;
    if (existing) {
      reportId = existing.report.id;
      reportWrite = { table: 'healthLabReports', update: [{ rowNumber: existing.report.rowNumber, values: report, expectId: reportId }] };
      for (const old of existing.results) {
        const row = filled.find((r) => r.id === old.id);
        updates.push(
          row
            ? { rowNumber: old.rowNumber, values: resultValues(row), expectId: old.id }
            : { rowNumber: old.rowNumber, values: { deletedAt: now, updatedAt: now }, expectId: old.id },
        );
      }
    } else {
      reportId = newId(now);
      reportWrite = { table: 'healthLabReports', append: [{ ...report, id: reportId, createdVia: this.via, createdAt: now }] };
    }
    for (const r of filled) {
      if (r.id && existing?.results.some((x) => x.id === r.id)) continue;
      appends.push({ ...resultValues(r), reportId, createdVia: this.via, id: newId(now), createdAt: now });
    }
    const writes: TableWrite[] = [reportWrite, { table: 'healthLabResults', update: updates, append: appends }];
    if (input.measurements) writes.push(...await this.labMeasurementWrites(reportId, input, now, !!existing));
    if (!this.b.writeBatch) throw new Error('資料來源不支援一次儲存健檢報告及連動量測');
    await this.b.writeBatch(writes, { atomic: true });
    return reportId;
  }

  /** （2026-12-22 使用者決定）健檢量測寫入原本的三個功能，以報告 ID 連結；修改時更新原列。 */
  private async labMeasurementWrites(reportId: string, input: LabReportInput, now: number, editing: boolean): Promise<TableWrite[]> {
    const m = input.measurements!;
    const time = startOfDay(input.date) + 12 * 3600e3;
    const common = { labReportId: reportId, personId: input.personId ?? null, time, date: input.date, updatedAt: now };
    const append = (values: RowValues) => ({ ...common, ...values, id: newId(now), createdVia: this.via, createdAt: now });
    const tables = ['healthBodyMeasurements', 'healthOccasionalMeasurements', 'healthBloodPressure'] as const;
    const linked = editing ? await Promise.all(tables.map(async (table) => (await this.b.read(table)).filter((row) => isLive(row) && row.values.labReportId === reportId))) : [[], [], []];
    const writes: TableWrite[] = [];
    const update = (row: TableRow, values: RowValues): RowUpdate => ({ rowNumber: row.rowNumber, expectId: String(row.values.id ?? ''), values });
    const sync = (table: typeof tables[number], old: TableRow[], next: RowValues[], key?: string) => {
      const adds: RowValues[] = [], changes: RowUpdate[] = [];
      const remaining = [...old];
      for (const value of next) {
        const index = remaining.findIndex((row) => !key || row.values[key] === value[key]);
        if (index < 0) adds.push(append(value));
        else changes.push(update(remaining.splice(index, 1)[0], { ...common, ...value }));
      }
      // 清除報告中的量測時解除連結，保留已建立的健康紀錄。
      changes.push(...remaining.map((row) => update(row, { labReportId: null, updatedAt: now })));
      if (adds.length || changes.length) writes.push({ table, append: adds, update: changes });
    };
    const body = m.kg == null ? [] : [{ ...cleanBodyValues({ kg: m.kg }), ...(linked[0].length ? {} : { timing: '日間' }) }];
    sync(tables[0], linked[0], body);
    const dimensions: RowValues[] = [];
    if (m.height != null || m.waist != null) {
      const items = (await this.b.read('healthOccasionalItems')).filter(isLive);
      const adds: RowValues[] = [];
      for (const [label, code, value] of [['身高', 'height', m.height], ['腰圍', null, m.waist]] as const) {
        if (value == null) continue;
        if (!validOccValue(value)) throw new Error(`${label} 的數值不合理`);
        const item = items.find((row) => code ? row.values.code === code : row.values.name === label) ?? items.find((row) => row.values.name === label);
        const name = str(item?.values.name) || label;
        if (!item) adds.push({ name, unit: 'cm', code, id: newId(now), createdAt: now, updatedAt: now, sort: items.length + adds.length });
        dimensions.push({ item: name, value });
      }
      if (adds.length) writes.push({ table: 'healthOccasionalItems', append: adds });
    }
    sync(tables[1], linked[1], dimensions, 'item');
    const hasBp = m.systolic != null || m.diastolic != null || m.pulse != null;
    if (hasBp && (m.systolic == null || m.diastolic == null)) throw new Error('健檢血壓請填收縮壓與舒張壓');
    sync(tables[2], linked[2], hasBp ? [{ ...cleanBp({ systolic: m.systolic!, diastolic: m.diastolic!, pulse: m.pulse }) }] : []);
    return writes;
  }

  /** 刪除報告和它所有的結果 */
  async deleteLabReport(report: LabReport, results: LabResult[]) {
    const now = Date.now();
    const del = { deletedAt: now, updatedAt: now };
    const mine = results.filter((r) => r.reportId === report.id);
    const tables = ['healthBodyMeasurements', 'healthOccasionalMeasurements', 'healthBloodPressure'] as const;
    const linked = await Promise.all(tables.map(async (table) => ({ table, update: (await this.b.read(table)).filter((r) => isLive(r) && r.values.labReportId === report.id)
      .map((r) => ({ rowNumber: r.rowNumber, expectId: String(r.values.id ?? ''), values: { labReportId: null, updatedAt: now } })) })));
    if (!this.b.writeBatch) throw new Error('資料來源不支援一次更新健檢報告');
    await this.b.writeBatch([{ table: 'healthLabResults', update: mine.map((r) => ({ rowNumber: r.rowNumber, values: del, expectId: r.id })) },
      { table: 'healthLabReports', update: [{ rowNumber: report.rowNumber, values: del, expectId: report.id }] }, ...linked], { atomic: true });
  }

  async addLabItem(input: LabItemInput, existing: LabItem[]) {
    const v = checkLabItem(input, existing, null);
    const now = Date.now();
    const sort = Math.max(-1, ...existing.map((i) => i.sort)) + 1;
    await this.b.append('healthLabItems', [{ ...labItemValues({ ...v, category: v.category?.trim() || defaultLabCategory(v.name, v.code) }), sort, id: newId(now), createdAt: now, updatedAt: now }]);
  }

  /** 貼上預覽確認後，一次寫入新項目與對過的別名。 */
  async applyLabPasteMappings(mappings: LabPasteMapping[]): Promise<LabItem[]> {
    const now = Date.now();
    const items = await this.ensureLabItems(await this.b.read('healthLabItems'), now);
    const updates = new Map<string, RowUpdate>();
    const appends = new Map<string, RowValues>();
    const byName = new Map(items.map((item) => [item.name, item]));
    for (const mapping of mappings) {
      const name = mapping.item.trim(), source = mapping.source.trim();
      if (!name || !source) throw new Error('請確認每一列的檢驗項目');
      let item = byName.get(name);
      if (!item) {
        if (!mapping.create) throw new Error(`找不到項目「${name}」`);
        if (!mapping.category.trim()) throw new Error(`請選擇「${name}」的分類`);
        const values = { ...labItemValues({ name, category: mapping.category, type: mapping.type, aliases: source !== name ? [source] : [] }),
          id: newId(now), sort: Math.max(0, ...items.map((entry) => entry.sort)) + appends.size + 1, createdAt: now, updatedAt: now };
        item = toLabItem({ rowNumber: 0, values, raw: {}, errors: [], empty: false });
        byName.set(name, item);
        appends.set(item.id, values);
      } else if (mapping.create && !appends.has(item.id)) throw new Error(`「${name}」已存在，請改選既有項目`);
      if (source !== name && !item.aliases?.includes(source)) {
        item.aliases = [...(item.aliases ?? []), source];
        const aliases = item.aliases.join(',');
        if (appends.has(item.id)) appends.get(item.id)!.aliases = aliases;
        else updates.set(item.id, { rowNumber: item.rowNumber, expectId: item.id, values: { aliases, updatedAt: now } });
      }
    }
    if (updates.size || appends.size) {
      if (!this.b.writeBatch) throw new Error('資料來源不支援批次更新檢驗項目');
      await this.b.writeBatch([{ table: 'healthLabItems', update: [...updates.values()], append: [...appends.values()] }]);
    }
    return this.ensureLabItems(await this.b.read('healthLabItems'), now);
  }

  /** 修改項目；改名時已記的結果一起改 */
  async updateLabItem(item: LabItem, input: LabItemInput, existing: LabItem[]) {
    const v = checkLabItem(input, existing, item);
    const now = Date.now();
    const aliases = [...new Set([...(v.aliases ?? item.aliases ?? []), ...(v.name !== item.name ? [item.name] : [])])];
    await this.b.update('healthLabItems', [{ rowNumber: item.rowNumber, values: { ...labItemValues({ ...v, aliases, important: v.important ?? item.important, category: v.category ?? item.category, code: item.code }), updatedAt: now }, expectId: item.id }]);
    if (v.name.trim() !== item.name) {
      const rows = await this.b.read('healthLabResults');
      const updates: RowUpdate[] = rows
        .filter((r) => str(r.values.item)?.trim() === item.name && r.values.id)
        .map((r) => ({ rowNumber: r.rowNumber, values: { item: v.name.trim(), updatedAt: now }, expectId: String(r.values.id) }));
      if (updates.length) await this.b.update('healthLabResults', updates);
    }
  }

  /** 已經有結果的項目不能刪 */
  async deleteLabItem(item: LabItem, results: LabResult[]) {
    if (item.code) throw new Error(`「${item.name}」是 APP 內建項目，不能刪除`);
    if (results.some((r) => r.item === item.name)) throw new Error(`「${item.name}」已經有檢驗結果，不能刪除`);
    const now = Date.now();
    await this.b.update('healthLabItems', [{ rowNumber: item.rowNumber, values: { deletedAt: now, updatedAt: now }, expectId: item.id }]);
  }

  // ───── 偶爾量測 ─────

  /** 一次記多個項目（同一個時間） */
  async addOcc(entries: { item: string; value: number }[], time = Date.now(), note: string | null = null, personId: string | null = null) {
    if (!entries.length) throw new Error('請至少填一個項目');
    for (const e of entries) if (!validOccValue(e.value)) throw new Error(`${e.item} 的數值不合理`);
    const now = Date.now();
    await this.b.append(
      'healthOccasionalMeasurements',
      entries.map((e) => ({
        personId,
        time,
        item: e.item,
        value: e.value,
        note: note?.trim() || null,
        date: toDateKey(time),
        createdVia: this.via,
        id: newId(now),
        createdAt: now,
        updatedAt: now,
      })),
    );
  }

  async updateOcc(o: Pick<OccMeasurement, 'rowNumber' | 'id'>, patch: { time?: number; value?: number; note?: string | null; personId?: string | null }) {
    if (patch.value !== undefined && !validOccValue(patch.value)) throw new Error('數值不合理');
    const values: RowValues = { updatedAt: Date.now() };
    if (patch.value !== undefined) values.value = patch.value;
    if (patch.time !== undefined) Object.assign(values, { time: patch.time, date: toDateKey(patch.time) });
    if (patch.note !== undefined) values.note = patch.note?.trim() || null;
    if (patch.personId !== undefined) values.personId = patch.personId;
    await this.b.update('healthOccasionalMeasurements', [{ rowNumber: o.rowNumber, values, expectId: o.id }]);
  }

  async deleteOcc(o: Pick<OccMeasurement, 'rowNumber' | 'id'>) {
    const now = Date.now();
    await this.b.update('healthOccasionalMeasurements', [{ rowNumber: o.rowNumber, values: { deletedAt: now, updatedAt: now }, expectId: o.id }]);
  }

  // ───── 偶爾量測的項目清單 ─────

  async addItem(name: string, unit: string, existing: OccItem[]) {
    const n = name.trim();
    if (!n) throw new Error('請輸入項目名稱');
    if (existing.some((i) => i.name === n)) throw new Error('已經有這個項目了');
    const now = Date.now();
    const sort = Math.max(-1, ...existing.map((i) => i.sort)) + 1;
    await this.b.append('healthOccasionalItems', [{ name: n, unit: unit.trim(), sort, id: newId(now), createdAt: now, updatedAt: now }]);
  }

  /** 改名稱 / 單位；改名時紀錄裡用舊名稱的也一起改 */
  async updateItem(item: OccItem, patch: { name?: string; unit?: string }, existing: OccItem[]) {
    const now = Date.now();
    const values: RowValues = { updatedAt: now };
    let rename: string | null = null;
    if (patch.name !== undefined) {
      const n = patch.name.trim();
      if (!n) throw new Error('請輸入項目名稱');
      if (existing.some((i) => i.id !== item.id && i.name === n)) throw new Error('已經有這個項目了');
      if (n !== item.name) rename = values.name = n;
    }
    if (patch.unit !== undefined) values.unit = patch.unit.trim();
    await this.b.update('healthOccasionalItems', [{ rowNumber: item.rowNumber, values, expectId: item.id }]);
    if (rename) {
      const rows = await this.b.read('healthOccasionalMeasurements');
      const updates: RowUpdate[] = rows
        .filter((r) => str(r.values.item)?.trim() === item.name && r.values.id)
        .map((r) => ({ rowNumber: r.rowNumber, values: { item: rename, updatedAt: now }, expectId: String(r.values.id) }));
      if (updates.length) await this.b.update('healthOccasionalMeasurements', updates);
    }
  }

  /** 刪除只是不出現在選單；已記的紀錄保留 */
  async deleteItem(item: OccItem, occ: OccMeasurement[]) {
    if (item.code === HEIGHT_CODE) throw new Error('身高用來算 BMI，不能刪除');
    if (occ.some((o) => o.item === item.name)) throw new Error(`「${item.name}」已經有紀錄，不能刪除（請先刪除紀錄）`);
    const now = Date.now();
    await this.b.update('healthOccasionalItems', [{ rowNumber: item.rowNumber, values: { deletedAt: now, updatedAt: now }, expectId: item.id }]);
  }

  /** 依新的順序重新編排序號 */
  async reorderItems(ordered: OccItem[]) {
    const now = Date.now();
    const updates: RowUpdate[] = ordered
      .map((i, idx) => ({ i, idx }))
      .filter(({ i, idx }) => i.sort !== idx)
      .map(({ i, idx }) => ({ rowNumber: i.rowNumber, values: { sort: idx, updatedAt: now }, expectId: i.id }));
    if (updates.length) await this.b.update('healthOccasionalItems', updates);
  }

  // ───── 設定 ─────

  async saveBodyFields(keys: BodyFieldKey[]) {
    await this.saveSetting('health.bodyFields', parseBodyFields(keys.join(',')).join(','));
  }

  /** 血壓 722 的時段（不能重疊） */
  async saveBpPeriods(p: BpPeriods) {
    if (rangesOverlap(p.morning, p.evening)) throw new Error('早上和晚上的時段重疊了');
    await this.saveSetting('health.bpMorning', formatRange(p.morning));
    await this.saveSetting('health.bpEvening', formatRange(p.evening));
  }

  async saveTempSite(kind: TempKind, site: TempSite) {
    await this.saveSetting(`health.tempSite.${kind}`, site);
  }

  private async saveSetting(key: string, value: string) {
    const rows = await this.b.read('healthSettings');
    const row = rows.find((r) => str(r.values.key)?.trim() === key);
    if (row) await this.b.update('healthSettings', [{ rowNumber: row.rowNumber, values: { value } }]);
    else await this.b.append('healthSettings', [{ key, value }]);
  }

  // ───── 需要補齊 ─────

  /** 不要這一列（標記為刪除） */
  async discardIssue(issue: HealthIssue) {
    const now = Date.now();
    await this.b.update(issue.table, [{ rowNumber: issue.rowNumber, values: { deletedAt: now, updatedAt: now }, expectId: issue.id ?? '' }]);
  }
}
