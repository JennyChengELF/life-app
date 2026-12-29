import { describe, expect, it } from 'vitest';
import { accountBalance, addDays, blankRecurring, emptyForm, formToTxn, LocalBackend, memoryStorage, MoneyStore, recurringDate, recurringItems, recurringLinkCandidates, recurringList, recurringReminders, startOfDay, todayKey, txnToForm } from '../src';
import type { RecurringInput } from '../src';

describe('固定收支', () => {
  it('每種週期均依原訂日期推算，短月份不改變之後的原訂日', () => {
    const input = { ...blankRecurring('2027-01-31'), name: '訂閱' };
    expect([0, 1, 2, 3].map((i) => recurringDate(input, i))).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
    const rule = (cycle: RecurringInput['cycle'], index: number, everyDays: number | null = null) => recurringDate({ ...input, cycle, everyDays }, index);
    expect(rule('weekly', 1)).toBe('2027-02-07');
    expect(rule('bimonthly', 1)).toBe('2027-03-31');
    expect(rule('quarterly', 1)).toBe('2027-04-30');
    expect(rule('halfyear', 1)).toBe('2027-07-31');
    expect(rule('yearly', 1)).toBe('2028-01-31');
    expect(rule('custom', 2, 10)).toBe('2027-02-20');
    expect(recurringDate({ ...input, startDate: '2024-02-29', cycle: 'yearly' }, 4)).toBe('2028-02-29');
  });

  it('預定期別不入帳，確認後依實際金額入帳；重試不重複，刪除後恢復待處理', async () => {
    const store = new MoneyStore(new LocalBackend(memoryStorage()));
    const today = todayKey(), first = addDays(today, -8), second = addDays(today, -1), third = addDays(today, 6);
    await store.saveAccount({ name: '錢包', type: '現金', currency: 'TWD', org: null, openingDate: first, openingBalance: 10000,
      closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: false, archived: false, note: null });
    let snap = await store.load();
    const account = snap.accounts[0];
    await store.saveRecurring({ ...blankRecurring(first), name: '電費', cycle: 'weekly', accountId: account.id, amount: 800, estimated: true });
    snap = await store.load();
    const rule = snap.recurringRules![0];
    const before = recurringItems(snap, today);
    expect(before.map((row) => [row.dueDate, row.status])).toEqual([[first, 'overdue'], [second, 'overdue'], [third, 'upcoming'], [addDays(today, 13), 'future']]);
    expect(recurringReminders(snap, today)).toHaveLength(3);
    expect(snap.txns).toHaveLength(0);
    expect(accountBalance(account, snap.txns, today)).toBe(10000);
    const input = formToTxn({ ...emptyForm('支出', startOfDay(today)), account: account.name, cats: [{ category: null, amount: 935 }] });
    const id = await store.saveRecurringTxn(input, before[0].id, rule.id);
    expect(await store.saveRecurringTxn(input, before[0].id, rule.id)).toBe(id);
    snap = await store.load();
    expect(snap.txns).toHaveLength(1);
    expect(accountBalance(account, snap.txns, today)).toBe(9065);
    expect(recurringItems(snap, today)[0]).toMatchObject({ dueDate: first, status: 'completed', txn: { id, date: today, amount: 935 } });
    expect(recurringItems(snap, today)[1].rule.amount).toBe(800);
    const manual = await store.saveTxn(input);
    await store.linkRecurring(before[1].id, rule.id, manual);
    await store.skipRecurring(before[2].id, rule.id);
    snap = await store.load();
    expect(recurringItems(snap, today).slice(0, 3).map((row) => row.status)).toEqual(['completed', 'completed', 'skipped']);
    expect(recurringReminders(snap, today)).toHaveLength(0);
    await store.deleteTxn(snap.txns.find((t) => t.id === id)!);
    snap = await store.load();
    expect(recurringItems(snap, today)[0].status).toBe('overdue');
    await store.skipRecurring(before[2].id, rule.id, false);
    snap = await store.load();
    expect(recurringItems(snap, today).find((row) => row.id === before[2].id)?.status).toBe('upcoming');
  });

  it('修改設定保留過去及已處理期別，停用後不再產生後續期別', async () => {
    const store = new MoneyStore(new LocalBackend(memoryStorage()));
    const today = todayKey(), first = addDays(today, -8), future = addDays(today, 6);
    await store.saveRecurring({ ...blankRecurring(first), name: '舊設定', cycle: 'weekly', amount: 100 });
    let snap = await store.load(), rule = snap.recurringRules![0];
    const period = recurringItems(snap).find((p) => p.dueDate === future)!;
    await store.skipRecurring(period.id, rule.id);
    await store.saveRecurring({ ...rule, name: '新設定', amount: 200 }, rule);
    snap = await store.load();
    const items = recurringItems(snap);
    expect(items.find((p) => p.dueDate === first)?.rule.name).toBe('舊設定');
    expect(items.find((p) => p.dueDate === future)).toMatchObject({ status: 'skipped', rule: { name: '舊設定', amount: 100 } });
    expect(items.find((p) => p.dueDate === addDays(today, 13))?.rule.amount).toBe(200);
    rule = snap.recurringRules!.at(-1)!;
    await store.saveRecurring({ ...rule, archived: true }, rule);
    snap = await store.load();
    expect(recurringItems(snap).map((p) => p.dueDate)).toEqual([first, addDays(today, -1), future]);
  });

  it('固定收入只在實收後入帳，結束日之後不再產生期別；修改實際記帳保留連結', async () => {
    const store = new MoneyStore(new LocalBackend(memoryStorage()));
    const today = todayKey();
    await store.saveAccount({ name: '薪資帳戶', type: '銀行', currency: 'TWD', org: null, openingDate: addDays(today, -1), openingBalance: 0,
      closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: false, archived: false, note: null });
    await store.saveRecurring({ ...blankRecurring(today), name: '薪資', kind: '收入', amount: 40000, endDate: today });
    let snap = await store.load();
    const [item] = recurringItems(snap);
    expect(item.status).toBe('due');
    expect(recurringItems(snap)).toHaveLength(1);
    const id = await store.saveRecurringTxn(formToTxn({ ...emptyForm('收入', startOfDay(today)), account: '薪資帳戶', cats: [{ category: null, amount: 40000 }] }), item.id, item.rule.id);
    snap = await store.load();
    const txn = snap.txns.find((t) => t.id === id)!;
    expect(accountBalance(snap.accounts[0], snap.txns, today)).toBe(40000);
    const form = txnToForm(txn);
    await store.saveTxn(formToTxn({ ...form, cats: form.cats.map((cat) => ({ ...cat, amount: 41000 })) }), txn);
    snap = await store.load();
    expect(recurringItems(snap)).toMatchObject([{ status: 'completed', txn: { id, amount: 41000 } }]);
    expect(recurringReminders(snap)).toHaveLength(0);
    expect(accountBalance(snap.accounts[0], snap.txns, today)).toBe(41000);
  });

  it('待處理依原訂年月篩選，完成或跳過的年月不列，未選或年月已處理完則顯示全部', () => {
    const rule = { ...blankRecurring('2026-10-05'), id: 'r', rowNumber: 2, seriesId: 'r', effectiveDate: '2026-10-05', name: '房租' };
    const item = (dueDate: string, status: 'overdue' | 'future' | 'completed' | 'skipped') => ({ id: `r:${dueDate}`, rule, dueDate, status });
    const items = [item('2026-10-05', 'completed'), item('2026-10-20', 'skipped'), item('2026-11-05', 'overdue'), item('2026-12-05', 'overdue'), item('2026-12-20', 'completed'), item('2026-12-25', 'overdue'), item('2027-01-05', 'future')];
    const dates = (history: boolean, month?: string) => recurringList(items, history, month).rows.map((row) => row.dueDate);
    expect(recurringList(items, false).months).toEqual([{ value: '2026-11', count: 1 }, { value: '2026-12', count: 2 }, { value: '2027-01', count: 1 }]);
    expect(dates(false)).toEqual(['2026-11-05', '2026-12-05', '2026-12-25', '2027-01-05']);
    expect(dates(false, '2026-12')).toEqual(['2026-12-05', '2026-12-25']);
    expect(recurringList(items, false, '2026-10').selected).toBe('');
    expect(dates(false, '2026-10')).toHaveLength(4);
    expect(dates(true, '2026-12')).toEqual(['2026-10-05', '2026-10-20', '2026-12-20']);
  });

  it('連到既有記帳只列設定分類的交易，未設定分類則列出全部，已連結及收支不符的不列', () => {
    const today = todayKey();
    const rule = { ...blankRecurring(today), id: 'r', rowNumber: 2, seriesId: 'r', effectiveDate: today, name: '電話費', categoryId: 'phone' };
    const txn = (id: string, categories: (string | null)[], extra = {}) => ({ id, date: today, direction: '出', recurringPeriodId: null,
      lines: categories.map((category) => ({ kind: '支出', category })), ...extra });
    const snap = { categories: [{ id: 'phone', path: '生活/電話費' }, { id: 'food', path: '飲食' }], txns: [
      txn('match', ['生活/電話費']), txn('mixed', ['飲食', '生活/電話費']), txn('food', ['飲食']), txn('none', [null]),
      txn('linked', ['生活/電話費'], { recurringPeriodId: 'x' }), txn('income', ['生活/電話費'], { direction: '入' }),
    ] } as unknown as Parameters<typeof recurringLinkCandidates>[1];
    const pick = (categoryId: string) => {
      const { category, txns } = recurringLinkCandidates({ id: 'r:1', rule: { ...rule, categoryId }, dueDate: today, status: 'due' }, snap);
      return [category, txns.map((row) => row.id)];
    };
    expect(pick('phone')).toEqual(['生活/電話費', ['match', 'mixed']]);
    expect(pick('')).toEqual([null, ['match', 'mixed', 'food', 'none']]);
  });
});
