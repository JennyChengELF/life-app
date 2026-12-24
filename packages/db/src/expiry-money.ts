import type { Backend, RowUpdate, RowValues, TableRow } from './backend';
import { SheetsBackend } from './sheets-backend';
import { newId } from './ids';
import { toDateKey, todayKey } from './time';
import { ExpiryStore, expiryDraftValues, expiryExtension, parseExpiryDate, type ExpiryBatch, type ExpiryDraft, type ExpirySnapshot } from './expiry';
import { expiryTrackingFrom, expiryTrackingValues, type ExpiryAmount, type ExpiryTracking } from './expiry-link';
import { fmtMoney, lastName, normPath, roundMoney, splitEven, txnCurrency, type LineInput, type MoneySnapshot, type Txn, type TxnInput } from './money';

export interface ExpirySource {
  transactionId: string; lineId: string; rowNumber?: number; transactionRow?: number;
  date: string; time: number; name: string; store: string; categoryId: string; categoryPath: string; categoryInactive: boolean;
  amount: number; currency: string; twdAmount: number | null; eligible: boolean; tracking?: ExpiryTracking;
  trackingRaw?: Record<string, unknown>;
  /** 使用追蹤的物品編號（一筆明細最多連到一件物品） */
  usageItemId?: string; usageRaw?: unknown;
}
export interface ExpiryMoneyLedger {
  sources: ExpirySource[];
  transactions: { id: string; rowNumber: number; pending: string }[];
  /** 有沒有找到記帳試算表 */
  available?: boolean;
  categories?: { id: string; path: string; archived: boolean; kind: string }[];
  /** 勾了使用追蹤、但交易或金額讀不出來的物品編號；不可當成已取消 */
  usageUnreadable?: string[];
}
export interface ExpiryPending { id: string; rowNumber: number; pending: string }
interface GroupSource {
  transactionId: string; lineId: string; date: string; name: string; categoryId: string; categoryPath: string; categoryInactive: boolean;
  amounts: ExpiryAmount[];
}
interface BatchSlot { id: string; slot: number }
interface ExpiryCommand {
  groupId: string; action: 'sync' | 'refresh' | 'remove' | 'detach'; source?: GroupSource; count?: number;
  defaultDate?: string; precision?: 'day' | 'month'; removeIds?: string[]; releaseIds?: string[]; keepReleasedAmount?: boolean;
  attach?: BatchSlot[]; creates?: BatchSlot[]; inheritedTag?: string;
  extension?: { id: string; date: string; note: string };
  newDraft?: ExpiryDraft;
}
const text = (v: unknown) => String(v ?? '').trim();
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : null;
const live = (r: TableRow) => !r.empty && r.values.deletedAt == null;
const asDate = (v: unknown) => text(v);
const countValid = (count: number) => Number.isInteger(count) && count >= 1 && count <= 100;
const moneyReady = new WeakSet<Backend>();
const expiryReady = new WeakSet<Backend>();
const pendingKey = 'life.expiry.pending';
export function markExpiryPending() { try { globalThis.localStorage?.setItem(pendingKey, '1'); } catch { /* storage may be unavailable */ } }
export function hasExpiryPendingHint() { try { return globalThis.localStorage?.getItem(pendingKey) === '1'; } catch { return false; } }
function clearExpiryPendingHint() { try { globalThis.localStorage?.removeItem(pendingKey); } catch { /* storage may be unavailable */ } }

export const expiryAmountLabel = (parts: ExpiryAmount[]) => parts.map((item) => fmtMoney(item.amount, item.currency)).join('＋');
export const expiryBatchAmountLabel = (batch: Pick<ExpiryBatch, 'amountParts' | 'amount' | 'currency'>) => batch.amountParts.length
  ? expiryAmountLabel(batch.amountParts) : fmtMoney(batch.amount, batch.currency);

export function sourceAmounts(sources: ExpirySource[]): ExpiryAmount[] {
  if (!sources.length) return [];
  const currencies = new Set(sources.map((source) => source.currency));
  if (currencies.size > 1 && sources.every((source) => source.twdAmount != null)) return [{ currency: 'TWD', amount: roundMoney(sources.reduce((sum, source) => sum + source.twdAmount!, 0)) }];
  const totals = new Map<string, number>();
  for (const source of sources) totals.set(source.currency, (totals.get(source.currency) ?? 0) + source.amount);
  return [...totals].map(([currency, amount]) => ({ currency, amount: roundMoney(amount, currency) }));
}

function sourceTwd(currency: string, amount: number, total: number | null, twd: number | null) {
  return currency === 'TWD' ? amount : amount === 0 ? 0 : twd != null && total != null && total > 0 ? amount * twd / total : null;
}

export function expiryEligible(txn: Pick<TxnInput, 'direction' | 'paidBy' | 'debtRepayment'>, line: Pick<LineInput, 'kind' | 'amount'>) {
  return line.kind === '支出' && Number.isFinite(line.amount) && line.amount >= 0 && !txn.debtRepayment &&
    (txn.direction === '出' || (!txn.direction && !!txn.paidBy));
}

function sourcesForTxn(txn: TxnInput, id: string, lineIds: string[], snap: Pick<MoneySnapshot, 'accounts' | 'categories'>, existing?: Txn): ExpirySource[] {
  const currency = txnCurrency(txn, snap.accounts);
  return txn.lines.map((line, i) => {
    const category = snap.categories.find((item) => item.path === line.category);
    const old = existing?.lines.find((item) => item.id === lineIds[i]);
    return { transactionId: id, lineId: lineIds[i], rowNumber: old?.rowNumber, transactionRow: existing?.rowNumber,
      date: toDateKey(txn.time), time: txn.time, name: line.note?.trim() || txn.note?.trim() || lastName(line.category ?? '') || '未分類',
      store: txn.store ?? '', categoryId: category?.id ?? '', categoryPath: line.category ?? '', categoryInactive: !!line.category && (!category || category.archived),
      amount: roundMoney(line.amount, currency), currency, twdAmount: sourceTwd(currency, line.amount, txn.amount, txn.twdAmount ?? null),
      eligible: expiryEligible(txn, line), tracking: line.expiry ?? undefined };
  });
}

export function expirySourcesFromSnapshot(snap: MoneySnapshot): ExpirySource[] {
  return snap.txns.flatMap((txn) => sourcesForTxn(txn, txn.id, txn.lines.map((line) => line.id), snap, txn));
}

export function pendingExpiryRows(rows: TableRow[]): ExpiryPending[] {
  return rows.flatMap((row) => {
    const pending = text(row.values.expiryPending), id = text(row.values.id);
    return pending && id ? [{ id, rowNumber: row.rowNumber, pending }] : [];
  });
}

/** 只在使用效期連結、處理異常或開啟使用追蹤時，載入記帳必要四張表。 */
export async function loadExpiryMoneyLedger(backend: Backend): Promise<ExpiryMoneyLedger> {
  if (backend instanceof SheetsBackend && !moneyReady.has(backend)) {
    if (!backend.fileUrl('money') && !await backend.openExisting('money')) return { sources: [], transactions: [], available: false };
    await backend.init(['money']);
    moneyReady.add(backend);
  }
  const [transactions, lines, accounts, categories] = await Promise.all([
    backend.read('moneyTransactions'), backend.read('moneyLines'), backend.read('moneyAccounts'), backend.read('moneyCategories'),
  ]);
  const heads = new Map(transactions.filter(live).map((row) => [text(row.values.id), row]));
  const accountMap = new Map(accounts.filter(live).map((row) => [text(row.values.name), text(row.values.currency)]));
  const categoryMap = new Map(categories.filter(live).map((row) => [normPath(text(row.values.path)), row.values]));
  const usageUnreadable: string[] = [];
  const sources = lines.filter(live).flatMap((row): ExpirySource[] => {
    const v = row.values, id = text(v.id), transactionId = text(v.transaction), head = heads.get(transactionId);
    const usageItemId = text(v.usageItemId) || undefined;
    const skip = () => { if (usageItemId) usageUnreadable.push(usageItemId); return []; };
    if (!head || !id) return skip();
    const tx = head.values, amount = num(v.amount);
    if (amount == null) return skip();
    const currency = text(tx.origCurrency) || accountMap.get(text(tx.account)) || text(tx.currency) || 'TWD';
    const path = normPath(text(v.category)), category = categoryMap.get(path);
    const date = asDate(tx.date) || (typeof tx.time === 'number' ? toDateKey(tx.time) : '');
    if (!date) return skip();
    return [{ transactionId, transactionRow: head.rowNumber, lineId: id, rowNumber: row.rowNumber, date, time: num(tx.time) ?? Date.parse(date),
      name: text(v.note) || text(tx.note) || lastName(path) || '未分類', store: text(tx.store), categoryPath: path, categoryId: text(category?.id),
      categoryInactive: !!path && (!category || category.archived === true), amount, currency, twdAmount: sourceTwd(currency, amount, num(tx.amount), num(tx.twdAmount)),
      eligible: v.kind === '支出' && amount >= 0 && (tx.direction === '出' || (!tx.direction && !!tx.paidBy)) && !text(tx.settles).includes('"repayment"'), tracking: expiryTrackingFrom(v),
      trackingRaw: { expiryGroupId: row.raw.expiryGroupId, expiryTracked: row.raw.expiryTracked, expiryCount: row.raw.expiryCount }, usageItemId, usageRaw: row.raw.usageItemId }];
  });
  return { available: true, usageUnreadable, categories: categories.filter(live).flatMap((row) => { const path = normPath(text(row.values.path));
    return path ? [{ id: text(row.values.id), path, archived: row.values.archived === true, kind: text(row.values.kind) }] : []; }), sources, transactions: transactions.flatMap((row) => text(row.values.id) ? [{ id: text(row.values.id), rowNumber: row.rowNumber, pending: text(row.values.expiryPending) }] : []) };
}

function byDate(a: ExpirySource, b: ExpirySource) { return a.date.localeCompare(b.date) || a.time - b.time || a.lineId.localeCompare(b.lineId); }
function groupOf(sources: ExpirySource[], groupId: string) { return sources.filter((source) => source.tracking?.groupId === groupId); }
export function primaryExpirySource(sources: ExpirySource[], groupId: string) {
  const group = groupOf(sources, groupId).sort(byDate);
  return group.find((source) => source.tracking?.primary) ?? group[0];
}

function canonicalTracking(sources: ExpirySource[], groupId: string, config: ExpiryTracking, preferred?: string) {
  const primary = sources.find((source) => source.lineId === preferred) ?? sources.find((source) => source.tracking?.primary) ?? [...sources].sort(byDate)[0];
  if (!primary) throw new Error('找不到效期追蹤的來源記帳');
  const count = config.count ?? 1;
  if (!countValid(count)) throw new Error('效期份數請填 1～100 的整數');
  const expiry = parseExpiryDate(config.defaultDate ?? '', config.precision);
  if (!expiry) throw new Error('效期日期格式有誤');
  for (const source of sources) source.tracking = { groupId, primary: source === primary,
    ...(source === primary ? { count, defaultDate: expiry.date, precision: expiry.precision } : {}), installment: !!config.installment };
  return primary;
}

async function readyExpiry(backend: Backend) {
  if (backend instanceof SheetsBackend && !expiryReady.has(backend)) { await backend.init(['expiry']); expiryReady.add(backend); }
  return new ExpiryStore(backend).load();
}

/** 分類設定更新時按需找既有的效期試算表，未使用效期的帳號不會因此建立新檔。 */
export async function syncExpiryCategorySettings(backend: Backend, categories: MoneySnapshot['categories']) {
  if (backend instanceof SheetsBackend && !backend.fileUrl('expiry')) {
    if (!await backend.openExisting('expiry')) return;
  }
  const store = new ExpiryStore(backend);
  const snapshot = await readyExpiry(backend);
  await store.syncCategories(snapshot, categories.map((item) => ({ id: item.id, path: item.path, archived: item.archived })));
}

function makeCommand(groupId: string, sources: ExpirySource[], snapshot: ExpirySnapshot, options: {
  removeIds?: string[]; releaseIds?: string[]; attachIds?: string[]; extension?: ExpiryCommand['extension'];
} = {}): ExpiryCommand {
  const primary = primaryExpirySource(sources, groupId);
  if (!primary?.tracking) throw new Error('找不到主要記帳');
  const count = primary.tracking.count ?? 1;
  const existing = snapshot.batches.filter((batch) => batch.expiryGroupId === groupId);
  const removeIds = [...new Set(options.removeIds ?? [])], releaseIds = [...new Set(options.releaseIds ?? [])];
  const removed = new Set([...removeIds, ...releaseIds]);
  if ([...removed].some((id) => !existing.some((item) => item.id === id && !item.endReason))) throw new Error('只能移除使用中批次，請重新整理');
  const kept = existing.filter((item) => !removed.has(item.id));
  const attach = [...new Set(options.attachIds ?? [])].filter((id) => !kept.some((item) => item.id === id));
  if (attach.some((id) => !snapshot.batches.some((item) => item.id === id && !item.endReason && !item.expiryGroupId))) throw new Error('選取的批次已連結或結束，請重新整理');
  const missing = count - kept.length - attach.length;
  if (missing < 0) throw new Error(`請指定要移除的 ${-missing} 筆使用中批次（歷史不能移除）`);
  let slot = snapshot.groupSlots[groupId] ?? 0;
  const attachSlots = attach.map((id) => ({ id, slot: ++slot }));
  const creates = Array.from({ length: missing }, () => ({ id: newId(), slot: ++slot }));
  const active = kept.filter((item) => !item.endReason);
  const tag = active.length && active.every((item) => item.productTagId === active[0].productTagId) ? active[0].productTagId : '';
  return { groupId, action: 'sync', count, defaultDate: primary.tracking.defaultDate, precision: primary.tracking.precision,
    source: { transactionId: primary.transactionId, lineId: primary.lineId, date: primary.date, name: primary.name, categoryId: primary.categoryId,
      categoryPath: primary.categoryPath, categoryInactive: primary.categoryInactive, amounts: sourceAmounts(sources) },
    removeIds, releaseIds, keepReleasedAmount: kept.length + attach.length === 0 && !creates.length,
    attach: attachSlots, creates, inheritedTag: tag || undefined, extension: options.extension };
}

const clearSource: RowValues = { expiryGroupId: null, moneyTransactionId: null, moneyLineId: null, sourceSlot: null, sourceCount: null, sourceAmounts: null };
function batchUpdate(item: ExpiryBatch, values: RowValues, now: number): RowUpdate {
  return { rowNumber: item.rowNumber, expectId: item.id, values: { ...values, updatedAt: now } };
}

/** 固定批次編號與明確移除名單使跨表重試可重入。只執行使用者已確認的刪除。 */
function commandWrites(snapshot: ExpirySnapshot, command: ExpiryCommand) {
  const now = Date.now(), updates: RowUpdate[] = [], appends: RowValues[] = [];
  const group = snapshot.batches.filter((batch) => batch.expiryGroupId === command.groupId);
  // 直接修改試算表造成份數不符時，交給需要處理；快照同步不自行增刪。
  if (command.action === 'refresh' && group.length !== command.count) return { update: updates, append: appends };
  if (command.action === 'remove' || command.action === 'detach') {
    const targets = snapshot.batches.filter((batch) => !batch.endReason && (batch.expiryGroupId === command.groupId ||
      (command.action === 'detach' && command.releaseIds?.includes(batch.id) && !batch.expiryGroupId)));
    for (const item of targets) updates.push(batchUpdate(item,
      command.action === 'remove' ? { deletedAt: now } : clearSource, now));
  } else {
    if (!command.source || !countValid(command.count ?? 0)) throw new Error('效期同步命令內容有誤');
    const source = command.source, removed = new Set([...(command.removeIds ?? []), ...(command.releaseIds ?? [])]);
    for (const item of snapshot.batches.filter((batch) => removed.has(batch.id) && (batch.expiryGroupId === command.groupId || !batch.expiryGroupId))) {
      if (item.endReason) throw new Error('要移除的批次已結束，請在需要處理確認');
      updates.push(batchUpdate(item, command.removeIds?.includes(item.id) ? { deletedAt: now } :
        { ...clearSource, ...(command.keepReleasedAmount ? {} : { amount: null, amountParts: null }) }, now));
    }
    const slotMap = new Map([...(command.attach ?? []), ...(command.creates ?? [])].map((item) => [item.id, item.slot]));
    const targets = group.filter((item) => !removed.has(item.id));
    for (const attach of command.attach ?? []) {
      if (targets.some((item) => item.id === attach.id)) continue;
      const item = snapshot.batches.find((batch) => batch.id === attach.id);
      if (!item || item.endReason || item.expiryGroupId) throw new Error('選取的效期批次已變更，請在需要處理確認');
      targets.push(item);
    }
    const newSlots = (command.creates ?? []).filter((slot) => !targets.some((item) => item.id === slot.id));
    const all = [...targets.map((item) => ({ id: item.id, slot: slotMap.get(item.id) ?? item.sourceSlot ?? 0, item })),
      ...newSlots.map((slot) => ({ ...slot, item: undefined }))].sort((a, b) => a.slot - b.slot || a.id.localeCompare(b.id));
    if (all.length !== command.count) throw new Error('效期份數已變更，請在需要處理確認');
    const split = source.amounts.map((part) => ({ currency: part.currency, amounts: splitEven(part.amount, all.length, all.length - 1, part.currency) }));
    all.forEach(({ id, slot, item }, i) => {
      const parts = split.map((part) => ({ currency: part.currency, amount: part.amounts[i] }));
      const money: RowValues = { amount: parts.length === 1 ? parts[0].amount : null, currency: parts.length === 1 ? parts[0].currency : 'TWD',
        amountParts: parts.length > 1 ? JSON.stringify(parts) : null,
        sourceAmounts: JSON.stringify(source.amounts), sourceCount: command.count!, moneyTransactionId: source.transactionId, moneyLineId: source.lineId,
        expiryGroupId: command.groupId, sourceSlot: slot || i + 1, recordDate: source.date };
      const active: RowValues = { name: source.name, categoryId: source.categoryId || null, categoryPath: source.categoryPath || null, categoryInactive: source.categoryInactive };
      const extension: RowValues = command.extension?.id === id ? { expiryDate: command.extension.date, expiryPrecision: 'day', note: command.extension.note } : {};
      if (item) updates.push(batchUpdate(item, { ...money, ...(!item.endReason ? active : {}), ...extension }, now));
      else appends.push({ id, createdAt: now, updatedAt: now, createdVia: 'expiry',
        ...(command.newDraft ? expiryDraftValues(command.newDraft) : { expiryDate: command.defaultDate || null, expiryPrecision: command.defaultDate ? command.precision ?? 'day' : null, productTagId: command.inheritedTag || null }),
        ...money, ...active });
    });
  }
  return { update: updates, append: appends };
}

async function applyCommands(backend: Backend, snapshot: ExpirySnapshot, commands: ExpiryCommand[]) {
  if (!backend.writeBatch) throw new Error('資料來源不支援效期批次同步');
  if (new Set(commands.map((command) => command.groupId)).size !== commands.length) throw new Error('同一群組有重複同步命令');
  const changes = commands.map((command) => commandWrites(snapshot, command));
  const update = changes.flatMap((change) => change.update), append = changes.flatMap((change) => change.append);
  if (update.length || append.length) await backend.writeBatch([{ table: 'expiryBatches', update, append }]);
}

export async function retryMoneyExpiry(backend: Backend, pending: ExpiryPending[]): Promise<string[]> {
  if (!pending.length) return [];
  const run = async () => {
    // 同瀏覽器的兩個 APP 可能同時開啟；取得共用鎖後再確認命令仍在來源端。
    const ids = new Set(pending.map((row) => row.id));
    let current: ExpiryPending[];
    try { current = pendingExpiryRows(await backend.read('moneyTransactions')).filter((row) => ids.has(row.id)); }
    catch (error) { return [`記帳已儲存，效期資料尚未同步：${error instanceof Error ? error.message : String(error)}`]; }
    if (!current.length) { clearExpiryPendingHint(); return []; }
    return replayMoneyExpiry(backend, current);
  };
  return globalThis.navigator?.locks ? globalThis.navigator.locks.request('life-expiry-sync', run) : run();
}

async function replayMoneyExpiry(backend: Backend, pending: ExpiryPending[]): Promise<string[]> {
  markExpiryPending();
  const issues: string[] = [];
  let snapshot: ExpirySnapshot;
  try { snapshot = await readyExpiry(backend); }
  catch (error) { return [`記帳已儲存，效期資料尚未同步：${error instanceof Error ? error.message : String(error)}`]; }
  for (const [index, row] of pending.entries()) {
    try {
      const commands: ExpiryCommand[] = JSON.parse(row.pending);
      if (!Array.isArray(commands) || !commands.length || commands.some((command) => !command?.groupId || !['sync','refresh','remove','detach'].includes(command.action))) throw new Error('效期同步命令格式有誤');
      await applyCommands(backend, snapshot, commands);
      await backend.update('moneyTransactions', [{ rowNumber: row.rowNumber, expectId: row.id, expectRaw: { expiryPending: row.pending }, values: { expiryPending: null } }]);
    } catch (error) { issues.push(`記帳已儲存，效期資料尚未同步：${error instanceof Error ? error.message : String(error)}`); }
    if (index + 1 < pending.length) {
      try { snapshot = await new ExpiryStore(backend).load(); }
      catch (error) { issues.push(`記帳已儲存，效期資料尚未同步：${error instanceof Error ? error.message : String(error)}`); break; }
    }
  }
  if (!issues.length) clearExpiryPendingHint();
  return issues;
}

export interface ExpiryTxnReplacement { id: string; input: TxnInput; lineIds: string[]; existing?: Txn }
export interface ExpiryMoneyPlan { pending: string; otherUpdates: RowUpdate[] }

/** 帳單配對、分類改名等直接改動記帳欄位的入口，利用前後快照只同步受影響的群組。 */
export async function syncChangedExpirySources(backend: Backend, before: MoneySnapshot, after: MoneySnapshot): Promise<string[]> {
  if (!after.txns.some((txn) => txn.lines.some((line) => line.expiry))) return [];
  const old = new Map(expirySourcesFromSnapshot(before).filter((source) => source.tracking).map((source) => [source.lineId, source]));
  const sources = expirySourcesFromSnapshot(after).filter((source) => source.tracking);
  const fingerprint = (source: ExpirySource) => JSON.stringify([source.name, source.date, source.categoryId, source.categoryPath, source.categoryInactive, source.amount, source.currency, source.twdAmount]);
  const changed = new Set(sources.flatMap((source) => {
    const previous = old.get(source.lineId);
    return previous?.tracking?.groupId === source.tracking?.groupId && previous && fingerprint(previous) !== fingerprint(source) ? [source.tracking!.groupId] : [];
  }));
  if (!changed.size) return [];
  try {
    const anchors = new Map<string, { rowNumber: number; commands: ExpiryCommand[] }>();
    for (const groupId of changed) {
      const group = groupOf(sources, groupId), primary = primaryExpirySource(group, groupId);
      if (!primary?.tracking || primary.transactionRow == null || !countValid(primary.tracking.count ?? 0) || group.some((source) => !source.eligible)) continue;
      const entry = anchors.get(primary.transactionId) ?? { rowNumber: primary.transactionRow, commands: [] };
      entry.commands.push({ action: 'refresh', groupId, count: primary.tracking.count,
        source: { transactionId: primary.transactionId, lineId: primary.lineId, date: primary.date, name: primary.name,
          categoryId: primary.categoryId, categoryPath: primary.categoryPath, categoryInactive: primary.categoryInactive, amounts: sourceAmounts(group) } });
      anchors.set(primary.transactionId, entry);
    }
    const pending = [...anchors].map(([id, entry]) => ({ id, rowNumber: entry.rowNumber, pending: JSON.stringify(entry.commands) }));
    if (!pending.length) return [];
    await backend.update('moneyTransactions', pending.map((entry) => ({ rowNumber: entry.rowNumber, expectId: entry.id,
      expectRaw: { expiryPending: null }, values: { expiryPending: entry.pending } })));
    return retryMoneyExpiry(backend, pending);
  } catch (error) { return [`記帳已儲存，效期資料尚未同步：${error instanceof Error ? error.message : String(error)}`]; }
}

/** 記帳正常入口的前置規劃。沒有追蹤明細就直接回傳，完全不讀效期試算表。 */
export async function planMoneyExpiry(backend: Backend, snap: MoneySnapshot, old: Txn[], replacements: ExpiryTxnReplacement[]): Promise<ExpiryMoneyPlan | null> {
  if (!old.some((txn) => txn.lines.some((line) => line.expiry)) && !replacements.some((entry) => entry.input.lines.some((line) => line.expiry))) return null;
  if (snap.expirySyncIssues?.length) throw new Error('請先重新整理並完成效期同步，再修改追蹤中的記帳');
  const snapshot = await readyExpiry(backend);
  const before = expirySourcesFromSnapshot(snap), oldIds = new Set(old.map((txn) => txn.id));
  const previous = before.filter((source) => oldIds.has(source.transactionId));
  const affected = new Set(previous.flatMap((source) => source.tracking ? [source.tracking.groupId] : []));
  const cancel = new Set<string>(), detach = new Set<string>();
  const requested = new Map<string, ExpiryTracking>();
  const next: ExpirySource[] = [];
  for (const entry of replacements) {
    entry.input.lines = entry.input.lines.map((line, i) => {
      const oldLine = previous.find((source) => source.lineId === entry.lineIds[i]);
      const tracking = line.expiry === undefined ? oldLine?.tracking : line.expiry;
      if (oldLine?.tracking && !expiryEligible(entry.input, line)) detach.add(oldLine.tracking.groupId);
      else if (oldLine?.tracking && line.expiry === null) cancel.add(oldLine.tracking.groupId);
      if (!tracking || !expiryEligible(entry.input, line)) return { ...line, expiry: null };
      const normalized = { ...tracking, groupId: tracking.groupId || newId() };
      affected.add(normalized.groupId);
      if (normalized.count !== undefined) requested.set(normalized.groupId, normalized);
      return { ...line, expiry: normalized };
    });
    // 變更交易種類時原明細可能整組重建，依新交易判斷解除連結。
    if (entry.input.direction !== '出' && !entry.input.paidBy) {
      for (const source of previous.filter((item) => item.transactionId === entry.id && item.tracking)) detach.add(source.tracking!.groupId);
    }
    next.push(...sourcesForTxn(entry.input, entry.id, entry.lineIds, snap, entry.existing));
  }
  const after = [...before.filter((source) => !oldIds.has(source.transactionId)).map((source) => ({ ...source })), ...next];
  const commands: ExpiryCommand[] = [];
  for (const groupId of affected) {
    const prior = primaryExpirySource(before, groupId)?.tracking;
    const group = groupOf(after, groupId);
    if (cancel.has(groupId) || !group.length) {
      for (const source of group) source.tracking = undefined;
      const action = !cancel.has(groupId) && detach.has(groupId) ? 'detach' : 'remove';
      commands.push({ groupId, action, ...(action === 'detach' ? { releaseIds: snapshot.batches.filter((item) => item.expiryGroupId === groupId && !item.endReason).map((item) => item.id) } : {}) });
      continue;
    }
    const config = requested.get(groupId) ?? prior ?? group[0].tracking!;
    const previousCount = prior?.count ?? snapshot.batches.filter((item) => item.expiryGroupId === groupId).length;
    const count = config.count ?? previousCount ?? 1;
    const historyCount = snapshot.batches.filter((item) => item.expiryGroupId === groupId && item.endReason).length;
    if (count < historyCount) throw new Error('效期份數不能少於已有的歷史筆數');
    const actual = snapshot.batches.filter((item) => item.expiryGroupId === groupId).length;
    const removeIds = config.removeIds ?? [];
    if (removeIds.length !== Math.max(0, actual - count)) throw new Error(`請勾選要移除的 ${Math.max(0, actual - count)} 筆使用中效期批次`);
    canonicalTracking(group, groupId, { ...config, count });
    commands.push(makeCommand(groupId, group, snapshot, { removeIds }));
  }
  const byId = new Map(after.map((source) => [source.lineId, source]));
  for (const entry of replacements) entry.input.lines = entry.input.lines.map((line, i) => ({ ...line, expiry: byId.get(entry.lineIds[i])?.tracking ?? null }));
  const otherUpdates = after.flatMap((source): RowUpdate[] => {
    if (oldIds.has(source.transactionId) || next.some((item) => item.lineId === source.lineId) || source.rowNumber == null) return [];
    const oldSource = before.find((item) => item.lineId === source.lineId);
    if (JSON.stringify(oldSource?.tracking) === JSON.stringify(source.tracking)) return [];
    return [{ rowNumber: source.rowNumber, expectId: source.lineId,
      ...(oldSource?.tracking ? { expectRaw: { expiryGroupId: oldSource.tracking.groupId, expiryCount: oldSource.tracking.primary ? oldSource.tracking.count ?? null : null } } : {}),
      values: { ...expiryTrackingValues(source.tracking ?? null), updatedAt: Date.now() } }];
  });
  return commands.length ? { pending: JSON.stringify(commands), otherUpdates } : null;
}

/** 效期 APP 發起操作，先同批寫入記帳來源及同步命令，再執行效期更新。 */
async function commitGroup(backend: Backend, ledger: ExpiryMoneyLedger, sources: ExpirySource[], command: ExpiryCommand) {
  if (!backend.writeBatch) throw new Error('資料來源不支援效期同步');
  if (ledger.transactions.some((row) => row.pending)) throw new Error('已有尚未同步的效期資料，請先重新整理');
  const originalGroup = groupOf(ledger.sources, command.groupId);
  const byId = new Map(sources.map((source) => [source.lineId, source]));
  const touched = [...new Set([...originalGroup.map((source) => source.lineId), ...sources.map((source) => source.lineId)])];
  const original = new Map(ledger.sources.map((source) => [source.lineId, source]));
  const anchor = sources[0] ?? originalGroup[0];
  if (!anchor || anchor.transactionRow == null) throw new Error('找不到來源記帳');
  const pending = JSON.stringify([command]);
  await backend.writeBatch([{ table: 'moneyTransactions', update: [{ rowNumber: anchor.transactionRow, expectId: anchor.transactionId,
    expectRaw: { expiryPending: null }, values: { expiryPending: pending } }] }, { table: 'moneyLines', update: touched.map((id) => {
    const source = original.get(id)!;
    return { rowNumber: source.rowNumber!, expectId: id, expectRaw: source.trackingRaw, values: { ...expiryTrackingValues(byId.get(id)?.tracking ?? null), updatedAt: Date.now() } };
  }) }], { atomic: true });
  markExpiryPending();
  const errors = await retryMoneyExpiry(backend, [{ id: anchor.transactionId, rowNumber: anchor.transactionRow, pending }]);
  return errors[0] ?? '';
}

export class ExpiryMoney {
  constructor(private readonly backend: Backend) {}
  load() { return loadExpiryMoneyLedger(this.backend); }

  async retry(ledger: ExpiryMoneyLedger) { return retryMoneyExpiry(this.backend, ledger.transactions.filter((item) => item.pending)); }

  /** 核對已連結且數量一致的群組，安全補齊試算表直接修改的來源快照。 */
  async refreshSnapshots(snapshot: ExpirySnapshot, ledger: ExpiryMoneyLedger) {
    const groups = new Set(ledger.sources.flatMap((source) => source.tracking ? [source.tracking.groupId] : []));
    const commands: ExpiryCommand[] = [];
    for (const groupId of groups) {
      const sources = groupOf(ledger.sources, groupId);
      const primary = primaryExpirySource(sources, groupId);
      const batches = snapshot.batches.filter((item) => item.expiryGroupId === groupId);
      if (!primary?.tracking || !batches.length || batches.length !== primary.tracking.count || sources.some((source) => !source.eligible)) continue;
      const amounts = sourceAmounts(sources);
      if (batches.every((item) => item.moneyLineId === primary.lineId && item.recordDate === primary.date && item.sourceCount === batches.length &&
        JSON.stringify(item.sourceAmounts) === JSON.stringify(amounts) && (item.endReason || (item.name === primary.name && item.categoryPath === primary.categoryPath && item.categoryId === primary.categoryId && item.categoryInactive === primary.categoryInactive)))) continue;
      commands.push(makeCommand(groupId, sources, snapshot));
    }
    if (commands.length) await applyCommands(this.backend, snapshot, commands);
    return commands.length > 0;
  }

  async link(snapshot: ExpirySnapshot, ledger: ExpiryMoneyLedger, batchIds: string[], lineIds: string[], extension?: ExpiryCommand['extension']) {
    const batches = snapshot.batches.filter((item) => batchIds.includes(item.id) && !item.endReason);
    if (!batches.length || batches.length !== new Set(batchIds).size) throw new Error('請選擇使用中效期批次');
    const groups = [...new Set(batches.map((item) => item.expiryGroupId).filter(Boolean))];
    if (groups.length > 1) throw new Error('請先解除不同群組的連結，再合併記帳');
    const chosen = [...new Set(lineIds)].map((id) => ledger.sources.find((source) => source.lineId === id && source.eligible));
    if (!chosen.length || chosen.some((source) => !source)) throw new Error('請選擇有效的支出明細');
    const linkedGroups = [...new Set(chosen.flatMap((source) => source?.tracking ? [source.tracking.groupId] : []))];
    if (linkedGroups.length > 1 || (groups.length && linkedGroups.some((id) => id !== groups[0]))) throw new Error('每筆記帳明細只能屬於一組效期');
    const groupId = groups[0] ?? linkedGroups[0] ?? newId();
    const existing = groupOf(ledger.sources, groupId);
    const attachIds = batches.filter((item) => !item.expiryGroupId).map((item) => item.id);
    const sourceMap = new Map([...existing, ...chosen as ExpirySource[]].map((source) => [source.lineId, { ...source }]));
    const sources = [...sourceMap.values()];
    const currentPrimary = existing.find((source) => source.tracking?.primary);
    if (currentPrimary?.tracking && snapshot.batches.filter((item) => item.expiryGroupId === groupId).length !== currentPrimary.tracking.count) throw new Error('目前效期份數與記帳不符，請先在需要處理核對');
    const count = snapshot.batches.filter((item) => item.expiryGroupId === groupId).length + attachIds.length;
    if (!countValid(count)) throw new Error('連結後的份數須為 1～100');
    canonicalTracking(sources, groupId, { groupId, primary: true, count,
      defaultDate: currentPrimary?.tracking?.defaultDate ?? batches[0].expiryDate,
      precision: currentPrimary?.tracking?.precision ?? batches[0].expiryPrecision, installment: currentPrimary?.tracking?.installment }, currentPrimary?.lineId ?? chosen[0]!.lineId);
    return commitGroup(this.backend, ledger, sources, makeCommand(groupId, sources, snapshot, { attachIds, extension }));
  }

  /** 新增頁選完記帳才儲存；先寫來源勾選，再以固定批次編號建立效期資料。 */
  async linkNew(snapshot: ExpirySnapshot, ledger: ExpiryMoneyLedger, draft: ExpiryDraft, count: number, lineIds: string[]) {
    if (!countValid(count)) throw new Error('份數請填 1～100 的整數');
    const selected = [...new Set(lineIds)].map((id) => ledger.sources.find((source) => source.lineId === id && source.eligible));
    if (!selected.length || selected.some((source) => !source)) throw new Error('請選擇有效的支出明細');
    const groups = [...new Set(selected.flatMap((source) => source?.tracking ? [source.tracking.groupId] : []))];
    if (groups.length > 1) throw new Error('每筆記帳明細只能屬於一組效期');
    const groupId = groups[0] ?? newId();
    const existing = groupOf(ledger.sources, groupId), primary = primaryExpirySource(existing, groupId);
    const actual = snapshot.batches.filter((batch) => batch.expiryGroupId === groupId).length;
    if (primary?.tracking && primary.tracking.count !== actual) throw new Error('目前效期份數與記帳不符，請先在需要處理核對');
    const sources = [...new Map([...existing, ...selected as ExpirySource[]].map((source) => [source.lineId, { ...source }])).values()];
    const main = canonicalTracking(sources, groupId, { groupId, primary: true, count: actual + count, defaultDate: primary?.tracking?.defaultDate ?? draft.expiryDate,
      precision: primary?.tracking?.precision ?? draft.expiryPrecision, installment: primary?.tracking?.installment }, primary?.lineId ?? selected[0]!.lineId);
    const manual = { ...draft, recordDate: main.date, name: main.name, categoryId: main.categoryId, categoryPath: main.categoryPath,
      categoryInactive: main.categoryInactive, amount: null, currency: main.currency };
    expiryDraftValues(manual);
    return commitGroup(this.backend, ledger, sources, { ...makeCommand(groupId, sources, snapshot), newDraft: manual });
  }

  async release(snapshot: ExpirySnapshot, ledger: ExpiryMoneyLedger, ids: string[], remove = false) {
    const selected = snapshot.batches.filter((item) => ids.includes(item.id) && !item.endReason);
    if (!selected.length || selected.length !== new Set(ids).size) throw new Error('請選擇使用中批次');
    const groupId = selected[0].expiryGroupId;
    if (!groupId || selected.some((item) => item.expiryGroupId !== groupId)) throw new Error('請一次選取同一組效期批次');
    const sources = groupOf(ledger.sources, groupId).map((source) => ({ ...source }));
    if (!sources.length) {
      if (!this.backend.writeBatch) throw new Error('資料來源不支援');
      await this.backend.writeBatch([{ table: 'expiryBatches', update: selected.map((item) => batchUpdate(item, remove ? { deletedAt: Date.now() } : clearSource, Date.now())) }]);
      return '';
    }
    const primary = primaryExpirySource(sources, groupId)!;
    const actual = snapshot.batches.filter((item) => item.expiryGroupId === groupId).length;
    if (primary.tracking?.count !== actual) throw new Error('目前效期份數與記帳不符，請先在需要處理核對');
    const count = actual - selected.length;
    if (!count) {
      const command: ExpiryCommand = { groupId, action: remove ? 'remove' : 'detach', ...(!remove ? { releaseIds: ids } : {}) };
      return commitGroup(this.backend, ledger, [], command);
    }
    canonicalTracking(sources, groupId, { ...primary.tracking!, count });
    return commitGroup(this.backend, ledger, sources, makeCommand(groupId, sources, snapshot, remove ? { removeIds: ids } : { releaseIds: ids }));
  }

  async extend(snapshot: ExpirySnapshot, ledger: ExpiryMoneyLedger, item: ExpiryBatch, count: number, unit: 'day' | 'month' | 'year', comment: string, lineIds: string[]) {
    if (item.endReason || item.kind !== '會員／訂閱' || item.expiryDate < todayKey()) throw new Error('請選擇尚未到期的會員');
    const date = expiryExtension(item.expiryDate, count, unit);
    const label = unit === 'day' ? '天' : unit === 'month' ? '個月' : '年';
    const note = [item.note, `${todayKey().replaceAll('-', '/')} 延長 ${count} ${label}：${item.expiryDate.replaceAll('-', '/')} → ${date.replaceAll('-', '/')}${comment.trim() ? `（${comment.trim()}）` : ''}`].filter(Boolean).join('\n');
    return this.link(snapshot, ledger, [item.id], lineIds, { id: item.id, date, note });
  }

  async repair(snapshot: ExpirySnapshot, ledger: ExpiryMoneyLedger, groupId: string, action: 'create' | 'useCount' | 'remove', removeIds: string[] = []) {
    const sources = groupOf(ledger.sources, groupId).map((source) => ({ ...source }));
    if (!sources.length) throw new Error('找不到來源記帳，請重新連結或解除連結');
    const primary = primaryExpirySource(sources, groupId)!;
    const actual = snapshot.batches.filter((item) => item.expiryGroupId === groupId).length;
    const count = action === 'useCount' ? actual : primary.tracking?.count ?? 1;
    if (action === 'remove' && (actual <= count || new Set(removeIds).size !== actual - count)) throw new Error(`請勾選要移除的 ${Math.max(0, actual - count)} 筆使用中批次`);
    if (!count) return commitGroup(this.backend, ledger, [], { groupId, action: 'remove' });
    canonicalTracking(sources, groupId, { ...primary.tracking!, count });
    return commitGroup(this.backend, ledger, sources, makeCommand(groupId, sources, snapshot, { removeIds: action === 'remove' ? removeIds : [] }));
  }

  async removeInvalidSources(snapshot: ExpirySnapshot, ledger: ExpiryMoneyLedger, groupId: string) {
    const original = groupOf(ledger.sources, groupId), sources = original.filter((source) => source.eligible).map((source) => ({ ...source }));
    const batches = snapshot.batches.filter((item) => item.expiryGroupId === groupId);
    if (sources.length === original.length) throw new Error('來源已變更，請重新整理');
    if (!sources.length) return commitGroup(this.backend, ledger, [], { groupId, action: 'detach', releaseIds: batches.filter((item) => !item.endReason).map((item) => item.id) });
    const primary = primaryExpirySource(original, groupId)!;
    const count = primary.tracking?.count ?? batches.length;
    if (count !== batches.length || !countValid(count)) throw new Error('份數不符，請先核對效期資料');
    canonicalTracking(sources, groupId, { ...primary.tracking!, count });
    return commitGroup(this.backend, ledger, sources, makeCommand(groupId, sources, snapshot));
  }
}
