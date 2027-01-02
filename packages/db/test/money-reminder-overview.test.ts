import { describe, expect, it } from 'vitest';
import { addDays, blankRecurring, cardDueReminders, DEFAULT_MONEY_REMINDERS, depositReminders, emptyForm, formToTxn, LocalBackend, memoryStorage, MoneyStore, moneyReminderOverview, moneyReminderSettings, recurringReminders, startOfDay, stocktakeStatus, todayKey, voucherExpiryReminders } from '../src';

const baseAccount = { currency: 'TWD', org: null, openingDate: null, openingBalance: null, closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: false, archived: false, note: null };

describe('記帳與綜合共用提醒（2027-01-02 使用者決定）', () => {
  it('舊資料使用預設設定，記帳儲存後綜合讀到同一份設定', async () => {
    const backend = new LocalBackend(memoryStorage());
    const store = new MoneyStore(backend);
    expect(moneyReminderSettings((await store.load()).settings)).toEqual(DEFAULT_MONEY_REMINDERS);
    const custom = { ...DEFAULT_MONEY_REMINDERS, loanEnabled: false, cardDays: 8, cardOverdueDays: 5, stocktakeStartDay: 28, stocktakeEndDay: 6 };
    await store.saveReminderSettings(45, custom);
    const hub = await new MoneyStore(backend, 'hub').load();
    expect(hub.settings.loanRemindDays).toBe(45);
    expect(hub.settings.reminders).toEqual(custom);
    await expect(store.saveReminderSettings(0, custom)).rejects.toThrow();
    await expect(store.saveReminderSettings(45, { ...custom, cardDays: -1 })).rejects.toThrow();
  });

  it('卡費超出提醒期間仍列未完成，關閉卡費提醒也關閉餘額不足提醒', async () => {
    const store = new MoneyStore(new LocalBackend(memoryStorage()));
    const today = todayKey();
    await store.saveAccount({ ...baseAccount, name: '銀行', type: '銀行', openingDate: addDays(today, -90), openingBalance: 500 });
    await store.saveAccount({ ...baseAccount, name: '信用卡', type: '信用卡', autoPayAccount: '銀行', closingDay: 25, dueDay: 10 });
    const old = await store.saveStatement('信用卡', addDays(today, -40), { amountDue: 600, dueDate: addDays(today, -35) });
    const recent = await store.saveStatement('信用卡', addDays(today, -10), { amountDue: 1000, dueDate: addDays(today, 2) });
    let snap = await store.load();
    let view = moneyReminderOverview(snap, today);
    expect(view.cards.map((row) => row.reminding)).toEqual([false, true]);
    expect(view.shortages[0].item.shortage).toBe(1100);
    expect(view.counts.信用卡繳款).toBe(2);
    expect(cardDueReminders(snap, today)).toHaveLength(1);
    await store.saveReminderSettings(30, { ...DEFAULT_MONEY_REMINDERS, cardEnabled: false });
    view = moneyReminderOverview(await store.load(), today);
    expect(view.counts.信用卡繳款).toBe(0);
    expect(view.cards).toHaveLength(2);
    expect(view.shortages).toHaveLength(1);
    await store.saveReminderSettings(30, { ...DEFAULT_MONEY_REMINDERS, cardOverdueDays: 60 });
    snap = await store.load();
    expect(moneyReminderOverview(snap, today).counts.信用卡繳款).toBe(3);
    await store.saveTxn(formToTxn({ ...emptyForm('轉帳'), account: '銀行', amount: 1000, toAccount: '信用卡', statement: recent.id }));
    snap = await store.load();
    expect(moneyReminderOverview(snap, today).cards.map((row) => row.item.closeDate)).toEqual([old.closeDate]);
  });

  it('欠款部分歸還更新金額，關閉提醒仍可追蹤，還清後移出清單', async () => {
    const store = new MoneyStore(new LocalBackend(memoryStorage()));
    const today = todayKey();
    await store.saveAccount({ ...baseAccount, name: '現金', type: '現金', openingDate: addDays(today, -60), openingBalance: 2000 });
    await store.addPerson('朋友', '');
    await store.saveTxn(formToTxn({ ...emptyForm('支出', startOfDay(addDays(today, -40))), account: '現金', cats: [], shares: [{ person: '朋友', amount: 500 }] }));
    let view = moneyReminderOverview(await store.load(), today);
    expect(view.loans).toEqual([{ item: { person: '朋友', currency: 'TWD', amount: 500, days: 40 }, reminding: true }]);
    const repay = (amount: number) => formToTxn({ ...emptyForm('還款', startOfDay(today)), account: '現金', person: '朋友', amount, sub: '他還我' });
    await store.saveTxn(repay(200));
    view = moneyReminderOverview(await store.load(), today);
    expect(view.loans[0].item.amount).toBe(300);
    await store.saveReminderSettings(30, { ...DEFAULT_MONEY_REMINDERS, loanEnabled: false });
    view = moneyReminderOverview(await store.load(), today);
    expect(view.counts.欠款追蹤).toBe(0);
    expect(view.loans).toHaveLength(1);
    await store.saveTxn(repay(300));
    expect(moneyReminderOverview(await store.load(), today).loans).toHaveLength(0);
  });

  it('定存與個別票券依設定天數進入提醒，未到提醒日期仍可查詢', async () => {
    const store = new MoneyStore(new LocalBackend(memoryStorage()));
    const today = todayKey();
    await store.saveAccount({ ...baseAccount, name: '活存', type: '銀行', openingDate: addDays(today, -2), openingBalance: 10000 });
    await store.saveAccount({ ...baseAccount, name: '定存', type: '定存' });
    await store.saveAccount({ ...baseAccount, name: '禮券', type: '禮券' });
    const start = addDays(today, -1);
    await store.openDeposit({ fromAccount: '活存', account: '定存', principal: 500, rate: null, startDate: start, maturityDate: addDays(today, 10), termMonths: null, note: null });
    let snap = await store.load();
    const gift = snap.accounts.find((a) => a.name === '禮券')!;
    const input = formToTxn({ ...emptyForm('收入', startOfDay(start)), account: gift.name, cats: [{ category: null, amount: 300 }] });
    input.vouchers = { receipts: [{ id: 'near', accountId: gift.id, label: '近期', amount: 100, expiryDate: addDays(today, 10) }, { id: 'far', accountId: gift.id, label: '遠期', amount: 100, expiryDate: addDays(today, 60) }, { id: 'none', accountId: gift.id, label: '無期', amount: 100, expiryDate: null }], allocations: [] };
    await store.saveTxn(input);
    snap = await store.load();
    expect(moneyReminderOverview(snap, today).counts).toMatchObject({ 定存追蹤: 0, 票券追蹤: 1 });
    expect(moneyReminderOverview(snap, today).vouchers).toHaveLength(3);
    await store.saveReminderSettings(30, { ...DEFAULT_MONEY_REMINDERS, depositDays: 10, voucherDays: 5 });
    snap = await store.load();
    expect(moneyReminderOverview(snap, today).counts).toMatchObject({ 定存追蹤: 1, 票券追蹤: 0 });
    expect(depositReminders(snap, today)).toHaveLength(1);
    expect(voucherExpiryReminders(snap, today)).toHaveLength(0);
  });

  it('固定支出自訂提醒天數及關閉提醒，完成或跳過後移出追蹤', async () => {
    const store = new MoneyStore(new LocalBackend(memoryStorage()));
    const today = todayKey(), future = addDays(today, 10);
    await store.saveRecurring({ ...blankRecurring(future), name: '共用預設', amount: 100 });
    await store.saveRecurring({ ...blankRecurring(future), name: '個別提前', amount: 100, reminderDays: 15 });
    await store.saveRecurring({ ...blankRecurring(today), name: '不提醒', amount: 100, reminderEnabled: false });
    await store.saveRecurring({ ...blankRecurring(today), name: '收入', kind: '收入', amount: 100 });
    let snap = await store.load();
    expect(recurringReminders(snap, today).map((item) => item.rule.name)).toEqual(['收入', '個別提前']);
    expect(moneyReminderOverview(snap, today).recurring.some((row) => row.item.rule.name === '不提醒' && !row.reminding)).toBe(true);
    await store.saveReminderSettings(30, { ...DEFAULT_MONEY_REMINDERS, recurringDays: 10 });
    snap = await store.load();
    expect(moneyReminderOverview(snap, today).counts.固定支出).toBe(2);
    const item = recurringReminders(snap, today).find((row) => row.rule.name === '個別提前')!;
    await store.skipRecurring(item.id, item.rule.id);
    snap = await store.load();
    expect(moneyReminderOverview(snap, today).counts.固定支出).toBe(1);
    expect(moneyReminderOverview(snap, today).recurring.some((row) => row.item.id === item.id)).toBe(false);
  });

  it('盤點可提前開始及更改次月截止日，完成一個帳戶少一筆', async () => {
    const store = new MoneyStore(new LocalBackend(memoryStorage()));
    await store.saveAccount({ ...baseAccount, name: '現金', type: '現金', monthlyCheck: true, openingDate: '2026-12-01', openingBalance: 100 });
    await store.saveAccount({ ...baseAccount, name: '銀行', type: '銀行', monthlyCheck: true, openingDate: '2026-12-01', openingBalance: 100 });
    await store.saveReminderSettings(30, { ...DEFAULT_MONEY_REMINDERS, stocktakeStartDay: 28, stocktakeEndDay: 5 });
    let snap = await store.load();
    expect(stocktakeStatus(snap, '2026-12-27')).toBeNull();
    expect(moneyReminderOverview(snap, '2026-12-28').counts.月底盤點).toBe(2);
    await store.saveBalanceCheck('現金', '2026-12-31', 100);
    snap = await store.load();
    expect(moneyReminderOverview(snap, '2027-01-05').counts.月底盤點).toBe(1);
    const after = moneyReminderOverview(snap, '2027-01-06');
    expect(after.counts.月底盤點).toBe(0);
    expect(after.stocktakes[0].pending.map((account) => account.name)).toEqual(['銀行']);
  });

  it('盤點提醒期間重疊時各月份分開計數', async () => {
    const store = new MoneyStore(new LocalBackend(memoryStorage()));
    await store.saveAccount({ ...baseAccount, name: '現金', type: '現金', monthlyCheck: true, openingDate: '2026-12-01', openingBalance: 100 });
    await store.saveReminderSettings(30, { ...DEFAULT_MONEY_REMINDERS, stocktakeStartDay: 5, stocktakeEndDay: 10 });
    let view = moneyReminderOverview(await store.load(), '2027-01-06');
    expect(view.stocktakes.map((period) => period.month)).toEqual(['2026-12', '2027-01']);
    expect(view.counts.月底盤點).toBe(2);
    await store.saveBalanceCheck('現金', '2027-01-06', 100);
    view = moneyReminderOverview(await store.load(), '2027-01-06');
    expect(view.counts.月底盤點).toBe(1);
    expect(view.stocktakes[0].pending).toHaveLength(1);
  });
});
