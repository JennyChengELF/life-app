import { describe, expect, it } from 'vitest';
import { budgetMonth, budgetYear, categoryBreakdown, categoryStatisticsAmount, emptyForm, filterInstallments, formToTxn, installmentGroups, installmentOverview, installmentTxns, LocalBackend, memoryStorage, MoneyStore, startOfDay, statisticsCurrencies, statisticsDays, statisticsForPeriod, statisticsMonths, statisticsUnconverted, TWD_TOTAL, txnToForm } from '../src';

const baseAccount = { currency: 'TWD', org: null, openingDate: null, openingBalance: null, closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: false, archived: false, note: null };

describe('記帳統計重整與分期查詢（2027-01-02 使用者決定）', () => {
  it('台幣加總、台幣原幣及外幣原幣各自計算，日月年與分類一致', async () => {
    const store = new MoneyStore(new LocalBackend(memoryStorage()));
    await store.load();
    await store.saveAccount({ ...baseAccount, name: '現金', type: '現金' });
    await store.saveAccount({ ...baseAccount, name: '信用卡', type: '信用卡' });
    await store.saveAccount({ ...baseAccount, name: '美元', type: '銀行', currency: 'USD' });
    await store.ensureCategories(['測試 / 子類'], '支出');
    await store.ensureCategories(['測試收入'], '收入');
    const spend = (date: string, account: string, value: number, category: string | null = '測試 / 子類') => ({ ...emptyForm('支出', startOfDay(date)), account, cats: [{ category, amount: value }] });
    await store.saveTxn(formToTxn(spend('2027-01-01', '現金', 100)));
    await store.saveTxn(formToTxn({ ...spend('2027-01-02', '信用卡', 1000), origCurrency: 'JPY', twdAmount: 33, twdStatus: 'final' }));
    await store.saveTxn(formToTxn({ ...spend('2027-02-02', '信用卡', 500), origCurrency: 'JPY' }));
    await store.saveTxn(formToTxn(spend('2027-01-02', '美元', 20)));
    await store.saveTxn(formToTxn(spend('2027-01-02', '現金', 10, null)));
    await store.saveTxn(formToTxn({ ...emptyForm('收入', startOfDay('2027-01-01')), account: '現金', cats: [{ category: '測試收入', amount: 1000 }] }));
    const snap = await store.load();
    expect(statisticsCurrencies(snap)).toEqual([TWD_TOTAL, 'TWD', 'JPY', 'USD']);
    expect(statisticsForPeriod(snap, '2027', TWD_TOTAL)).toMatchObject({ expense: 143, income: 1000, realExpense: 143 });
    expect(statisticsForPeriod(snap, '2027', 'TWD')).toMatchObject({ expense: 110, income: 1000 });
    expect(statisticsForPeriod(snap, '2027', 'JPY')).toMatchObject({ expense: 1500, income: 0 });
    expect(statisticsForPeriod(snap, '2027', 'USD')).toMatchObject({ expense: 20, income: 0 });
    expect(statisticsUnconverted(snap, '2027')).toEqual([{ currency: 'JPY', count: 1 }, { currency: 'USD', count: 1 }]);
    expect(statisticsDays(snap, '2027-01', TWD_TOTAL).map((d) => [d.expense, d.income, d.income - d.expense])).toEqual([[100, 1000, 900], [43, 0, -43]]);
    expect(statisticsMonths(snap, '2027', 'JPY').map((m) => m.expense)).toEqual([1000, 500, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const paths = statisticsForPeriod(snap, '2027-01', TWD_TOTAL).expenseByPath;
    expect(categoryStatisticsAmount(paths, '測試', true, 'TWD')).toBe(133);
    expect(paths.get('（沒有分類）')).toBe(10);
    expect(categoryBreakdown(paths, '測試')[0].path).toBe('測試 / 子類');
  });

  it('年度預算放入、使用與月底可用沿用逐月期初，年底餘額不累加', async () => {
    const store = new MoneyStore(new LocalBackend(memoryStorage()));
    await store.load();
    await store.saveAccount({ ...baseAccount, name: '現金', type: '現金' });
    await store.saveBudget({ name: '測試預算', ideal: null, basic: null, monthly: true, goal: null, archived: false, note: null });
    await store.allocate('2027-01', '每月', [{ budget: '測試預算', amount: 1000 }]);
    await store.saveTxn(formToTxn({ ...emptyForm('支出', startOfDay('2027-01-02')), account: '現金', cats: [{ category: null, amount: 300, budget: '測試預算' }] }));
    await store.saveTxn(formToTxn({ ...emptyForm('收入', startOfDay('2027-01-03')), account: '現金', cats: [{ category: null, amount: 50, budget: '測試預算' }] }));
    await store.setBaseline('2027-02-01', [{ budget: '測試預算', amount: 500 }]);
    await store.allocate('2027-02', '每月', [{ budget: '測試預算', amount: 300 }]);
    await store.saveTxn(formToTxn({ ...emptyForm('支出', startOfDay('2027-02-04')), account: '現金', cats: [{ category: null, amount: 100, budget: '測試預算' }] }));
    const snap = await store.load();
    const [row] = budgetYear(snap, '2027');
    expect(row.put.slice(0, 2)).toEqual([1050, 300]);
    expect(row.used.slice(0, 2)).toEqual([300, 100]);
    expect(row.available.slice(0, 3)).toEqual([750, 700, 700]);
    expect(row.totalPut).toBe(1350);
    expect(row.totalUsed).toBe(400);
    expect(row.yearEnd).toBe(budgetMonth(snap, '2027-12').rows[0].available);
    expect(row.yearEnd).toBe(700);
  });

  it('新分期群組互不混合，月份末日與進度正確，重試、修改和刪除更新查詢', async () => {
    const store = new MoneyStore(new LocalBackend(memoryStorage()));
    await store.load();
    await store.saveAccount({ ...baseAccount, name: '信用卡', type: '信用卡' });
    let snap = await store.load();
    const input = formToTxn({ ...emptyForm('支出', startOfDay('2027-01-31')), account: '信用卡', note: '家電', cats: [{ category: null, amount: 1000 }] });
    const first = installmentTxns(input, 3, snap.accounts, 'group-a');
    const second = installmentTxns(input, 3, snap.accounts, 'group-b');
    const id = await store.saveExpiryInstallments(first);
    expect(await store.saveExpiryInstallments(first)).toBe(id);
    await store.saveExpiryInstallments(second);
    snap = await store.load();
    let groups = installmentGroups(snap, '2027-02-28');
    expect(groups).toHaveLength(2);
    expect(groups[0].periods.map((p) => p.txn.date)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
    expect(groups[0]).toMatchObject({ occurred: 2, remainingCount: 1, count: 3, original: [{ currency: 'TWD', amount: 1000 }], remaining: [{ currency: 'TWD', amount: 333 }] });
    const overview = installmentOverview(groups, '2027-02-28');
    expect(overview).toMatchObject({ count: 2, remaining: [{ currency: 'TWD', amount: 666 }], currentMonth: [{ currency: 'TWD', amount: 666 }], futureMonths: [{ month: '2027-03', amounts: [{ currency: 'TWD', amount: 666 }] }] });
    expect(installmentGroups(snap, '2027-03-31').every((g) => g.completed)).toBe(true);
    expect(filterInstallments(groups, { status: 'active', account: '信用卡', year: '2027', query: '家電' })).toHaveLength(2);
    const future = snap.txns.find((t) => t.installment?.groupId === 'group-a' && t.installment.index === 3)!;
    const form = txnToForm(future);
    await store.saveTxn(formToTxn({ ...form, note: '修改備註', cats: form.cats.map((line) => ({ ...line, amount: 383 })) }), future);
    snap = await store.load();
    groups = installmentGroups(snap, '2027-02-28');
    expect(groups.find((g) => g.id === 'group-a')).toMatchObject({ original: [{ currency: 'TWD', amount: 1000 }], remaining: [{ currency: 'TWD', amount: 383 }] });
    await store.deleteTxn(snap.txns.find((t) => t.id === future.id)!);
    expect(installmentGroups(await store.load(), '2027-02-28').find((g) => g.id === 'group-a')).toMatchObject({ remainingCount: 0, missingCount: 1, completed: true });
  });

  it('舊分期由原備註及日期辨識，未存完整期數也會顯示', async () => {
    const store = new MoneyStore(new LocalBackend(memoryStorage()));
    await store.load();
    await store.saveAccount({ ...baseAccount, name: '信用卡', type: '信用卡' });
    const snap = await store.load();
    const base = formToTxn({ ...emptyForm('支出', startOfDay('2026-12-31')), account: '信用卡', note: '舊商品', cats: [{ category: null, amount: 600 }] });
    for (let purchase = 0; purchase < 2; purchase++) {
      for (const part of installmentTxns(base, 3, snap.accounts)) await store.saveTxn({ ...part, installment: undefined });
    }
    await store.saveTxn({ ...base, time: startOfDay('2027-01-15'), amount: 100, note: '2/6 期：舊紀錄', lines: [{ kind: '支出', category: null, amount: 100 }] });
    const groups = installmentGroups(await store.load(), '2027-01-31');
    expect(groups).toHaveLength(3);
    expect(groups.filter((g) => g.name === '舊商品')).toHaveLength(2);
    expect(groups.filter((g) => g.name === '舊商品').every((g) => g.count === 3 && g.occurred === 2 && g.remainingCount === 1 && g.legacy && g.missingCount === 0)).toBe(true);
    expect(groups.find((g) => g.name === '舊紀錄')).toMatchObject({ count: 6, missingCount: 5, legacy: true });
  });
});
