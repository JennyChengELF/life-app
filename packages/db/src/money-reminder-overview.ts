import type { MoneySnapshot } from './money';
import { loanTracking } from './budget';
import { autoPayTracking, cardReminderActive, cardTracking, depositReminders, voucherReminderActive, voucherTracking } from './money-reminders';
import { moneyReminderSettings } from './money-reminder-settings';
import { recurringItems, recurringReminderItems } from './money-recurring';
import { stocktakeTracking } from './statement';
import { startOfDay } from './time';

export const MONEY_REMINDER_TABS = ['欠款追蹤', '定存追蹤', '票券追蹤', '信用卡繳款', '固定支出', '月底盤點'] as const;
export type MoneyReminderTab = typeof MONEY_REMINDER_TABS[number];

/** 同一份記帳快照中的提醒及尚未結束清單。（2027-01-02 使用者決定） */
export function moneyReminderOverview(snap: MoneySnapshot, today: string) {
  const settings = moneyReminderSettings(snap.settings);
  const loans = loanTracking(snap, startOfDay(today)).map((item) => ({ item, reminding: settings.loanEnabled && item.days >= snap.settings.loanRemindDays }));
  const dueDeposits = new Set(depositReminders(snap, today).map((item) => item.id));
  const deposits = snap.deposits.filter((item) => !item.endedDate).sort((a, b) => a.maturityDate.localeCompare(b.maturityDate))
    .map((item) => ({ item, reminding: dueDeposits.has(item.id) }));
  const vouchers = voucherTracking(snap, today).map((item) => ({ item, reminding: voucherReminderActive(item.expiryDate, today, settings) }));
  const cards = cardTracking(snap, today).map((item) => ({ item, reminding: cardReminderActive(item.dueDate, today, settings) }));
  const shortages = autoPayTracking(snap, today).map((item) => ({ item, reminding: settings.cardEnabled }));
  const recurringRows = recurringItems(snap, today).filter((item) => item.rule.kind === '支出' && item.status !== 'completed' && item.status !== 'skipped');
  const dueRecurring = new Set(recurringReminderItems(recurringRows, snap).map((item) => item.id));
  const recurring = recurringRows.map((item) => ({ item, reminding: dueRecurring.has(item.id) }));
  const stocktakes = stocktakeTracking(snap, today);
  const count = (rows: { reminding: boolean }[]) => rows.filter((row) => row.reminding).length;
  const counts: Record<MoneyReminderTab, number> = { 欠款追蹤: count(loans), 定存追蹤: count(deposits), 票券追蹤: count(vouchers), 信用卡繳款: count(cards) + count(shortages), 固定支出: count(recurring), 月底盤點: stocktakes.reduce((n, period) => n + (period.active ? period.pending.length : 0), 0) };
  return { loans, deposits, vouchers, cards, shortages, recurring, stocktakes, counts, total: Object.values(counts).reduce((sum, value) => sum + value, 0) };
}

export type MoneyReminderOverview = ReturnType<typeof moneyReminderOverview>;
