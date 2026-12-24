/**
 * 使用追蹤（待調整 #57；2026-12-17、2026-12-24 使用者確認）。
 * 記帳明細的 usageItemId 是連結的唯一依據；這裡每次載入時依記帳重新核對，不另存待同步命令，重做幾次結果都一樣。
 */
import type { Backend, RowUpdate, RowValues, TableRow, TableWrite } from './backend';
import { readExpiryAmounts, type ExpiryAmount } from './expiry-link';
import { loadExpiryMoneyLedger, type ExpiryMoneyLedger, type ExpirySource } from './expiry-money';
import { newId } from './ids';
import { fmtMoney, lastName, normPath, roundMoney } from './money';
import { parseDateText, todayKey } from './time';

export type UsageLedger = ExpiryMoneyLedger;
export type UsageSource = ExpirySource;

/** 從記帳帶入時的內容。和物品目前內容不同的欄位代表使用者改過，要保留。 */
interface UsageOrigin { lineId: string; name: string; categoryId: string; categoryPath: string; purchaseDate: string }

export interface UsageDraft {
  name: string;
  categoryPath: string;
  purchaseDate: string;
  startDate: string;
  /** 沒有記帳的金額；總成本＝這個金額＋已連結的記帳 */
  price: number | null;
  currency: string;
  note: string;
}
export interface UsageEnd { endDate: string; endReason: string; soldAmount: number | null; soldCurrency: string }
export interface UsageItem extends UsageDraft, UsageEnd {
  id: string;
  rowNumber: number;
  createdAt: number;
  createdVia: string;
  categoryId: string;
  moneyAmounts: ExpiryAmount[];
  /** 已連結的記帳明細數；0 = 沒有連結 */
  moneyCount: number;
  edited: boolean;
  origin: UsageOrigin | null;
}
export interface UsageIssue {
  message: string;
  /** 物品已刪除，但記帳還勾著 */
  deleted?: { itemId: string; rowNumber: number };
}
export interface UsageSnapshot {
  items: UsageItem[];
  issues: UsageIssue[];
  /** 這次載入時，因為最後一筆記帳取消而移除的物品名稱 */
  removed: string[];
}

const text = (value: unknown) => String(value ?? '').trim();
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
const validDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && parseDateText(date) === date;
const validAmount = (amount: number | null) => amount == null || (Number.isFinite(amount) && amount >= 0);
const validCurrency = (currency: string) => /^[A-Z]{3}$/.test(currency);
const byDate = (a: UsageSource, b: UsageSource) => a.date.localeCompare(b.date) || a.time - b.time || a.lineId.localeCompare(b.lineId);

export const emptyUsageDraft = (purchaseDate = todayKey()): UsageDraft =>
  ({ name: '', categoryPath: '', purchaseDate, startDate: '', price: null, currency: 'TWD', note: '' });

// ───────────── 計算 ─────────────

const addAmounts = (parts: ExpiryAmount[]) => {
  const totals = new Map<string, number>();
  for (const { currency, amount } of parts) totals.set(currency, (totals.get(currency) ?? 0) + amount);
  return [...totals].map(([currency, amount]) => ({ currency, amount: roundMoney(amount, currency) }));
};

/** （2026-12-24 使用者決定：外幣用記帳已記的台幣金額；還沒補台幣的先用原幣。） */
export const usageAmounts = (sources: UsageSource[]) => addAmounts(sources.map((source) =>
  source.twdAmount == null ? { currency: source.currency, amount: source.amount } : { currency: 'TWD', amount: source.twdAmount }));

/** 購買成本：手動金額＋已連結的記帳 */
export const usageGross = (item: Pick<UsageItem, 'price' | 'currency' | 'moneyAmounts'>) =>
  addAmounts([...(item.price == null ? [] : [{ currency: item.currency, amount: item.price }]), ...item.moneyAmounts]);

export const usageStart = (item: Pick<UsageDraft, 'startDate' | 'purchaseDate'>) => item.startDate || item.purchaseDate;

/** 使用天數：當天是 0 天；還沒開始也是 0 */
export function usageDays(item: Pick<UsageItem, 'startDate' | 'purchaseDate' | 'endDate'>, today = todayKey()): number {
  const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86400000;
  return Math.max(0, day(item.endDate || today) - day(usageStart(item)));
}

/** 實際花費與日均。（2026-12-24 使用者決定：有填賣出金額就從成本扣掉。）沒有成本或未滿一天 → daily 是 null */
export function usageCost(item: UsageItem, today = todayKey()) {
  const gross = usageGross(item);
  const days = usageDays(item, today);
  const net = item.soldAmount == null ? gross : addAmounts([...gross, { currency: item.soldCurrency, amount: -item.soldAmount }]);
  const daily = days >= 1 && gross.some((part) => part.amount > 0) ? net.map((part) => ({ currency: part.currency, amount: part.amount / days })) : null;
  return { gross, net, days, daily };
}

export const usageAmountLabel = (parts: ExpiryAmount[]) => parts.map((part) => fmtMoney(part.amount, part.currency)).join('＋');
/** 日均金額小於 10 時多顯示一位小數，避免都變成 0 元 */
export const usageDailyLabel = (parts: ExpiryAmount[]) => parts.map((part) =>
  Math.abs(part.amount) < 10 ? fmtMoney(part.amount, part.currency, true, 1) : fmtMoney(part.amount, part.currency)).join('＋');

export type UsageSort = 'days' | 'date';
export function usageList(items: UsageItem[], options: { ended: boolean; search?: string; category?: string; sort?: UsageSort }, today = todayKey()): UsageItem[] {
  const query = (options.search ?? '').trim().toLocaleLowerCase();
  const category = options.category ?? '';
  const date = (item: UsageItem) => options.ended ? item.endDate : item.purchaseDate;
  return items.filter((item) => !!item.endDate === options.ended &&
    (!category || item.categoryPath === category || item.categoryPath.startsWith(`${category} / `)) &&
    [item.name, item.categoryPath, item.note].some((value) => value.toLocaleLowerCase().includes(query)))
    .sort((a, b) => (options.sort === 'days' ? usageDays(b, today) - usageDays(a, today) : 0) || date(b).localeCompare(date(a)) || b.createdAt - a.createdAt);
}

// ───────────── 記帳連動 ─────────────

const sourceCategory = (source: UsageSource) => normPath(source.categoryPath);
/** 分期備註的「1/6 期：」不當成物品名稱 */
function sourceName(source: UsageSource) {
  return source.name.replace(/^\d+\/\d+ 期[：:]?\s*/, '').trim() || lastName(source.categoryPath) || '未分類';
}
const originOf = (source: UsageSource): UsageOrigin =>
  ({ lineId: source.lineId, name: sourceName(source), categoryId: source.categoryId, categoryPath: sourceCategory(source), purchaseDate: source.date });

function readOrigin(value: unknown): UsageOrigin | null {
  try {
    const v = JSON.parse(text(value)) as Record<string, unknown> | null;
    if (!v || typeof v !== 'object' || !text(v.name) || !validDate(text(v.purchaseDate))) return null;
    return { lineId: text(v.lineId), name: text(v.name), categoryId: text(v.categoryId), categoryPath: text(v.categoryPath), purchaseDate: text(v.purchaseDate) };
  } catch { return null; }
}

export const usageSources = (ledger: UsageLedger | null, itemId: string) =>
  (ledger?.sources ?? []).filter((source) => source.usageItemId === itemId).sort(byDate);

/** 可確認是記帳自動建立、使用者從沒改過 */
const untouched = (item: UsageItem) => item.createdVia === 'money' && !item.edited && !!item.origin && !item.endDate && !item.startDate && item.price == null && !item.note &&
  item.name === item.origin.name && item.categoryPath === item.origin.categoryPath && item.purchaseDate === item.origin.purchaseDate;

/** 取消這件物品的最後一筆記帳時，物品會不會一起移除 */
export const usageRemovedWithMoney = untouched;

/** 依記帳核對使用中的物品，回傳要寫回的欄位；同時更新 item。已結束的物品不會進來。 */
function reconcile(item: UsageItem, sources: UsageSource[]): RowValues {
  const values: RowValues = {};
  if (!sources.length) {
    if (!item.moneyCount) return values;
    if (untouched(item)) return { deletedAt: Date.now() };
    // 最後一筆來源沒了：金額留成手動資料。多幣別併不起來時，原記帳金額照樣保留。
    const gross = usageGross(item);
    if (gross.length === 1) {
      Object.assign(item, { price: gross[0].amount, currency: gross[0].currency, moneyAmounts: [] });
      Object.assign(values, { price: item.price, currency: item.currency, moneyAmounts: null });
    }
    item.moneyCount = 0;
    item.origin = null;
    return { ...values, moneyCount: null, moneyOrigin: null };
  }
  const amounts = usageAmounts(sources);
  if (JSON.stringify(amounts) !== JSON.stringify(item.moneyAmounts)) {
    item.moneyAmounts = amounts;
    values.moneyAmounts = JSON.stringify(amounts);
  }
  if (item.moneyCount !== sources.length) values.moneyCount = item.moneyCount = sources.length;
  const origin = item.origin;
  if (!origin?.lineId) return values;
  const main = sources.find((source) => source.lineId === origin.lineId);
  // 主要記帳移除時保留當下的名稱、分類和取得日，之後不再跟著其他明細改。
  const next: UsageOrigin = main ? { ...origin } : { ...origin, lineId: '' };
  if (main) {
    const now = originOf(main);
    if (item.name === origin.name) values.name = item.name = next.name = now.name;
    if (item.purchaseDate === origin.purchaseDate) values.purchaseDate = item.purchaseDate = next.purchaseDate = now.purchaseDate;
    if (item.categoryPath === origin.categoryPath) {
      values.categoryPath = item.categoryPath = next.categoryPath = now.categoryPath;
      values.categoryId = item.categoryId = next.categoryId = now.categoryId;
    }
  }
  if (JSON.stringify(next) === JSON.stringify(origin)) {
    for (const key of ['name', 'purchaseDate', 'categoryPath', 'categoryId']) delete values[key];
    return values;
  }
  item.origin = next;
  return { ...values, moneyOrigin: JSON.stringify(next) };
}

// ───────────── 讀寫 ─────────────

function draftValues(draft: UsageDraft, ledger: UsageLedger | null, item?: UsageItem): RowValues {
  const name = draft.name.trim(), categoryPath = normPath(draft.categoryPath), currency = draft.currency.trim().toUpperCase() || 'TWD';
  if (!name) throw new Error('請填物品名稱');
  if (!validDate(draft.purchaseDate)) throw new Error('請填正確的取得日期');
  if (draft.startDate && !validDate(draft.startDate)) throw new Error('開始使用日格式有誤');
  if (draft.startDate && draft.startDate < draft.purchaseDate) throw new Error('開始使用日不能早於取得日期');
  if (item?.endDate && usageStart(draft) > item.endDate) throw new Error('開始日期不能晚於結束日');
  if (!validAmount(draft.price)) throw new Error('金額請填 0 以上的數字');
  if (!validCurrency(currency)) throw new Error('請選擇有效幣別');
  const category = ledger?.categories?.find((entry) => entry.path === categoryPath);
  return { name, categoryPath: categoryPath || null, categoryId: category?.id || (item?.categoryPath === categoryPath ? item.categoryId : '') || null,
    purchaseDate: draft.purchaseDate, startDate: draft.startDate || null, price: draft.price == null ? null : roundMoney(draft.price, currency), currency, note: draft.note.trim() || null };
}

export class UsageStore {
  constructor(private readonly backend: Backend) {}

  /** 沒有記帳試算表時回傳 available: false，不能當成「記帳都刪掉了」 */
  loadLedger(): Promise<UsageLedger> { return loadExpiryMoneyLedger(this.backend); }

  private async write(writes: TableWrite[]) {
    const nonempty = writes.filter((write) => write.append?.length || write.update?.length);
    if (!nonempty.length) return;
    if (!this.backend.writeBatch) throw new Error('資料來源不支援批次儲存使用追蹤');
    await this.backend.writeBatch(nonempty);
  }
  private update(item: { rowNumber: number; id: string }, values: RowValues) {
    return this.write([{ table: 'usageItems', update: [{ rowNumber: item.rowNumber, expectId: item.id, values: { ...values, updatedAt: Date.now() } }] }]);
  }

  async load(ledger: UsageLedger | null, now = Date.now()): Promise<UsageSnapshot> {
    const rows = await this.backend.read('usageItems');
    const snapshot: UsageSnapshot = { items: [], issues: [], removed: [] };
    const known = new Map<string, TableRow>();
    const update: RowUpdate[] = [], append: RowValues[] = [];
    const usable = ledger?.available ? ledger : null;
    const sources = new Map<string, UsageSource[]>();
    for (const source of usable?.sources ?? []) if (source.usageItemId && source.eligible) sources.set(source.usageItemId, [...(sources.get(source.usageItemId) ?? []), source]);
    for (const list of sources.values()) list.sort(byDate);
    const unreadable = new Set(usable?.usageUnreadable ?? []);
    const categories = new Map((usable?.categories ?? []).map((category) => [category.id, category.path]));

    for (const row of rows) {
      if (row.empty) continue;
      const v = row.values, oldId = text(v.id);
      const issue = (reason: string) => snapshot.issues.push({ message: `usageItems 第 ${row.rowNumber} 列：${reason}` });
      if (oldId && known.has(oldId)) { if (v.deletedAt == null) issue('編號重複'); continue; }
      const id = oldId || newId(now);
      known.set(id, row);
      if (row.errors.includes('deletedAt')) { issue('刪除時間格式有誤'); continue; }
      if (v.deletedAt != null) continue;
      const item: UsageItem = {
        id, rowNumber: row.rowNumber, createdAt: number(v.createdAt) ?? now, createdVia: text(v.createdVia) || 'sheet',
        name: text(v.name), categoryId: text(v.categoryId), categoryPath: normPath(text(v.categoryPath)), purchaseDate: text(v.purchaseDate), startDate: text(v.startDate),
        price: number(v.price), currency: text(v.currency).toUpperCase() || 'TWD', note: text(v.note),
        endDate: text(v.endDate), endReason: text(v.endReason), soldAmount: number(v.soldAmount), soldCurrency: text(v.soldCurrency).toUpperCase() || text(v.currency).toUpperCase() || 'TWD',
        moneyAmounts: readExpiryAmounts(v.moneyAmounts), moneyCount: number(v.moneyCount) ?? 0, edited: v.edited === true, origin: readOrigin(v.moneyOrigin),
      };
      const problem = row.errors.length ? `欄位格式有誤（${row.errors.join('、')}）` : !item.name ? '沒有填名稱' : !validDate(item.purchaseDate) ? '沒有填取得日期'
        : !validAmount(item.price) || !validAmount(item.soldAmount) ? '金額請填 0 以上的數字' : !validCurrency(item.currency) || !validCurrency(item.soldCurrency) ? '幣別有誤'
        : item.endDate && item.endDate < usageStart(item) ? '結束日早於開始日期' : !item.endDate && (item.endReason || item.soldAmount != null) ? '填了結束原因或賣出金額，但沒有填結束日' : '';
      if (problem) { issue(problem); continue; }
      const values: RowValues = {};
      if (!oldId) values.id = id;
      if (v.createdAt == null) values.createdAt = now;
      if (!text(v.createdVia)) values.createdVia = 'sheet';
      if (!text(v.currency)) values.currency = item.currency;
      // 已結束的物品保留結束時的內容與成本，不再依記帳更新。
      if (usable && !item.endDate) {
        if (unreadable.has(id)) snapshot.issues.push({ message: `「${item.name}」連結的記帳讀不出來，暫時保留原本資料。請到記帳的「需要補齊」修正。` });
        else Object.assign(values, reconcile(item, sources.get(id) ?? []));
        const path = categories.get(item.categoryId);
        if (path && path !== item.categoryPath && values.deletedAt == null) {
          if (item.origin?.categoryPath === item.categoryPath) { item.origin = { ...item.origin, categoryPath: path }; values.moneyOrigin = JSON.stringify(item.origin); }
          values.categoryPath = item.categoryPath = path;
        }
      }
      if (Object.keys(values).length) update.push({ rowNumber: row.rowNumber, expectId: oldId, expectRaw: row.raw, values: { ...values, updatedAt: now } });
      if (values.deletedAt != null) snapshot.removed.push(item.name);
      else snapshot.items.push(item);
    }

    // 記帳新勾選的物品：用記帳裡的固定編號建立，重複載入不會多建。
    const appended: UsageItem[] = [];
    for (const [id, list] of sources) {
      const row = known.get(id);
      if (row) {
        if (row.values.deletedAt != null && !row.errors.includes('deletedAt')) snapshot.issues.push({ message: `「${text(row.values.name) || sourceName(list[0])}」已從使用追蹤刪除，但記帳還勾著「加入使用追蹤」。`,
          deleted: { itemId: id, rowNumber: row.rowNumber } });
        continue;
      }
      if (unreadable.has(id)) { snapshot.issues.push({ message: `「${sourceName(list[0])}」有部分記帳讀不出來，修正後才會加入使用追蹤。` }); continue; }
      const origin = originOf(list[0]), moneyAmounts = usageAmounts(list);
      const base = { name: origin.name, categoryId: origin.categoryId, categoryPath: origin.categoryPath, purchaseDate: origin.purchaseDate, currency: 'TWD' };
      append.push({ ...base, categoryId: base.categoryId || null, categoryPath: base.categoryPath || null, id, createdAt: now, updatedAt: now, createdVia: 'money',
        moneyAmounts: JSON.stringify(moneyAmounts), moneyCount: list.length, moneyOrigin: JSON.stringify(origin) });
      appended.push({ ...base, id, rowNumber: 0, createdAt: now, createdVia: 'money', startDate: '', price: null, note: '', endDate: '', endReason: '', soldAmount: null, soldCurrency: 'TWD',
        moneyAmounts, moneyCount: list.length, edited: false, origin });
    }
    if (update.length) await this.write([{ table: 'usageItems', update }]);
    if (append.length) {
      const numbers = await this.backend.append('usageItems', append);
      appended.forEach((item, i) => { item.rowNumber = numbers[i]; });
      snapshot.items.push(...appended);
    }
    return snapshot;
  }

  async add(draft: UsageDraft, ledger: UsageLedger | null): Promise<string> {
    const now = Date.now(), id = newId(now);
    await this.write([{ table: 'usageItems', append: [{ ...draftValues(draft, ledger), id, createdAt: now, updatedAt: now, createdVia: 'usage' }] }]);
    return id;
  }

  async edit(item: UsageItem, draft: UsageDraft, ledger: UsageLedger | null) {
    await this.update(item, { ...draftValues(draft, ledger, item), edited: true });
  }

  /** 沒有連結、但還留著多幣別的原記帳金額時，讓使用者清掉 */
  async clearMoneyAmounts(item: UsageItem) {
    if (item.moneyCount) throw new Error('請先取消記帳連結');
    await this.update(item, { moneyAmounts: null, edited: true });
  }

  /** 結束使用；已結束的再呼叫一次就是更正 */
  async finish(item: UsageItem, end: UsageEnd, today = todayKey()) {
    if (!validDate(end.endDate)) throw new Error('請填正確的結束日');
    if (end.endDate > today) throw new Error('結束日不能晚於今天');
    if (end.endDate < usageStart(item)) throw new Error('結束日不能早於開始日期');
    if (!validAmount(end.soldAmount)) throw new Error('賣出金額請填 0 以上的數字');
    if (!validCurrency(end.soldCurrency)) throw new Error('請選擇有效幣別');
    await this.update(item, { endDate: end.endDate, endReason: end.endReason.trim() || null, soldAmount: end.soldAmount == null ? null : roundMoney(end.soldAmount, end.soldCurrency),
      soldCurrency: end.soldAmount == null ? null : end.soldCurrency, edited: true });
  }

  async restore(item: UsageItem) {
    if (!item.endDate) throw new Error('這件物品還在使用中');
    await this.update(item, { endDate: null, endReason: null, soldAmount: null, soldCurrency: null, edited: true });
  }

  private setLinks(sources: UsageSource[], itemId: string | null) {
    const now = Date.now();
    return this.backend.update('moneyLines', sources.map((source) => ({ rowNumber: source.rowNumber!, expectId: source.lineId,
      expectRaw: { usageItemId: source.usageRaw ?? null }, values: { usageItemId: itemId, updatedAt: now } })));
  }

  /** 把記帳明細加到這件物品。replacePrice：這些記帳就是原本手動填的金額，改以記帳為準。 */
  async link(item: UsageItem, ledger: UsageLedger, lineIds: string[], replacePrice: boolean) {
    if (item.endDate) throw new Error('請先恢復使用中，再連結記帳');
    const chosen = [...new Set(lineIds)].map((id) => ledger.sources.find((source) => source.lineId === id && source.eligible));
    if (!chosen.length || chosen.some((source) => !source)) throw new Error('請選擇有效的支出明細');
    if (chosen.some((source) => source!.usageItemId)) throw new Error('每筆記帳明細只能連到一件物品');
    await this.setLinks(chosen as UsageSource[], item.id);
    if (replacePrice && (item.price != null || item.moneyAmounts.length)) await this.update(item, { price: null, edited: true });
  }

  async unlink(item: UsageItem, ledger: UsageLedger, lineId: string) {
    if (item.endDate) throw new Error('請先恢復使用中，再移除記帳');
    const source = ledger.sources.find((entry) => entry.lineId === lineId && entry.usageItemId === item.id);
    if (!source) throw new Error('這筆記帳已變更，請重新整理');
    await this.setLinks([source], null);
  }

  /** 刪除物品：先取消記帳勾選再標記刪除，中途失敗也不會被重新建立 */
  async remove(item: UsageItem, ledger: UsageLedger | null) {
    if (item.moneyCount && !ledger?.available) throw new Error('需要先讀取記帳才能刪除，請重新整理');
    const linked = usageSources(ledger, item.id);
    if (linked.length) await this.setLinks(linked, null);
    await this.update(item, { deletedAt: Date.now() });
  }

  /** 物品已刪除、記帳還勾著：取消勾選，或把物品救回來 */
  async resolveDeleted(target: NonNullable<UsageIssue['deleted']>, ledger: UsageLedger, action: 'unlink' | 'restore') {
    if (action === 'unlink') await this.setLinks(usageSources(ledger, target.itemId), null);
    else await this.update({ rowNumber: target.rowNumber, id: target.itemId }, { deletedAt: null, edited: true });
  }
}
