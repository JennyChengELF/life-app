/** 健康試算表中的共用身體狀況。 */
import type { Backend, RowUpdate, RowValues, TableRow } from './backend';
import { newId } from './ids';
import type { TableName } from './schema';
import { toDateKey } from './time';
import { isOwnHealthRow } from './health';
import { BOWEL_OBSERVATION_CATEGORY, BOWEL_OBSERVATION_ITEMS, canonicalConditionName } from './bowel-observations';

export const CONDITION_SEVERITIES = ['輕微', '中等', '嚴重'] as const;
export type ConditionSeverity = (typeof CONDITION_SEVERITIES)[number];
export type ConditionApp = 'health' | 'period' | 'bowel';
export const conditionFlag = { health: 'showInHealth', period: 'showInPeriod', bowel: 'showInBowel' } as const;

export interface ConditionItem {
  rowNumber: number;
  id: string;
  name: string;
  showInHealth: boolean;
  showInPeriod: boolean;
  showInBowel: boolean;
  sort: number;
  archived: boolean;
  category: string | null;
  note: string | null;
}

export interface ConditionLog {
  rowNumber: number;
  id: string;
  time: number | null;
  date: string;
  symptom: string;
  severity: ConditionSeverity | null;
  note: string | null;
  createdVia: string | null;
  personId: string | null;
  groupId: string | null;
  groupTime: number | null;
  bowelId: string | null;
  useBowelTime: boolean;
}

export interface ConditionIssue {
  table: TableName;
  rowNumber: number;
  id: string | null;
  raw: Record<string, unknown>;
  problems: string[];
}

export interface ConditionSnapshot {
  loadedAt: number;
  items: ConditionItem[];
  logs: ConditionLog[];
  weights: ConditionWeight[];
  issues: ConditionIssue[];
}

export interface ConditionWeight {
  time: number;
  date: string;
  kg: number;
}

export interface ConditionLogDraft {
  id?: string;
  rowNumber?: number;
  newId?: string;
  symptom: string;
  severity: ConditionSeverity | null;
  note: string | null;
  time: number | null;
  useBowelTime?: boolean;
}

const periodDefaults = new Set('下腹痛、腹脹、脹氣、腹部絞痛、頭痛、腰痠、腰痛、乳房脹痛、噁心、疲倦、頭暈、水腫、長痘、睡不好'.split('、'));
const bowelDefaults = new Set('下腹痛、腹痛、腹脹、脹氣、腹部絞痛、腸鳴、放屁多、拉肚子'.split('、'));
const starterNotes: Record<string, string> = {
  頭暈: '可描述頭昏、飄浮或站不穩的感覺，以及當時在做什麼。',
  暈眩: '可記下是否感覺自己或周圍在轉動。',
  眼前發黑: '可記下視野是否短暫變暗，以及發生時的姿勢。',
};

/** （2026-12-05 使用者決定：六類只用於建置清單，選擇器一律讀試算表。） */
export const DEFAULT_CONDITION_ITEMS = [
  ['頭部與神經', '頭痛、頭暈、暈眩、眼前發黑、記憶力減退、精神不集中／反應變慢'],
  ['筋骨與行動', '腰痠、腰痛、背痛、肩頸痠痛、右肩痛、左肩痛、右膝痛、左膝痛、關節僵硬、手麻、腳麻、小腿抽筋、走路沒力、走路會偏、步態不穩／差點跌倒'],
  ['消化與排便', '下腹痛、腹痛、腹脹、脹氣、腹部絞痛、腸鳴、噁心、放屁多、拉肚子、饑餓感、胃痛、胃酸逆流、食慾不振'],
  ['呼吸道與感冒', '喉嚨痛、流鼻水、鼻塞、咳嗽、發燒、畏寒、全身痠痛'],
  ['心肺與代謝', '手抖、冒冷汗、心悸、胸悶、容易喘／氣短'],
  ['全身／皮膚與婦科', '疲倦、睡不好、水腫、長痘、脣疱疹、乳房脹痛'],
  [BOWEL_OBSERVATION_CATEGORY, BOWEL_OBSERVATION_ITEMS.join('、')],
].flatMap(([category, names]) => names.split('、').map((name) => ({
  name, category, note: starterNotes[name] ?? null, showInHealth: category !== BOWEL_OBSERVATION_CATEGORY,
  showInPeriod: periodDefaults.has(name), showInBowel: category === BOWEL_OBSERVATION_CATEGORY || bowelDefaults.has(name),
})));

const SEED_KEY = 'health.conditionSeedVersion';
const SEED_VERSION = 3;
const str = (v: unknown) => (v == null ? null : String(v));
const live = (r: TableRow) => !r.empty && r.values.deletedAt == null;
const asBool = (v: unknown) => v === true;
const asNum = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const cleanText = (v: unknown) => str(v)?.trim() || null;
const isOriginalItem = (name: string) => periodDefaults.has(name) || name === '腸鳴';

export function conditionCounts(logs: readonly ConditionLog[], personId: string | null) {
  const counts = new Map<string, number>();
  for (const log of logs) {
    if (log.personId === personId) counts.set(log.symptom, (counts.get(log.symptom) ?? 0) + 1);
  }
  return counts;
}

export const conditionGroupKey = (log: ConditionLog) => log.groupId ?? log.bowelId ?? log.id;
export const conditionGroupTime = (log: ConditionLog) => log.groupId ? log.groupTime : log.time;

/** （2026-12-05 使用者決定：健康日曆依本次時間，其次取最早的症狀時間。） */
export function conditionTimelineTime(logs: readonly ConditionLog[]): number | null {
  const groupTime = logs[0]?.groupTime;
  if (groupTime != null) return groupTime;
  return logs.reduce<number | null>((earliest, log) =>
    log.time != null && (earliest == null || log.time < earliest) ? log.time : earliest, null);
}

interface ConditionWriteContext {
  personId?: string | null;
  groupId?: string;
  groupTime?: number | null;
  bowelId?: string;
}

export class ConditionStore {
  private loadQueue: Promise<unknown> = Promise.resolve();
  constructor(
    private b: Backend,
    private via: ConditionApp = 'period',
  ) {}

  load(now = Date.now()): Promise<ConditionSnapshot> {
    const p = this.loadQueue.then(() => this.loadNow(now));
    this.loadQueue = p.catch(() => undefined);
    return p;
  }

  private async loadNow(now: number): Promise<ConditionSnapshot> {
    let [itemRows, logRows, settingRows, weightRows] = await Promise.all([
      this.b.read('healthConditionItems'),
      this.b.read('healthConditionLogs'),
      this.b.read('healthSettings'),
      this.b.read('healthBodyMeasurements'),
    ]);
    const marker = settingRows.find((r) => str(r.values.key)?.trim() === SEED_KEY);
    const seedVersion = Number(marker?.values.value) || 0;
    if (seedVersion < SEED_VERSION) {
      // （2026-11-20 使用者決定：種子只執行一次；之後不恢復使用者刪除、停用或修改的項目。）
      const existing = new Set(itemRows.map((r) => cleanText(r.values.name)));
      const sortStart = Math.max(0, ...itemRows.map((r) => asNum(r.values.sort, 0)));
      const rows: RowValues[] = [];
      const oldFlatulence = itemRows.find((row) => {
        const name = cleanText(row.values.name);
        return live(row) && name && name !== '放屁多' && canonicalConditionName(name) === '放屁多';
      });
      DEFAULT_CONDITION_ITEMS.forEach((x, i) => {
        if (existing.has(x.name) || (seedVersion >= 1 && isOriginalItem(x.name))) return;
        if (seedVersion >= 2 && x.category !== BOWEL_OBSERVATION_CATEGORY && x.name !== '腹痛' && x.name !== '放屁多') return;
        if (x.name === '放屁多' && oldFlatulence) {
          const { sort, category, note, showInHealth, showInPeriod, showInBowel, archived } = oldFlatulence.values;
          rows.push({ ...x, sort: sort ?? sortStart + i + 1, category: category ?? x.category, note,
            showInHealth, showInPeriod, showInBowel, archived, id: newId(now + i), createdAt: now, updatedAt: now });
          return;
        }
        rows.push({ ...x, sort: sortStart + i + 1, archived: false, id: newId(now + i), createdAt: now, updatedAt: now });
      });
      if (rows.length) await this.b.append('healthConditionItems', rows);
      if (marker) await this.b.update('healthSettings', [{ rowNumber: marker.rowNumber, values: { value: SEED_VERSION } }]);
      else await this.b.append('healthSettings', [{ key: SEED_KEY, value: SEED_VERSION }]);
      itemRows = await this.b.read('healthConditionItems');
    }

    const issues: ConditionIssue[] = [];
    const itemFixes: RowUpdate[] = [];
    const items: ConditionItem[] = [];
    const names = new Set<string>();
    const hasCanonicalFlatulence = itemRows.some((row) => live(row) && cleanText(row.values.name) === '放屁多');
    for (const r of itemRows) {
      if (!live(r)) continue;
      const name = str(r.values.name)?.trim();
      if (name && name !== '放屁多' && hasCanonicalFlatulence && canonicalConditionName(name) === '放屁多') continue;
      const problems: string[] = [];
      if (!name) problems.push('沒有填症狀名稱');
      else if (names.has(name)) problems.push(`症狀名稱「${name}」重複`);
      if (problems.length) {
        issues.push({ table: 'healthConditionItems', rowNumber: r.rowNumber, id: str(r.values.id), raw: r.raw, problems });
        continue;
      }
      names.add(name!);
      let id = str(r.values.id);
      if (!id) {
        id = newId(now);
        itemFixes.push({ rowNumber: r.rowNumber, expectId: '', values: { id, createdAt: now, updatedAt: now } });
      }
      items.push({
        rowNumber: r.rowNumber,
        id,
        name: name!,
        showInHealth: asBool(r.values.showInHealth),
        showInPeriod: asBool(r.values.showInPeriod),
        showInBowel: asBool(r.values.showInBowel),
        sort: asNum(r.values.sort, items.length + 1),
        archived: asBool(r.values.archived),
        category: cleanText(r.values.category),
        note: cleanText(r.values.note),
      });
    }
    if (itemFixes.length) await this.b.update('healthConditionItems', itemFixes);
    items.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, 'zh-Hant'));

    const logFixes: RowUpdate[] = [];
    const logs: ConditionLog[] = [];
    for (const r of logRows) {
      // （2026-12-03、2026-12-05 使用者決定：健康可代記，另外兩個 APP 只讀自己的症狀。）
      if (!live(r) || (this.via !== 'health' && !isOwnHealthRow(r))) continue;
      const problems: string[] = [];
      let date = str(r.values.date);
      const time = typeof r.values.time === 'number' ? r.values.time : null;
      if (r.errors.includes('time')) problems.push('時間格式看不懂');
      if (time != null) date = toDateKey(time);
      if (r.errors.includes('date') || !date) problems.push('日期看不懂或沒有填');
      const rawSymptom = cleanText(r.values.symptom);
      const canonicalName = rawSymptom ? canonicalConditionName(rawSymptom) : null;
      const symptom = canonicalName && names.has(canonicalName) ? canonicalName : rawSymptom;
      if (!symptom) problems.push('沒有填症狀');
      else if (!items.some((x) => x.name === symptom)) problems.push(`症狀「${symptom}」不在項目清單裡`);
      const severity = str(r.values.severity)?.trim() || null;
      if (severity && !(CONDITION_SEVERITIES as readonly string[]).includes(severity)) problems.push(`程度「${severity}」看不懂`);
      if (problems.length) {
        issues.push({ table: 'healthConditionLogs', rowNumber: r.rowNumber, id: str(r.values.id), raw: r.raw, problems });
        continue;
      }
      let id = str(r.values.id);
      const fill: RowValues = {};
      if (!id) {
        id = newId(now);
        Object.assign(fill, { id, createdAt: now, updatedAt: now, createdVia: str(r.values.createdVia) ?? 'sheet' });
      }
      if (time != null && r.values.date !== date) fill.date = date;
      if (Object.keys(fill).length) logFixes.push({ rowNumber: r.rowNumber, expectId: str(r.values.id) ?? '', values: fill });
      logs.push({
        rowNumber: r.rowNumber,
        id,
        time,
        date: date!,
        symptom: symptom!,
        severity: severity as ConditionSeverity | null,
        note: str(r.values.note)?.trim() || null,
        createdVia: cleanText(r.values.createdVia) ?? (id !== str(r.values.id) ? 'sheet' : null),
        personId: cleanText(r.values.personId),
        groupId: cleanText(r.values.groupId),
        groupTime: typeof r.values.groupTime === 'number' ? r.values.groupTime : null,
        bowelId: cleanText(r.values.bowelId),
        useBowelTime: asBool(r.values.useBowelTime),
      });
    }
    if (logFixes.length) await this.b.update('healthConditionLogs', logFixes);
    logs.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? 0) - (b.time ?? 0));
    // （2026-11-21 使用者決定：生理期的日期摘要顯示健康 APP 當天最後一筆體重。）
    const weights: ConditionWeight[] = weightRows
      .filter((row) => live(row) && isOwnHealthRow(row))
      .map((r) => ({ time: typeof r.values.time === 'number' ? r.values.time : NaN, kg: typeof r.values.kg === 'number' ? r.values.kg : NaN }))
      .filter((x) => Number.isFinite(x.time) && Number.isFinite(x.kg) && x.kg >= 2 && x.kg <= 400)
      .map((x) => ({ ...x, date: toDateKey(x.time) }))
      .sort((a, b) => a.time - b.time);
    return { loadedAt: now, items, logs, weights, issues };
  }

  async addLogs(date: string, symptoms: string[], severity: ConditionSeverity | null, note: string | null, time: number | null = null) {
    if (!symptoms.length) throw new Error('請至少選一個身體狀況');
    const now = Date.now();
    await this.b.append(
      'healthConditionLogs',
      symptoms.map((symptom, i) => ({
        time,
        date: time == null ? date : toDateKey(time),
        symptom,
        severity,
        note: note?.trim() || null,
        personId: null,
        createdVia: this.via,
        id: newId(now + i),
        createdAt: now,
        updatedAt: now,
      })),
    );
  }

  async saveDayLogs(date: string, drafts: ConditionLogDraft[], current: ConditionLog[]) {
    await this.saveLogs(date, drafts, current);
  }

  async saveLogs(date: string, drafts: ConditionLogDraft[], current: ConditionLog[], context: ConditionWriteContext = {}) {
    // （2026-12-05 使用者決定：只儲存當次編輯範圍，保留其他來源或被篩掉的症狀。）
    if (drafts.some((x) => !x.symptom.trim())) throw new Error('身體狀況名稱不能空白');
    const now = Date.now();
    const byId = new Map(current.map((row) => [row.id, row]));
    const keptIds = new Set(drafts.map((x) => x.id).filter((x): x is string => !!x));
    if (drafts.some((x) => x.id && !byId.has(x.id))) throw new Error('症狀紀錄已變更，請重新整理');
    const updates: RowUpdate[] = current
      .filter((x) => !keptIds.has(x.id))
      .map((x) => ({ rowNumber: x.rowNumber, expectId: x.id, values: { deletedAt: now, updatedAt: now } }));
    const additions: RowValues[] = [];
    for (const draft of drafts) {
      const old = draft.id ? byId.get(draft.id) : undefined;
      const values = {
        time: draft.time,
        date: draft.time == null ? date : toDateKey(draft.time),
        symptom: draft.symptom.trim(),
        severity: draft.severity,
        note: cleanText(draft.note),
        personId: context.personId === undefined ? old?.personId ?? null : context.personId,
        groupId: context.groupId ?? old?.groupId ?? null,
        groupTime: context.groupTime === undefined ? old?.groupTime ?? null : context.groupTime,
        bowelId: context.bowelId ?? old?.bowelId ?? null,
        useBowelTime: draft.useBowelTime ?? old?.useBowelTime ?? false,
      };
      if (!old) {
        additions.push({ ...values, id: draft.newId ?? newId(now), createdVia: this.via, createdAt: now, updatedAt: now });
        continue;
      }
      const changed = Object.fromEntries(Object.entries(values).filter(([key, value]) => old[key as keyof ConditionLog] !== value));
      if (Object.keys(changed).length) {
        updates.push({ rowNumber: old.rowNumber, expectId: old.id, values: { ...changed, updatedAt: now } });
      }
    }
    // 先批次新增，以穩定 ID 辨識網路中斷前已寫入的列，重試不重複新增。
    if (additions.length) {
      const existing = new Map((await this.b.read('healthConditionLogs')).map((row) => [str(row.values.id), row]));
      const missing = additions.filter((row) => {
        const saved = existing.get(str(row.id));
        if (!saved) return true;
        const { id, createdAt: _createdAt, ...values } = row;
        updates.push({ rowNumber: saved.rowNumber, expectId: str(id)!, values: { ...values, deletedAt: null } });
        return false;
      });
      if (missing.length) await this.b.append('healthConditionLogs', missing);
    }
    if (updates.length) await this.b.update('healthConditionLogs', updates);
  }

  async moveBowelLogs(bowelId: string, time: number) {
    const rows = await this.b.read('healthConditionLogs');
    const date = toDateKey(time);
    const updates = rows.filter((row) => live(row) && isOwnHealthRow(row) && row.values.bowelId === bowelId)
      .flatMap((row) => {
        const inherited = asBool(row.values.useBowelTime);
        const oldTime = typeof row.values.time === 'number' ? row.values.time : null;
        const nextTime = inherited ? time : oldTime == null ? null : new Date(`${date}T${new Date(oldTime).toTimeString().slice(0, 8)}`).getTime();
        if (nextTime === oldTime && row.values.date === date) return [];
        return [{ rowNumber: row.rowNumber, expectId: str(row.values.id) ?? '', values: { time: nextTime, date, updatedAt: Date.now() } }];
      });
    if (updates.length) await this.b.update('healthConditionLogs', updates);
  }

  async deleteBowelLogs(bowelId: string) {
    const now = Date.now();
    const rows = await this.b.read('healthConditionLogs');
    await this.b.update('healthConditionLogs', rows.filter((row) => live(row) && isOwnHealthRow(row) && row.values.bowelId === bowelId)
      .map((row) => ({ rowNumber: row.rowNumber, expectId: str(row.values.id) ?? '', values: { deletedAt: now, updatedAt: now } })));
  }

  async updateLog(log: Pick<ConditionLog, 'rowNumber' | 'id'>, patch: Partial<Pick<ConditionLog, 'date' | 'time' | 'symptom' | 'severity' | 'note'>>) {
    const values: RowValues = { updatedAt: Date.now() };
    for (const key of ['date', 'time', 'symptom', 'severity', 'note'] as const) if (patch[key] !== undefined) values[key] = patch[key];
    if (patch.time != null) values.date = toDateKey(patch.time);
    await this.b.update('healthConditionLogs', [{ rowNumber: log.rowNumber, expectId: log.id, values }]);
  }

  async deleteLog(log: Pick<ConditionLog, 'rowNumber' | 'id'>) {
    const now = Date.now();
    await this.b.update('healthConditionLogs', [{ rowNumber: log.rowNumber, expectId: log.id, values: { deletedAt: now, updatedAt: now } }]);
  }

  async addItem(name: string, details: Pick<Partial<ConditionItem>, 'category' | 'note' | 'sort'> = {}) {
    const clean = name.trim();
    if (!clean) throw new Error('請輸入症狀名稱');
    const rows = await this.b.read('healthConditionItems');
    if (rows.some((r) => live(r) && str(r.values.name)?.trim() === clean)) throw new Error('已經有同名的症狀');
    const sort = Math.max(0, ...rows.map((r) => asNum(r.values.sort, 0))) + 1;
    const now = Date.now();
    await this.b.append('healthConditionItems', [{
      name: clean, showInHealth: this.via === 'health', showInPeriod: this.via === 'period', showInBowel: this.via === 'bowel',
      category: cleanText(details.category), note: cleanText(details.note), sort: details.sort ?? sort,
      archived: false, id: newId(now), createdAt: now, updatedAt: now,
    }]);
  }

  async updateItem(item: Pick<ConditionItem, 'rowNumber' | 'id'>, patch: Partial<Pick<ConditionItem, 'name' | 'showInPeriod' | 'showInBowel' | 'showInHealth' | 'category' | 'note' | 'sort' | 'archived'>>) {
    if (patch.name !== undefined) {
      const clean = patch.name.trim();
      if (!clean) throw new Error('請輸入症狀名稱');
      const items = await this.b.read('healthConditionItems');
      const current = items.find((r) => r.rowNumber === item.rowNumber && str(r.values.id) === item.id);
      const oldName = str(current?.values.name)?.trim();
      if (items.some((r) => live(r) && r.rowNumber !== item.rowNumber && str(r.values.name)?.trim() === clean)) throw new Error('已經有同名的症狀');
      patch.name = clean;
      if (oldName && oldName !== clean) {
        const logs = await this.b.read('healthConditionLogs');
        const updates = logs.filter((r) => live(r) && str(r.values.symptom)?.trim() === oldName).map((r) => ({ rowNumber: r.rowNumber, expectId: str(r.values.id) ?? '', values: { symptom: clean, updatedAt: Date.now() } }));
        if (updates.length) await this.b.update('healthConditionLogs', updates);
      }
    }
    const values: RowValues = { updatedAt: Date.now() };
    for (const key of ['name', 'showInPeriod', 'showInBowel', 'showInHealth', 'sort', 'archived'] as const) if (patch[key] !== undefined) values[key] = patch[key];
    for (const key of ['category', 'note'] as const) if (patch[key] !== undefined) values[key] = cleanText(patch[key]);
    await this.b.update('healthConditionItems', [{ rowNumber: item.rowNumber, expectId: item.id, values }]);
  }

  async deleteItem(item: Pick<ConditionItem, 'rowNumber' | 'id'>) {
    const now = Date.now();
    await this.b.update('healthConditionItems', [{ rowNumber: item.rowNumber, expectId: item.id, values: { archived: true, [conditionFlag[this.via]]: false, updatedAt: now } }]);
  }
}
