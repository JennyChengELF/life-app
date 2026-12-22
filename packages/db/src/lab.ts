/**
 * 健檢 / 檢驗的規則：項目清單、顏色標示（2026-11-17 確認）。
 * 資料存取在 health.ts 的 HealthStore。
 */
import type { Judge } from './vitals';

export const LAB_KINDS = ['健檢', '門診檢驗', '其他'] as const;
export type LabKind = (typeof LAB_KINDS)[number];

/** 糖化血色素：血糖頁會顯示 */
export const HBA1C_CODE = 'hba1c';
export const LAB_UNCATEGORIZED = '未分類';
export const LAB_INTERPRETATIONS = ['正常', '偏高', '偏低', '注意', '異常'] as const;
export type LabInterpretation = typeof LAB_INTERPRETATIONS[number];
export type LabQualifier = '<' | '>';

export interface LabReport {
  personId?: string | null;
  rowNumber: number;
  id: string;
  /** 檢驗日期 */
  date: string;
  kind: LabKind;
  place: string | null;
  note: string | null;
}

export interface LabItem {
  rowNumber: number;
  id: string;
  name: string;
  category: string;
  unit: string;
  type: '數字' | '文字';
  /** 預設正常範圍（報告沒印範圍時用） */
  refLow: number | null;
  refHigh: number | null;
  /** 明顯異常（紅色）：< redLow 或 ≥ redHigh */
  redLow: number | null;
  redHigh: number | null;
  /** 文字項目的選項 */
  options: string[];
  warnOptions: string[];
  badOptions: string[];
  sort: number;
  code: string | null;
  aliases?: string[];
  important?: boolean;
}

export interface LabResult {
  rowNumber: number;
  id: string;
  reportId: string;
  item: string;
  value: number | null;
  text: string | null;
  /** 報告上印的範圍 */
  refLow: number | null;
  refHigh: number | null;
  /** 這一項的檢驗日期（跨日的批次）；null = 和報告同一天 */
  date: string | null;
  note: string | null;
  qualifier?: LabQualifier | null;
  interpretation?: LabInterpretation | null;
}

// ───────────── 預設項目（成人常見；之後可改、可刪） ─────────────

type Seed = Partial<Omit<LabItem, 'rowNumber' | 'id' | 'sort' | 'name'>> & { name: string };
const URINE = { type: '文字' as const, options: ['−', '±', '+', '++', '+++', '++++'], warnOptions: ['±'], badOptions: ['+', '++', '+++', '++++'] };
const POS_NEG = { type: '文字' as const, options: ['陰性', '陽性'], badOptions: ['陽性'] };

// 2026-12-04 使用者決定：依報告分類，僅替能明確對應的項目補分類。
const LAB_CATEGORY_ITEMS = {
  血糖: ['空腹血糖', '飯前血糖', '飯後血糖', '糖化血色素 HbA1c', '糖化血色素', 'HbA1c'],
  血脂肪檢查: ['總膽固醇', '三酸甘油酯', '三酸甘油脂', '高密度膽固醇 HDL', '低密度膽固醇 LDL', 'HDL', 'LDL', 'TC', 'TG'],
  腎功能檢查: ['尿素氮 BUN', '尿素氮', 'BUN', '肌酸酐', '肌酐', 'CRE', '腎絲球過濾率', '估計腎絲球過濾率 eGFR', 'eGFR'],
  肝膽胰檢查: ['GOT (AST)', 'GPT (ALT)', 'GOT', 'GPT', 'AST', 'ALT', 'SGOT', 'SGPT', '麩草酸轉胺酶 GOT', '麩丙酮酸轉胺酶 GPT', '總膽紅素', '直接膽紅素', '鹼性磷酸酶', '白蛋白', '總蛋白'],
  血液常規檢查: ['血紅素', '血紅素 Hb', 'Hb', '白血球', '白血球 WBC', '紅血球', '紅血球 RBC', '血小板', '血小板 PLT', '血球容積比', 'WBC', 'RBC', 'PLT', 'HCT', 'MCV', 'MCH', 'MCHC'],
  白血球分類: ['嗜中性球', '淋巴球', '單核球', '嗜酸性球', '嗜鹼性球'],
  尿酸: ['尿酸', '尿酸 UA', 'UA'],
  甲狀腺: ['甲狀腺刺激素 TSH', '促甲狀腺素', 'TSH', '四碘游離甲狀腺素', 'FT4', 'TSH-R-Ab', 'ATA', 'AMIA'],
  肝炎: ['B型肝炎表面抗原', 'C型肝炎抗體'],
  腫瘤標記: ['甲型胎兒蛋白 AFP', '癌胚抗原 CEA', 'AFP', 'CEA'],
  尿液檢查: ['尿蛋白', '尿糖', '尿潛血', '尿液酸鹼值', '尿液微量白蛋白檢查', '尿液微量白蛋白', '微量白蛋白（尿液）', '尿白蛋白肌酸酐比 ACR', 'ACR', '尿膽紅素 BIL'],
  尿沉渣鏡檢: ['尿白血球', '尿紅血球', '尿白血球 WBC', '尿紅血球 RBC'],
  糞便檢查: ['糞便潛血'],
  電解質: ['鈉', '鉀', '氯', '鈣', '磷'],
  荷爾蒙: ['FSH', 'LH', 'E2', '黃體素', 'AMH', 'Beta HCG'],
  發炎指標: ['CRP', 'C反應蛋白'],
  眼科檢查: ['裸視', '矯正視力', '眼壓'],
  體格檢查: ['身高', '體重', '腰圍', '血壓'],
  '影像／其他檢查': ['胸部 X 光', '超音波', '心電圖', '眼底攝影', '胃鏡', '大腸鏡'],
};
const normalizeLabName = (name: string) => name.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
const defaultCategoryByName = new Map(Object.entries(LAB_CATEGORY_ITEMS).flatMap(([category, names]) =>
  names.map((name) => [normalizeLabName(name), category] as const),
));

export function defaultLabCategory(name: string, code?: string | null): string | undefined {
  return code === HBA1C_CODE ? '血糖' : defaultCategoryByName.get(normalizeLabName(name));
}

export function labItemMatches(item: LabItem, query: string): boolean {
  const needle = normalizeLabName(query);
  return !needle || [item.name, ...(item.aliases ?? [])].some((name) => normalizeLabName(name).includes(needle));
}

/** 同名可出現在不同檢驗區段；不明確時交給使用者選，避免血液與尿液合併。 */
export function resolveLabItem(items: LabItem[], name: string, category?: string | null): LabItem | null {
  const normalized = normalizeLabName(name);
  const section = (value: string) => {
    const normalized = normalizeLabName(value);
    return ({ 血液常規: '血液常規檢查', 血液檢查: '血液常規檢查', 血球常規: '血液常規檢查', 尿液: '尿液檢查', 尿液常規: '尿液檢查', 尿液常規檢查: '尿液檢查', 尿沉渣: '尿沉渣鏡檢', 尿沉渣檢查: '尿沉渣鏡檢', 血脂肪: '血脂肪檢查', 肝功能: '肝膽胰檢查', 腎功能: '腎功能檢查' } as Record<string, string>)[normalized] ?? normalized;
  };
  const candidates = items.filter((item) => !category || section(item.category) === section(category));
  const matches = candidates.filter((item) => [item.name, ...(item.aliases ?? [])].some((value) => normalizeLabName(value) === normalized));
  return matches.length === 1 ? matches[0] : null;
}

export function parseLabNumber(raw: string): { value: number | null; qualifier: LabQualifier | null } {
  const text = raw.trim().normalize('NFKC');
  if (!text) return { value: null, qualifier: null };
  const match = /^([<>])?\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)$/i.exec(text);
  if (!match) return { value: NaN, qualifier: null };
  return { value: Number(match[2]), qualifier: (match[1] || null) as LabQualifier | null };
}

export const formatLabValue = (r: Pick<LabResult, 'value' | 'text' | 'qualifier'>) => r.value != null ? `${r.qualifier ?? ''}${r.value}` : r.text ?? '';

/** 血糖頁以報告結果投影原始資料，避免再建立一筆血糖紀錄。 */
export function fastingLabResults(items: LabItem[], reports: LabReport[], results: LabResult[]) {
  const fastingItems = new Map(items.filter((item) => labItemMatches(item, '空腹血糖') || [item.name, ...(item.aliases ?? [])].some((name) => ['FPG', 'FBS'].includes(name.trim().toUpperCase()))).map((item) => [item.name, item]));
  const byId = new Map(reports.map((report) => [report.id, report]));
  return results.flatMap((result) => {
    const item = fastingItems.get(result.item), report = byId.get(result.reportId);
    return item && report && result.value != null ? [{ item, report, result, date: result.date ?? report.date, judge: judgeLab(result, item) }] : [];
  });
}

export function normalizeLabText(value: string) {
  const raw = value.trim();
  return /^[-−]\s*(?:\(.*\))?$/.test(raw) ? '−' : raw;
}

export interface LabPasteEntry { name: string; category: string; value: string; range: string; interpretation: LabInterpretation | null; note: string }
export function parseLabPaste(text: string): LabPasteEntry[] {
  const entries: LabPasteEntry[] = [];
  let category = '';
  let explicitCategory = false;
  for (const line of text.split(/\r?\n/)) {
    const cells = line.split('\t').map((cell) => cell.trim());
    if (!cells.some(Boolean)) continue;
    if (cells[0] === '分類' && ['項目', '檢驗項目'].includes(cells[1])) { explicitCategory = true; continue; }
    if (['項目', '檢驗項目'].includes(cells[0]) && ['數值', '結果'].includes(cells[1])) continue;
    if (cells.slice(1).every((cell) => !cell)) { category = cells[0]; continue; }
    const [name, value, range = '', flag = '', note = ''] = explicitCategory ? cells.slice(1) : cells;
    if (!name || !value) continue;
    const interpretation = LAB_INTERPRETATIONS.find((item) => item === flag) ?? (flag === '↑' || flag === 'H' ? '偏高' : flag === '↓' || flag === 'L' ? '偏低' : flag === '＊' || flag === '*' ? '注意' : null);
    entries.push({ category: explicitCategory ? cells[0] : category, name, value, range, interpretation, note: [note, flag && !interpretation ? flag : ''].filter(Boolean).join('；') });
  }
  return entries;
}

export function parseLabRange(raw: string): { low: number | null; high: number | null } {
  const text = raw.trim().normalize('NFKC');
  const number = '([+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+))';
  const both = new RegExp(`^${number}\\s*[-~–—至]\\s*${number}$`).exec(text);
  if (both) return { low: Number(both[1]), high: Number(both[2]) };
  const single = new RegExp(`^([<>≤≥])=?\\s*${number}$`).exec(text);
  return single ? { low: ['>', '≥'].includes(single[1]) ? Number(single[2]) : null, high: ['<', '≤'].includes(single[1]) ? Number(single[2]) : null } : { low: null, high: null };
}

export const DEFAULT_LAB_ITEMS: Seed[] = [
  { name: '空腹血糖', aliases: ['FPG', 'FBS'], important: true, unit: 'mg/dL', refLow: 70, refHigh: 99, redHigh: 126 },
  { name: '糖化血色素 HbA1c', aliases: ['糖化血色素', 'HbA1c'], important: true, unit: '%', refLow: 4, refHigh: 5.6, redHigh: 6.5, code: HBA1C_CODE },
  { name: '總膽固醇', aliases: ['TC'], important: true, unit: 'mg/dL', refHigh: 199, redHigh: 240 },
  { name: '三酸甘油酯', aliases: ['三酸甘油脂', 'TG'], important: true, unit: 'mg/dL', refHigh: 149, redHigh: 200 },
  { name: '高密度膽固醇 HDL', aliases: ['HDL'], important: true, unit: 'mg/dL', refLow: 40 },
  { name: '低密度膽固醇 LDL', aliases: ['LDL'], important: true, unit: 'mg/dL', refHigh: 129, redHigh: 160 },
  { name: '麩草酸轉胺酶 GOT', aliases: ['GOT (AST)', 'GOT', 'AST', 'SGOT'], important: true, unit: 'U/L', refHigh: 40 },
  { name: '麩丙酮酸轉胺酶 GPT', aliases: ['GPT (ALT)', 'GPT', 'ALT', 'SGPT', '麩丙酮酸轉胺酶'], important: true, unit: 'U/L', refHigh: 40 },
  { name: '肌酸酐', aliases: ['CRE', '肌酐'], important: true, unit: 'mg/dL', refLow: 0.6, refHigh: 1.3 },
  { name: '估計腎絲球過濾率 eGFR', aliases: ['腎絲球過濾率', 'eGFR'], important: true, unit: 'mL/min/1.73m²', refLow: 60, redLow: 30 },
  { name: '尿素氮 BUN', unit: 'mg/dL', refLow: 7, refHigh: 20 },
  { name: '尿酸', aliases: ['UA', '尿酸 UA'], important: true, unit: 'mg/dL', refLow: 3, refHigh: 7 },
  { name: '血紅素', aliases: ['Hb'], important: true, unit: 'g/dL', refLow: 12, refHigh: 16 },
  { name: '白血球', aliases: ['WBC'], important: true, unit: '10³/µL', refLow: 4, refHigh: 10 },
  { name: '紅血球', aliases: ['RBC'], unit: '10⁶/µL', refLow: 4, refHigh: 5.5 },
  { name: '血小板', aliases: ['PLT'], important: true, unit: '10³/µL', refLow: 150, refHigh: 400 },
  { name: '血球容積比', unit: '%', refLow: 36, refHigh: 48 },
  { name: '甲狀腺刺激素 TSH', unit: 'µIU/mL', refLow: 0.4, refHigh: 4 },
  { name: '甲型胎兒蛋白 AFP', unit: 'ng/mL', refHigh: 20 },
  { name: '癌胚抗原 CEA', unit: 'ng/mL', refHigh: 5 },
  { name: 'B型肝炎表面抗原', unit: '', ...POS_NEG },
  { name: 'C型肝炎抗體', unit: '', ...POS_NEG },
  { name: '尿蛋白', unit: '', ...URINE },
  { name: '尿糖', unit: '', ...URINE },
  { name: '尿潛血', unit: '', ...URINE },
  { name: '尿液酸鹼值', unit: '', refLow: 5, refHigh: 8 },
  { name: '尿液微量白蛋白', aliases: ['微量白蛋白（尿液）', '尿液微量白蛋白檢查'], important: true },
  { name: '尿白蛋白肌酸酐比 ACR', aliases: ['ACR'], important: true },
  { name: '尿白血球', aliases: ['白血球', 'WBC'] },
  { name: '尿紅血球', aliases: ['紅血球', 'RBC'] },
  { name: '糞便潛血', unit: '', ...POS_NEG },
];

// ───────────── 顏色標示 ─────────────

/** 用哪個範圍判斷：報告上印的優先，沒有才用項目的預設 */
export function rangeOf(r: Pick<LabResult, 'refLow' | 'refHigh'>, item: LabItem | null): { low: number | null; high: number | null; fromReport: boolean } {
  if (r.refLow != null || r.refHigh != null) return { low: r.refLow, high: r.refHigh, fromReport: true };
  return { low: item?.refLow ?? null, high: item?.refHigh ?? null, fromReport: false };
}

/**
 * 數字：範圍內 🟢；超出範圍 🟡 偏高 / 偏低；超過「明顯異常」界線 🔴。
 * 文字：badOptions 🔴 異常、warnOptions 🟡 注意、其他 🟢。沒有範圍可判斷 → null（不標）
 */
export function judgeLab(r: Pick<LabResult, 'value' | 'text' | 'refLow' | 'refHigh' | 'qualifier' | 'interpretation'>, item: LabItem | null): Judge | null {
  if (r.interpretation) return { level: r.interpretation === '正常' ? 'ok' : r.interpretation === '異常' ? 'bad' : 'warn', label: r.interpretation };
  if (r.text != null && r.value == null) {
    if (!item) return null;
    if (item.badOptions.includes(r.text)) return { level: 'bad', label: '異常' };
    if (item.warnOptions.includes(r.text)) return { level: 'warn', label: '注意' };
    return item.options.includes(r.text) ? { level: 'ok', label: '正常' } : null;
  }
  const v = r.value;
  if (v == null) return null;
  const { low, high, fromReport } = rangeOf(r, item);
  if (!r.qualifier && fromReport && (low == null || v >= low) && (high == null || v <= high)) return { level: 'ok', label: '正常' };
  if (r.qualifier) {
    if (r.qualifier === '<') {
      if (item?.redLow != null && v <= item.redLow) return { level: 'bad', label: '低' };
      if (low != null && v <= low) return { level: 'warn', label: '偏低' };
      if (low == null && high != null && v <= high) return { level: 'ok', label: '正常' };
    } else {
      if (item?.redHigh != null && v >= item.redHigh) return { level: 'bad', label: '高' };
      if (high != null && v >= high) return { level: 'warn', label: '偏高' };
      if (high == null && low != null && v >= low) return { level: 'ok', label: '正常' };
    }
    return null;
  }
  if (item?.redHigh != null && v >= item.redHigh) return { level: 'bad', label: '高' };
  if (item?.redLow != null && v < item.redLow) return { level: 'bad', label: '低' };
  if (low == null && high == null) return null;
  if (high != null && v > high) return { level: 'warn', label: '偏高' };
  if (low != null && v < low) return { level: 'warn', label: '偏低' };
  return { level: 'ok', label: '正常' };
}

/** 範圍顯示：70–99、< 200、> 40 */
export function rangeText(low: number | null, high: number | null): string {
  if (low != null && high != null) return `${low}–${high}`;
  if (high != null) return `≤ ${high}`;
  if (low != null) return `≥ ${low}`;
  return '';
}

export const splitOptions = (v: unknown): string[] =>
  typeof v === 'string'
    ? v
        .split(/[,，、]/)
        .map((x) => x.trim())
        .filter(Boolean)
    : [];
