import type { TableRow } from './backend';
import type { MoneySnapshot, Txn } from './money';
import { addDays, parseDateText, todayKey } from './time';
import { moneyReminderSettings, validReminderDays } from './money-reminder-settings';

export const RECURRING_CYCLES = { weekly: '每週', monthly: '每月', bimonthly: '每兩個月', quarterly: '每季', halfyear: '每半年', yearly: '每年', custom: '自訂' } as const;
export type RecurringCycle = keyof typeof RECURRING_CYCLES;
export interface RecurringInput {
  name: string;
  kind: '支出' | '收入';
  amount: number;
  estimated: boolean;
  accountId: string;
  categoryId: string;
  budgetId: string;
  storeId: string;
  cycle: RecurringCycle;
  everyDays: number | null;
  startDate: string;
  endDate: string;
  note: string;
  archived: boolean;
  reminderEnabled?: boolean;
  reminderDays?: number | null;
}
export interface RecurringRule extends RecurringInput {
  id: string;
  rowNumber: number;
  seriesId: string;
  effectiveDate: string;
}
export interface RecurringPeriod {
  id: string;
  rowNumber: number;
  ruleId: string;
  seriesId: string;
  dueDate: string;
  skipped: boolean;
}
export interface RecurringItem {
  id: string;
  rule: RecurringRule;
  dueDate: string;
  status: 'overdue' | 'due' | 'upcoming' | 'future' | 'completed' | 'skipped';
  txn?: Txn;
  period?: RecurringPeriod;
}

export const blankRecurring = (day = todayKey()): RecurringInput => ({
  name: '', kind: '支出', amount: 0, estimated: false, accountId: '', categoryId: '', budgetId: '', storeId: '',
  cycle: 'monthly', everyDays: null, startDate: day, endDate: '', note: '', archived: false,
});
const text = (value: unknown) => String(value ?? '').trim();
const dateValid = (date: string) => !!date && parseDateText(date) === date;

export function validateRecurring(input: RecurringInput) {
  if (!input.name.trim() || !['支出', '收入'].includes(input.kind) || !Number.isFinite(input.amount) || input.amount < 0) throw new Error('請填寫名稱、收支類型及有效金額');
  if (!Object.hasOwn(RECURRING_CYCLES, input.cycle) || (input.cycle === 'custom' && (!Number.isSafeInteger(input.everyDays) || input.everyDays! < 1))) throw new Error('自訂週期請填大於 0 的整數天數');
  if (!dateValid(input.startDate) || (input.endDate && (!dateValid(input.endDate) || input.endDate < input.startDate))) throw new Error('請填寫正確的開始及結束日期');
  if (input.reminderDays != null && !validReminderDays(input.reminderDays)) throw new Error('提醒天數請填 0–365');
}

export function readRecurringRule(row: TableRow): RecurringRule | null {
  const v = row.values;
  const input: RecurringRule = {
    id: text(v.id), rowNumber: row.rowNumber, seriesId: text(v.seriesId) || text(v.id), effectiveDate: text(v.effectiveDate),
    name: text(v.name), kind: text(v.kind) as RecurringInput['kind'], amount: typeof v.amount === 'number' ? v.amount : NaN,
    estimated: v.estimated === true, accountId: text(v.accountId), categoryId: text(v.categoryId), budgetId: text(v.budgetId), storeId: text(v.storeId),
    cycle: text(v.cycle) as RecurringCycle, everyDays: typeof v.everyDays === 'number' ? v.everyDays : null,
    startDate: text(v.startDate), endDate: text(v.endDate), note: text(v.note), archived: v.archived === true,
    reminderEnabled: v.reminderEnabled !== false, reminderDays: typeof v.reminderDays === 'number' ? v.reminderDays : null,
  };
  try { validateRecurring(input); } catch { return null; }
  return input.id && dateValid(input.effectiveDate) && !row.errors.length ? input : null;
}

export function readRecurringPeriod(row: TableRow): RecurringPeriod | null {
  const { values: v } = row;
  const p = { id: text(v.id), rowNumber: row.rowNumber, ruleId: text(v.ruleId), seriesId: text(v.seriesId), dueDate: text(v.dueDate), skipped: v.skipped === true };
  return p.id === `${p.seriesId}:${p.dueDate}` && p.ruleId && p.seriesId && dateValid(p.dueDate) && !row.errors.length ? p : null;
}

const MONTHS: Partial<Record<RecurringCycle, number>> = { monthly: 1, bimonthly: 2, quarterly: 3, halfyear: 6, yearly: 12 };

/** （2026-12-28 使用者決定：從原訂日期推算，短月份使用月底，下一個月恢復原訂日。） */
export function recurringDate(rule: RecurringInput, index: number): string {
  const months = MONTHS[rule.cycle];
  if (!months) return addDays(rule.startDate, index * (rule.cycle === 'weekly' ? 7 : rule.everyDays!));
  const [year, month, day] = rule.startDate.split('-').map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1 + index * months + 1, 0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
  return date.toISOString().slice(0, 10);
}

function ruleGroups(rules: RecurringRule[]) {
  const groups = new Map<string, RecurringRule[]>();
  for (const rule of [...rules].sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.rowNumber - b.rowNumber)) {
    const group = groups.get(rule.seriesId) ?? [];
    group.push(rule);
    groups.set(rule.seriesId, group);
  }
  return groups;
}

export function latestRecurringRules(rules: RecurringRule[]) {
  return [...ruleGroups(rules).values()].map((group) => group[group.length - 1]);
}

type RecurringSnapshot = Pick<MoneySnapshot, 'recurringRules' | 'recurringPeriods' | 'txns'> & Partial<Pick<MoneySnapshot, 'settings'>>;

/** 固定收支只展開已載入資料；過往各期保留，未來列到提醒範圍及下一個預定日。 */
export function recurringItems(snap: RecurringSnapshot, today = todayKey()): RecurringItem[] {
  const rules = snap.recurringRules ?? [], periods = snap.recurringPeriods ?? [];
  const defaults = moneyReminderSettings(snap.settings);
  // 提醒開關依目前這筆固定支出的設定；歷史期別仍保留原金額與日期。
  const latest = new Map(latestRecurringRules(rules).map((rule) => [rule.seriesId, rule]));
  const horizonFor = (rule: RecurringRule) => addDays(today, rule.kind === '收入' ? 7 : latest.get(rule.seriesId)?.reminderDays ?? defaults.recurringDays);
  const byRule = new Map(rules.map((rule) => [rule.id, rule]));
  const byPeriod = new Map(periods.map((period) => [period.id, period]));
  const paid = new Map(snap.txns.filter((txn) => txn.recurringPeriodId).map((txn) => [txn.recurringPeriodId!, txn]));
  const items = new Map<string, RecurringItem>();
  const add = (rule: RecurringRule, dueDate: string, period?: RecurringPeriod) => {
    const id = `${rule.seriesId}:${dueDate}`;
    const txn = paid.get(id);
    const status = txn ? 'completed' : period?.skipped ? 'skipped' : dueDate < today ? 'overdue' : dueDate === today ? 'due' : dueDate <= horizonFor(rule) ? 'upcoming' : 'future';
    const item: RecurringItem = { id, rule, dueDate, status, txn, period };
    items.set(id, item);
    return item;
  };
  for (const period of periods) {
    const rule = byRule.get(period.ruleId);
    if (rule) add(rule, period.dueDate, period);
  }
  for (const group of ruleGroups(rules).values()) {
    for (const [index, rule] of group.entries()) {
      if (rule.archived) continue;
      const next = group[index + 1]?.effectiveDate;
      for (let n = 0; ; n++) {
        const day = recurringDate(rule, n);
        if (day.length !== 10 || (next && day >= next) || (rule.endDate && day > rule.endDate)) break;
        if (day < rule.effectiveDate) continue;
        const id = `${rule.seriesId}:${day}`;
        const period = byPeriod.get(id);
        const item = items.get(id) ?? add(rule, day, period);
        if (day > horizonFor(rule) && item.status === 'future') break;
      }
    }
  }
  return [...items.values()].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.rule.name.localeCompare(b.rule.name, 'zh-Hant'));
}

const recurringHandled = (item: RecurringItem) => item.status === 'completed' || item.status === 'skipped';

/**
 * 固定收支清單；待處理可依原訂到期日的年月篩選。
 * （2026-12-29 使用者決定：只列仍有待處理期別的年月，該月全數完成或跳過後移除；未選年月顯示全部。）
 */
export function recurringList(items: RecurringItem[], history: boolean, month = '') {
  const counts = new Map<string, number>();
  const pending = items.filter((item) => !recurringHandled(item));
  for (const { dueDate } of pending) counts.set(dueDate.slice(0, 7), (counts.get(dueDate.slice(0, 7)) ?? 0) + 1);
  const months = [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([value, count]) => ({ value, count }));
  const selected = counts.has(month) ? month : '';
  return { months, selected, rows: history ? items.filter(recurringHandled) : pending.filter((item) => item.dueDate.startsWith(selected)) };
}

/** （2026-12-29 使用者決定：連到既有記帳只列設定的記帳分類，未設定則列出全部，不提供顯示全部分類。） */
export function recurringLinkCandidates({ rule }: RecurringItem, snap: Pick<MoneySnapshot, 'txns' | 'categories'>) {
  const category = snap.categories.find((item) => item.id === rule.categoryId)?.path ?? null;
  const txns = snap.txns.filter((txn) => !txn.recurringPeriodId && txn.direction === (rule.kind === '支出' ? '出' : '入') &&
    txn.lines.some((line) => line.kind === rule.kind && (!category || line.category === category)));
  return { category, txns };
}

export function recurringReminders(snap: RecurringSnapshot, today = todayKey()) {
  return recurringReminderItems(recurringItems(snap, today), snap);
}

export function recurringReminderItems(items: RecurringItem[], snap: RecurringSnapshot) {
  const latest = new Map(latestRecurringRules(snap.recurringRules ?? []).map((rule) => [rule.seriesId, rule]));
  return items.filter((item) => (item.rule.kind === '收入' || latest.get(item.rule.seriesId)?.reminderEnabled !== false) && ['overdue', 'due', 'upcoming'].includes(item.status));
}
