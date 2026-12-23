import type { Backend, RowUpdate, RowValues, TableRow, TableWrite } from './backend';
import { newId } from './ids';
import { addDays, parseDateText, todayKey } from './time';
import { addMonthsToDate, lastName, normPath, parentPath, roundMoney, splitEven } from './money';
import { readExpiryAmounts, type ExpiryAmount } from './expiry-link';

export const EXPIRY_KINDS = ['實體物品', '會員／訂閱'] as const;
export type ExpiryKind = (typeof EXPIRY_KINDS)[number] | '';
export const EXPIRY_END_REASONS = ['已用完', '已到期', '提前結束', '結束追蹤'] as const;
export type ExpiryEndReason = (typeof EXPIRY_END_REASONS)[number];
export type ExpiryPrecision = 'day' | 'month';
export type ExpiryFilter = 'all' | 'pending' | 'due' | 'recent';
export type ExpiryStatus = 'pending' | 'expired' | 'due' | 'normal';

export interface ExpiryDraft {
  recordDate: string;
  customName: string;
  name: string;
  categoryId: string;
  categoryPath: string;
  categoryInactive: boolean;
  productTagId: string;
  expiryDate: string;
  expiryPrecision: ExpiryPrecision;
  quantity: number | null;
  unit: string;
  kind: ExpiryKind;
  amount: number | null;
  currency: string;
  note: string;
}
interface ExpiryRow { id: string; rowNumber: number }
export interface ExpiryBatch extends ExpiryDraft, ExpiryRow {
  createdAt: number;
  endedDate: string;
  endReason: ExpiryEndReason | '';
  nameSnapshot: string;
  categoryPathSnapshot: string;
  productTagSnapshot: string;
  expiryGroupId: string;
  moneyTransactionId: string;
  moneyLineId: string;
  sourceSlot: number | null;
  sourceCount: number | null;
  sourceAmounts: ExpiryAmount[];
  amountParts: ExpiryAmount[];
}
export interface ExpiryTag extends ExpiryRow { name: string; sort: number | null }
export interface ExpiryRule extends ExpiryRow { categoryId: string; categoryPath: string; days: number }
export interface ExpiryCategory { id: string; path: string; archived: boolean }
export interface ExpirySnapshot {
  batches: ExpiryBatch[];
  tags: ExpiryTag[];
  rules: ExpiryRule[];
  defaultDays: number;
  defaultSetting: ExpiryRow | null;
  issues: string[];
  /** 包含軟刪除批次，避免重試或增加份數時重用序號。 */
  groupSlots: Record<string, number>;
}

const text = (value: unknown) => String(value ?? '').trim();
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
const validDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && parseDateText(date) === date;
const live = (row: TableRow) => !row.empty && row.values.deletedAt == null && !row.errors.includes('deletedAt');
const normalizedTag = (name: string) => name.trim().toLocaleLowerCase();
const validDays = (days: number) => Number.isSafeInteger(days) && days >= 0;
const currencyCode = (currency: string) => /^[A-Z]{3}$/.test(currency);
const isKind = (kind: string): kind is ExpiryKind => !kind || EXPIRY_KINDS.some((item) => item === kind);
const isEndReason = (reason: string): reason is ExpiryEndReason | '' => !reason || EXPIRY_END_REASONS.some((item) => item === reason);

export function expiryMonthEnd(month: string): string {
  const first = `${month}-01`;
  if (!/^\d{4}-\d{2}$/.test(month) || !validDate(first)) return '';
  return addDays(addMonthsToDate(first, 1), -1);
}

export function parseExpiryDate(value: string, precision?: ExpiryPrecision): { date: string; precision: ExpiryPrecision } | null {
  value = value.trim().replaceAll('/', '-');
  if (!value) return { date: '', precision: precision ?? 'day' };
  const month = /^\d{4}-\d{1,2}$/.test(value) ? value.split('-').map((part, i) => i ? part.padStart(2, '0') : part).join('-') : '';
  const parsed = month ? expiryMonthEnd(month) : parseDateText(value);
  if (!parsed || !validDate(parsed)) return null;
  const resultPrecision = month ? 'month' : precision ?? 'day';
  return { date: resultPrecision === 'month' ? expiryMonthEnd(parsed.slice(0, 7)) : parsed, precision: resultPrecision };
}

export const expiryDateLabel = (item: Pick<ExpiryDraft, 'expiryDate' | 'expiryPrecision'>) =>
  item.expiryDate ? (item.expiryPrecision === 'month' ? item.expiryDate.slice(0, 7) : item.expiryDate).replaceAll('-', '/') : '待補日期';

export const emptyExpiryDraft = (recordDate = todayKey()): ExpiryDraft => ({
  recordDate, customName: '', name: '', categoryId: '', categoryPath: '', categoryInactive: false, productTagId: '', expiryDate: '', expiryPrecision: 'day',
  quantity: null, unit: '', kind: '', amount: null, currency: 'TWD', note: '',
});

export const expiryName = (item: ExpiryDraft) => item.customName || item.name || lastName(item.categoryPath) || '未分類';
export const expiryDisplayName = (item: ExpiryBatch) => item.endReason ? item.nameSnapshot || expiryName(item) : expiryName(item);

/** （2026-12-17 使用者決定：完整分類、上層、第一層，最後才全域預設。） */
export function expiryReminderDays(item: Pick<ExpiryDraft, 'categoryId' | 'categoryPath'>, rules: ExpiryRule[], defaultDays = 30): number {
  const exact = item.categoryId && rules.find((rule) => rule.categoryId === item.categoryId);
  if (exact) return exact.days;
  let path: string | null = item.categoryPath;
  while (path) {
    const rule = rules.find((candidate) => candidate.categoryPath === path);
    if (rule) return rule.days;
    path = parentPath(path);
  }
  return defaultDays;
}

export function expiryStatus(item: ExpiryDraft, rules: ExpiryRule[], defaultDays: number, today = todayKey()): ExpiryStatus {
  if (!item.expiryDate) return 'pending';
  if (item.expiryDate < today) return 'expired';
  const daysLeft = (Date.parse(`${item.expiryDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000;
  return daysLeft <= expiryReminderDays(item, rules, defaultDays) ? 'due' : 'normal';
}

export interface ExpiryGroup { key: string; name: string; items: ExpiryBatch[]; status: ExpiryStatus }
const byNew = (a: ExpiryBatch, b: ExpiryBatch) => b.createdAt - a.createdAt || b.id.localeCompare(a.id);
const byExpiry = (a: ExpiryBatch, b: ExpiryBatch) => a.expiryDate.localeCompare(b.expiryDate) || byNew(a, b);
const byEnd = (a: ExpiryBatch, b: ExpiryBatch) => b.endedDate.localeCompare(a.endedDate) || byNew(a, b);
const urgency: Record<ExpiryStatus, number> = { expired: 0, pending: 1, due: 2, normal: 3 };

export function expiryGroups(snapshot: ExpirySnapshot, history: boolean, filter: ExpiryFilter, search = '', today = todayKey()): ExpiryGroup[] {
  const query = search.trim().toLocaleLowerCase();
  const tagName = (item: ExpiryBatch) => history ? item.productTagSnapshot : snapshot.tags.find((tag) => tag.id === item.productTagId)?.name ?? '';
  const category = (item: ExpiryBatch) => history ? item.categoryPathSnapshot : item.categoryPath;
  const status = (item: ExpiryBatch) => expiryStatus(item, snapshot.rules, snapshot.defaultDays, today);
  const items = snapshot.batches.filter((item) => !!item.endReason === history &&
    [expiryDisplayName(item), tagName(item), category(item)].some((value) => value.toLocaleLowerCase().includes(query)));
  const pending = history ? [] : items.filter((item) => !item.expiryDate).sort(byNew);
  const groups: ExpiryGroup[] = pending.length ? [{ key: 'pending', name: '待補日期', items: pending, status: 'pending' }] : [];
  const dated = history ? items : items.filter((item) => !!item.expiryDate);
  if (!history && filter === 'pending') return groups;
  if (!history && filter === 'recent') {
    if (dated.length) groups.push({ key: 'recent', name: '最近新增', items: dated.sort(byNew), status: 'normal' });
    return groups;
  }
  const map = new Map<string, ExpiryGroup>();
  for (const item of dated) {
    const state = history ? 'normal' : status(item);
    if (!history && filter === 'due' && state === 'normal') continue;
    const tag = tagName(item);
    const key = tag ? `tag:${tag}` : `category:${lastName(category(item))}`;
    const group = map.get(key) ?? { key, name: tag || lastName(category(item)) || '未分類', items: [], status: state };
    group.items.push(item);
    if (urgency[state] < urgency[group.status]) group.status = state;
    map.set(key, group);
  }
  const ordered = [...map.values()];
  for (const group of ordered) group.items.sort(history ? byEnd : byExpiry);
  ordered.sort((a, b) => (history ? byEnd : byExpiry)(a.items[0], b.items[0]));
  return [...groups, ...ordered];
}

export function expiryEndAction(kind: ExpiryKind): Exclude<ExpiryEndReason, '已到期'> {
  return kind === '實體物品' ? '已用完' : kind === '會員／訂閱' ? '提前結束' : '結束追蹤';
}

export function expiryExtension(date: string, amount: number, unit: 'day' | 'month' | 'year'): string {
  if (!validDate(date) || !Number.isSafeInteger(amount) || amount < 1) throw new Error('請填有效期限及正確的延長期間');
  const result = unit === 'day' ? addDays(date, amount) : addMonthsToDate(date, unit === 'year' ? amount * 12 : amount);
  if (!validDate(result)) throw new Error('延長後的有效期限超出可用日期');
  return result;
}

function validateDraft(draft: ExpiryDraft) {
  if (!validDate(draft.recordDate)) throw new Error('請填正確的取得日期');
  if (!draft.customName.trim() && !draft.name.trim() && !draft.categoryPath.trim()) throw new Error('請至少填寫名稱或分類');
  if (!parseExpiryDate(draft.expiryDate, draft.expiryPrecision)) throw new Error('有效期限格式有誤');
  if (!isKind(draft.kind)) throw new Error('種類有誤');
  if (draft.quantity != null && (!Number.isFinite(draft.quantity) || draft.quantity <= 0)) throw new Error('每盒數量須大於 0');
  if (!currencyCode(draft.currency)) throw new Error('請選擇有效幣別');
  if (draft.amount != null && (!Number.isFinite(draft.amount) || draft.amount < 0 || roundMoney(draft.amount, draft.currency) !== draft.amount)) throw new Error('請輸入符合幣別的非負金額');
}

const systemValues = (now: number) => ({ id: newId(now), createdAt: now, updatedAt: now, createdVia: 'expiry' });
const rowUpdate = (row: ExpiryRow, values: RowValues, now = Date.now()): RowUpdate => ({ rowNumber: row.rowNumber, expectId: row.id, values: { ...values, updatedAt: now } });
export function expiryDraftValues(draft: ExpiryDraft): RowValues {
  validateDraft(draft);
  const expiry = parseExpiryDate(draft.expiryDate, draft.expiryPrecision)!;
  return {
    recordDate: draft.recordDate, name: draft.name.trim() || null, customName: draft.customName.trim() || null,
    categoryId: draft.categoryId || null, categoryPath: normPath(draft.categoryPath) || null, categoryInactive: draft.categoryInactive, productTagId: draft.productTagId || null,
    expiryDate: expiry.date || null, expiryPrecision: expiry.date ? expiry.precision : null,
    quantity: draft.quantity, unit: draft.unit.trim() || null, kind: draft.kind || null, amount: draft.amount,
    currency: draft.currency, note: draft.note.trim() || null,
  };
}

function endValues(item: ExpiryDraft, reason: ExpiryEndReason, date: string, tags: ExpiryTag[]): RowValues {
  return { endedDate: date, endReason: reason, nameSnapshot: expiryName(item), categoryPathSnapshot: item.categoryPath || null,
    productTagSnapshot: tags.find((tag) => tag.id === item.productTagId)?.name ?? null };
}

const autoEnd = (item: ExpiryDraft, tags: ExpiryTag[], today: string) =>
  item.kind === '會員／訂閱' && item.expiryDate && item.expiryDate < today ? endValues(item, '已到期', item.expiryDate, tags) : {};

/** 效期單獨載入，分類亦只在需要選擇時讀取。 */
export async function readExpiryMoneyMetadata(backend: Backend, includeCurrencies = true) {
  const [categories, accounts, transactions] = await Promise.all([
    backend.read('moneyCategories'), includeCurrencies ? backend.read('moneyAccounts') : Promise.resolve([]),
    includeCurrencies ? backend.read('moneyTransactions') : Promise.resolve([]),
  ]);
  return {
    categories: categories.filter(live).flatMap((row): ExpiryCategory[] => {
      const id = text(row.values.id), path = normPath(text(row.values.path));
      return id && path ? [{ id, path, archived: row.values.archived === true }] : [];
    }).sort((a, b) => a.path.localeCompare(b.path, 'zh-TW')),
    currenciesLoaded: includeCurrencies,
    currencies: [...new Set(['TWD', ...accounts.filter(live).map((row) => text(row.values.currency)),
      ...transactions.filter(live).flatMap((row) => [text(row.values.currency), text(row.values.origCurrency)])].filter(currencyCode))],
  };
}

export class ExpiryStore {
  constructor(private readonly backend: Backend) {}

  private async write(writes: TableWrite[], atomic = false) {
    const nonempty = writes.filter((write) => write.append?.length || write.update?.length);
    if (!nonempty.length) return;
    if (!this.backend.writeBatch) throw new Error('資料來源不支援批次儲存效期資料');
    await this.backend.writeBatch(nonempty, { atomic });
  }

  async load(now = Date.now(), today = todayKey()): Promise<ExpirySnapshot> {
    const tables = ['expiryBatches', 'expiryProductTags', 'expiryReminderRules', 'expirySettings'] as const;
    const [batchRows, tagRows, ruleRows, settingRows] = await Promise.all(tables.map((table) => this.backend.read(table)));
    const snapshot: ExpirySnapshot = { batches: [], tags: [], rules: [], defaultDays: 30, defaultSetting: null, issues: [], groupSlots: Object.create(null) as Record<string, number> };
    for (const row of batchRows) {
      const group = text(row.values.expiryGroupId), slot = number(row.values.sourceSlot);
      if (group && slot != null) snapshot.groupSlots[group] = Math.max(snapshot.groupSlots[group] ?? 0, slot);
    }
    const writes: TableWrite[] = tables.map((table) => ({ table, update: [] }));
    const seen = tables.map(() => new Set<string>());
    const issue = (index: number, row: TableRow, reason: string) => snapshot.issues.push(`${tables[index]} 第 ${row.rowNumber} 列：${reason}`);
    for (const [index, rows] of [batchRows, tagRows, ruleRows, settingRows].entries()) {
      for (const row of rows.filter((item) => !item.empty && item.errors.includes('deletedAt'))) issue(index, row, '刪除時間格式有誤');
    }
    const identity = (index: number, row: TableRow, extra: RowValues = {}) => {
      const oldId = text(row.values.id);
      const id = oldId || newId(now);
      if (seen[index].has(id)) { issue(index, row, '編號重複'); return null; }
      seen[index].add(id);
      const values = { ...extra };
      if (!oldId) values.id = id;
      if (row.values.createdAt == null) values.createdAt = now;
      if (row.values.updatedAt == null || Object.keys(extra).length) values.updatedAt = now;
      if (!text(row.values.createdVia)) values.createdVia = 'sheet';
      if (Object.keys(values).length) writes[index].update!.push({ rowNumber: row.rowNumber, expectId: oldId, expectRaw: row.raw, values });
      return { id, rowNumber: row.rowNumber };
    };
    for (const row of tagRows.filter(live)) {
      const name = text(row.values.name);
      if (row.errors.length || !name || snapshot.tags.some((tag) => normalizedTag(tag.name) === normalizedTag(name))) { issue(1, row, '商品標籤名稱或欄位有誤、或名稱重複'); continue; }
      const id = identity(1, row);
      if (id) snapshot.tags.push({ ...id, name, sort: number(row.values.sort) });
    }
    snapshot.tags.sort((a, b) => (a.sort ?? Infinity) - (b.sort ?? Infinity) || a.name.localeCompare(b.name, 'zh-TW'));
    for (const row of ruleRows.filter(live)) {
      const categoryPath = normPath(text(row.values.categoryPath)), categoryId = text(row.values.categoryId), days = number(row.values.days);
      if (row.errors.length || !categoryPath || days === null || !validDays(days) || snapshot.rules.some((rule) => rule.categoryPath === categoryPath || (!!categoryId && rule.categoryId === categoryId))) { issue(2, row, '分類提醒天數、分類或重複設定有誤'); continue; }
      const id = identity(2, row);
      if (id) snapshot.rules.push({ ...id, categoryId, categoryPath, days });
    }
    for (const row of settingRows.filter(live)) {
      const days = number(row.values.value);
      if (row.errors.length || text(row.values.key) !== 'defaultDays' || days === null || !validDays(days) || snapshot.defaultSetting) { issue(3, row, '全域提醒設定有誤或重複'); continue; }
      snapshot.defaultSetting = identity(3, row);
      if (snapshot.defaultSetting) snapshot.defaultDays = days;
    }
    for (const row of batchRows.filter(live)) {
      const v = row.values;
      const kind = text(v.kind), reason = text(v.endReason), precision = text(v.expiryPrecision);
      const expiry = parseExpiryDate(text(v.expiryDate ?? row.raw.expiryDate), precision === 'month' ? 'month' : 'day');
      const draft: ExpiryDraft = {
        recordDate: text(v.recordDate), customName: text(v.customName), name: text(v.name), categoryId: text(v.categoryId),
        categoryPath: normPath(text(v.categoryPath)), categoryInactive: v.categoryInactive === true, productTagId: text(v.productTagId), expiryDate: expiry?.date ?? '', expiryPrecision: expiry?.precision ?? 'day',
        quantity: number(v.quantity), unit: text(v.unit), kind: kind as ExpiryKind, amount: number(v.amount), currency: text(v.currency).toUpperCase() || 'TWD', note: text(v.note),
      };
      try {
        if (row.errors.some((field) => field !== 'expiryDate') || !expiry || (precision && precision !== 'day' && precision !== 'month') || !isKind(kind) || !isEndReason(reason) ||
          (!!reason !== !!text(v.endedDate)) || (reason && !validDate(text(v.endedDate)))) throw new Error('欄位格式或結束狀態有誤');
        validateDraft(draft);
      } catch (error) { issue(0, row, error instanceof Error ? error.message : String(error)); continue; }
      const extra: RowValues = {};
      if (!text(v.currency)) extra.currency = draft.currency;
      if (draft.expiryDate && (draft.expiryDate !== v.expiryDate || draft.expiryPrecision !== precision)) {
        extra.expiryDate = draft.expiryDate; extra.expiryPrecision = draft.expiryPrecision;
      }
      const ended = reason ? {} : autoEnd(draft, snapshot.tags, today);
      Object.assign(extra, ended);
      const id = identity(0, row, extra);
      if (!id) continue;
      const batch: ExpiryBatch = { ...draft, ...id, createdAt: number(v.createdAt) ?? now,
        endedDate: text(ended.endedDate ?? v.endedDate), endReason: text(ended.endReason ?? v.endReason) as ExpiryEndReason | '',
        nameSnapshot: text(ended.nameSnapshot ?? v.nameSnapshot), categoryPathSnapshot: text(ended.categoryPathSnapshot ?? v.categoryPathSnapshot),
        productTagSnapshot: text(ended.productTagSnapshot ?? v.productTagSnapshot),
        expiryGroupId: text(v.expiryGroupId), moneyTransactionId: text(v.moneyTransactionId), moneyLineId: text(v.moneyLineId),
        sourceSlot: number(v.sourceSlot), sourceCount: number(v.sourceCount), sourceAmounts: readExpiryAmounts(v.sourceAmounts), amountParts: readExpiryAmounts(v.amountParts),
      };
      if (batch.endReason && !batch.nameSnapshot) {
        batch.nameSnapshot = expiryName(batch);
        batch.categoryPathSnapshot = draft.categoryPath;
        batch.productTagSnapshot = snapshot.tags.find((tag) => tag.id === draft.productTagId)?.name ?? '';
        const previous = writes[0].update!.find((update) => update.rowNumber === row.rowNumber);
        const values = { nameSnapshot: batch.nameSnapshot, categoryPathSnapshot: batch.categoryPathSnapshot || null, productTagSnapshot: batch.productTagSnapshot || null };
        if (previous) Object.assign(previous.values, values);
        else writes[0].update!.push({ rowNumber: row.rowNumber, expectId: id.id, expectRaw: row.raw, values });
      }
      if (!batch.endReason && batch.productTagId && !snapshot.tags.some((tag) => tag.id === batch.productTagId)) issue(0, row, '找不到商品標籤，可在編輯頁重新選擇');
      snapshot.batches.push(batch);
    }
    const linkedGroups = new Map<string, ExpiryBatch[]>();
    for (const batch of snapshot.batches) if (batch.expiryGroupId) linkedGroups.set(batch.expiryGroupId, [...(linkedGroups.get(batch.expiryGroupId) ?? []), batch]);
    for (const [groupId, batches] of linkedGroups) {
      const missing = batches.filter((item) => item.sourceSlot == null);
      const slots = batches.flatMap((item) => item.sourceSlot == null ? [] : [item.sourceSlot]).sort((a, b) => a - b);
      const valid = slots.every((slot) => Number.isInteger(slot) && slot > 0) && new Set(slots).size === slots.length;
      if (missing.length === 1 && valid && slots.every((slot, index) => slot === index + 1) && (snapshot.groupSlots[groupId] ?? 0) === slots.length) {
        // （2026-12-17 使用者決定：只自動補唯一能推得的批次序號。）
        const item = missing[0], row = batchRows.find((entry) => entry.rowNumber === item.rowNumber)!;
        item.sourceSlot = slots.length + 1; snapshot.groupSlots[groupId] = item.sourceSlot;
        const previous = writes[0].update!.find((update) => update.rowNumber === item.rowNumber);
        if (previous) Object.assign(previous.values, { sourceSlot: item.sourceSlot, updatedAt: now });
        else writes[0].update!.push({ rowNumber: item.rowNumber, expectId: item.id, expectRaw: row.raw, values: { sourceSlot: item.sourceSlot, updatedAt: now } });
      } else if (!valid || missing.length) snapshot.issues.push(`效期群組 ${groupId}：批次序號重複、缺漏或格式有誤，請確認試算表`);
    }
    await this.write(writes);
    return snapshot;
  }

  async add(draft: ExpiryDraft, count: number, tags: ExpiryTag[], today = todayKey()) {
    if (!Number.isInteger(count) || count < 1 || count > 100) throw new Error('份數請填 1～100 的整數');
    const values = expiryDraftValues(draft);
    const amounts = draft.amount == null ? Array<number | null>(count).fill(null) : splitEven(draft.amount, count, count - 1, draft.currency);
    const now = Date.now();
    const normalized = { ...draft, expiryDate: text(values.expiryDate) };
    const rows = amounts.map((amount) => ({ ...values, ...systemValues(now), amount, ...autoEnd(normalized, tags, today) }));
    await this.write([{ table: 'expiryBatches', append: rows }], true);
    return rows.map((row) => row.id);
  }

  async edit(item: ExpiryBatch, draft: ExpiryDraft, tags: ExpiryTag[], today = todayKey()) {
    if (item.endReason) throw new Error('已結束的紀錄不能編輯');
    if (item.expiryGroupId) draft = { ...draft, recordDate: item.recordDate, categoryId: item.categoryId, categoryPath: item.categoryPath,
      categoryInactive: item.categoryInactive, name: item.name, currency: item.currency, amount: item.amount };
    const values = expiryDraftValues(draft);
    await this.write([{ table: 'expiryBatches', update: [rowUpdate(item, { ...values,
      ...(!item.expiryGroupId && (draft.amount !== item.amount || draft.currency !== item.currency) ? { amountParts: null } : {}),
      ...autoEnd({ ...draft, expiryDate: text(values.expiryDate) }, tags, today) })] }]);
  }

  async finish(item: ExpiryBatch, tags: ExpiryTag[], today = todayKey()) {
    if (item.endReason) throw new Error('這筆已結束');
    await this.write([{ table: 'expiryBatches', update: [rowUpdate(item, endValues(item, expiryEndAction(item.kind), today, tags))] }]);
  }

  async remove(item: ExpiryBatch) {
    if (item.endReason) throw new Error('歷史紀錄不能刪除');
    if (item.expiryGroupId) throw new Error('請透過記帳連動刪除這筆批次');
    await this.write([{ table: 'expiryBatches', update: [rowUpdate(item, { deletedAt: Date.now() })] }]);
  }

  async changeMany(items: ExpiryBatch[], patch: Partial<Pick<ExpiryDraft, 'productTagId' | 'expiryDate' | 'expiryPrecision' | 'kind'>>, tags: ExpiryTag[], today = todayKey()) {
    if (!items.length || items.some((item) => item.endReason)) throw new Error('請選擇使用中紀錄');
    const updates = items.map((item) => {
      const draft = { ...item, ...patch };
      const values = expiryDraftValues(draft);
      const changes: RowValues = {};
      for (const key of Object.keys(patch)) changes[key] = values[key];
      return rowUpdate(item, { ...changes, ...autoEnd({ ...draft, expiryDate: text(values.expiryDate) }, tags, today) });
    });
    await this.write([{ table: 'expiryBatches', update: updates }]);
  }

  async extend(item: ExpiryBatch, count: number, unit: 'day' | 'month' | 'year', comment: string, today = todayKey()) {
    if (item.endReason || item.kind !== '會員／訂閱' || !item.expiryDate || item.expiryDate < today) throw new Error('請選擇尚未到期且有期限的會員');
    const date = expiryExtension(item.expiryDate, count, unit);
    const label = unit === 'day' ? '天' : unit === 'month' ? '個月' : '年';
    const note = [item.note, `${today.replaceAll('-', '/')} 延長 ${count} ${label}：${item.expiryDate.replaceAll('-', '/')} → ${date.replaceAll('-', '/')}${comment.trim() ? `（${comment.trim()}）` : ''}`].filter(Boolean).join('\n');
    await this.write([{ table: 'expiryBatches', update: [rowUpdate(item, { expiryDate: date, expiryPrecision: 'day', note })] }]);
  }

  async correct(item: ExpiryBatch, date: string, precision: ExpiryPrecision, comment: string, today = todayKey(), tags?: ExpiryTag[]) {
    if (item.endReason !== '已到期' || item.kind !== '會員／訂閱') throw new Error('只能修正系統自動到期的紀錄');
    const expiry = parseExpiryDate(date, precision);
    if (!expiry?.date) throw new Error('請填正確有效期限');
    const restored = expiry.date >= today;
    const note = [item.note, `${today.replaceAll('-', '/')} 修正：${expiryDateLabel(item)} → ${expiryDateLabel({ expiryDate: expiry.date, expiryPrecision: expiry.precision })}${comment.trim() ? `（${comment.trim()}）` : ''}`].filter(Boolean).join('\n');
    await this.write([{ table: 'expiryBatches', update: [rowUpdate(item, {
      expiryDate: expiry.date, expiryPrecision: expiry.precision, note, endedDate: restored ? null : expiry.date,
      endReason: restored ? null : '已到期', ...(restored ? { nameSnapshot: null, categoryPathSnapshot: null, productTagSnapshot: null,
        ...(tags && !tags.some((tag) => tag.id === item.productTagId) ? { productTagId: null } : {}) } : {}),
    })] }]);
  }

  async saveTag(name: string, snapshot: ExpirySnapshot, existing?: ExpiryTag) {
    name = name.trim();
    if (!name || snapshot.tags.some((tag) => tag.id !== existing?.id && normalizedTag(tag.name) === normalizedTag(name))) throw new Error('商品標籤不能空白或重複');
    await this.write([{ table: 'expiryProductTags', ...(existing ? { update: [rowUpdate(existing, { name })] } : { append: [{ ...systemValues(Date.now()), name }] }) }]);
  }

  async removeTag(tag: ExpiryTag, snapshot: ExpirySnapshot) {
    const now = Date.now();
    await this.write([{ table: 'expiryBatches', update: snapshot.batches.filter((item) => !item.endReason && item.productTagId === tag.id).map((item) => rowUpdate(item, { productTagId: null }, now)) },
      { table: 'expiryProductTags', update: [rowUpdate(tag, { deletedAt: now }, now)] }]);
  }

  async saveRule(category: ExpiryCategory, days: number | null, snapshot: ExpirySnapshot) {
    if (!category.path || (days != null && !validDays(days))) throw new Error('提醒天數請填 0 以上整數');
    const existing = snapshot.rules.find((rule) => (!!category.id && category.id === rule.categoryId) || category.path === rule.categoryPath);
    const values = { categoryId: category.id || null, categoryPath: category.path, days };
    if (days == null && !existing) return;
    await this.write([{ table: 'expiryReminderRules', ...(existing ? { update: [rowUpdate(existing, days == null ? { deletedAt: Date.now() } : values)] } : { append: [{ ...systemValues(Date.now()), ...values }] }) }]);
  }

  async saveDefaultDays(days: number, snapshot: ExpirySnapshot) {
    if (!validDays(days)) throw new Error('提醒天數請填 0 以上整數');
    await this.write([{ table: 'expirySettings', ...(snapshot.defaultSetting ? { update: [rowUpdate(snapshot.defaultSetting, { value: days })] } : { append: [{ ...systemValues(Date.now()), key: 'defaultDays', value: days }] }) }]);
  }

  /** 分類改名時同步使用中批次及提醒規則，歷史保留快照。 */
  async syncCategories(snapshot: ExpirySnapshot, categories: ExpiryCategory[]) {
    const byId = new Map(categories.map((category) => [category.id, category]));
    const byPath = new Map(categories.map((category) => [category.path, category]));
    const changes = (rows: (ExpiryBatch | ExpiryRule)[]) => rows.flatMap((row) => {
      if (!row.categoryPath) return [];
      const category = row.categoryId ? byId.get(row.categoryId) : byPath.get(row.categoryPath);
      const values: RowValues = {};
      if (category && (row.categoryId !== category.id || row.categoryPath !== category.path)) Object.assign(values, { categoryId: category.id, categoryPath: category.path });
      if ('categoryInactive' in row && row.categoryInactive !== (!category || category.archived)) values.categoryInactive = !category || category.archived;
      return Object.keys(values).length ? [rowUpdate(row, values)] : [];
    });
    const updates = [{ table: 'expiryBatches' as const, update: changes(snapshot.batches.filter((item) => !item.endReason)) },
      { table: 'expiryReminderRules' as const, update: changes(snapshot.rules) }];
    await this.write(updates);
    return updates.some((write) => write.update.length);
  }
}
