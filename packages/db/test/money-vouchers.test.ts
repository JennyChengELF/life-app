import { beforeEach, describe, expect, it } from 'vitest';
import { accountBalance, addDays, emptyForm, formToTxn, LocalBackend, memoryStorage, MoneyStore, startOfDay, todayKey, voucherExpiryReminders, vouchersOf } from '../src';
import type { MoneySnapshot, TxnInput } from '../src';

describe('票券帳戶（2027-01-02 使用者決定）', () => {
  let store: MoneyStore;
  let snap: MoneySnapshot;
  let voucherAccount: string;
  let cashAccount: string;
  const today = todayKey();
  const acquired = addDays(today, -5);
  const used = addDays(today, -3);
  const expiry = addDays(today, 2);
  const baseAccount = { currency: 'TWD', org: null, openingDate: null, openingBalance: null, closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: true, archived: false, note: null };
  const balances = (s: MoneySnapshot) => vouchersOf(s.txns, s.accounts, today).map((v) => v.balance);
  const purchase = (): TxnInput => ({ ...formToTxn({ ...emptyForm('轉帳', startOfDay(acquired)), account: '現金', amount: 900, toAccount: '禮券', toAmount: 1000 }),
    vouchers: { receipts: [{ id: 'v1', accountId: voucherAccount, label: '甲', amount: 600, expiryDate: expiry }, { id: 'v2', accountId: voucherAccount, label: '乙', amount: 400, expiryDate: addDays(expiry, 1) }], allocations: [] } });
  const spend = (amount: number, allocations: NonNullable<TxnInput['vouchers']>['allocations']): TxnInput => ({
    ...formToTxn({ ...emptyForm('支出', startOfDay(used)), account: '禮券', cats: [{ category: null, amount }] }), vouchers: { receipts: [], allocations },
  });

  beforeEach(async () => {
    store = new MoneyStore(new LocalBackend(memoryStorage()));
    await store.load();
    await store.saveAccount({ ...baseAccount, name: '現金', type: '現金', openingDate: addDays(acquired, -1), openingBalance: 2000 });
    await store.saveAccount({ ...baseAccount, name: '禮券', type: '禮券' });
    snap = await store.load();
    voucherAccount = snap.accounts.find((a) => a.name === '禮券')!.id;
    cashAccount = snap.accounts.find((a) => a.name === '現金')!.id;
  });

  it('非等額轉帳取得多張票券，依各券加總餘額並分別提醒', async () => {
    await store.saveTxn(purchase());
    snap = await store.load();
    expect(snap.txns[0]).toMatchObject({ amount: 900, toAmount: 1000, lines: [] });
    expect(accountBalance(snap.accounts[0], snap.txns)).toBe(1100);
    expect(accountBalance(snap.accounts[1], snap.txns)).toBe(1000);
    expect(balances(snap)).toEqual([600, 400]);
    expect(voucherExpiryReminders(snap, today).map((v) => v.voucherId)).toEqual(['v1', 'v2']);
  });

  it('多張券與現金一起付款、退回原券，修改及刪除恢復餘額', async () => {
    await store.saveTxn(purchase());
    const input = spend(1100, [{ id: 'v1', amount: 600 }, { id: 'v2', amount: 400 }]);
    input.payments = [{ account: '禮券', amount: 1000 }, { account: '現金', amount: 100 }];
    const id = await store.saveTxn(input);
    snap = await store.load();
    expect(balances(snap)).toEqual([0, 0]);
    const refund = spend(-100, [{ id: 'v2', amount: -100 }]);
    refund.time = startOfDay(today);
    const refundId = await store.saveTxn(refund);
    snap = await store.load();
    expect(balances(snap)).toEqual([0, 100]);
    await store.deleteTxn(snap.txns.find((t) => t.id === refundId)!);
    snap = await store.load();
    await store.saveTxn(spend(200, [{ id: 'v1', amount: 200 }]), snap.txns.find((t) => t.id === id)!);
    snap = await store.load();
    expect(balances(snap)).toEqual([400, 400]);
    await store.deleteTxn(snap.txns.find((t) => t.id === id)!);
    expect(balances(await store.load())).toEqual([600, 400]);
  });

  it('找零與作廢另外記帳，修改原消費重算，重複載入不會多記', async () => {
    await store.saveTxn(purchase());
    const category = snap.categories.find((c) => c.kind === '支出')!;
    const id = await store.saveTxn(spend(700, [{ id: 'v1', amount: 500, extra: 100, remainder: '轉帳', destinationId: cashAccount },
      { id: 'v2', amount: 200, extra: 200, remainder: '作廢', categoryId: category.id }]));
    snap = await store.load();
    expect(balances(snap)).toEqual([0, 0]);
    expect(snap.txns.filter((t) => t.voucherGenerated)).toHaveLength(2);
    expect(snap.txns.find((t) => t.voucherGenerated && t.direction === '轉帳')).toMatchObject({ amount: 100, toAccount: '現金' });
    expect(snap.txns.find((t) => t.voucherGenerated && t.direction === '出')?.lines[0]).toMatchObject({ amount: 200, category: category.path });
    await store.saveTxn(spend(600, [{ id: 'v1', amount: 400, extra: 200, remainder: '轉帳', destinationId: cashAccount },
      { id: 'v2', amount: 200, remainder: '保留' }]), snap.txns.find((t) => t.id === id)!);
    snap = await store.load();
    expect(snap.txns.filter((t) => t.voucherGenerated)).toHaveLength(1);
    expect(balances(snap)).toEqual([0, 200]);
    expect((await store.load()).txns.filter((t) => t.voucherGenerated)).toHaveLength(1);
    await store.deleteTxn(snap.txns.find((t) => t.id === id)!);
    expect((await store.load()).txns.filter((t) => t.voucherGenerated)).toHaveLength(0);
  });

  it('到期日仍可用，隔天自動產生一次到期損失', async () => {
    await store.saveTxn(purchase());
    const lastDay = spend(100, [{ id: 'v1', amount: 100 }]);
    lastDay.time = startOfDay(expiry);
    await store.saveTxn(lastDay);
    const onExpiry = await store.load(startOfDay(expiry));
    expect(onExpiry.txns.filter((t) => t.voucherGenerated)).toHaveLength(0);
    const after = await store.load(startOfDay(addDays(expiry, 1)));
    expect(after.txns.filter((t) => t.voucherGenerated)).toHaveLength(1);
    expect(after.txns.find((t) => t.voucherGenerated)).toMatchObject({ amount: 500, date: addDays(expiry, 1), direction: '出' });
    expect((await store.load(startOfDay(addDays(expiry, 1)))).txns.filter((t) => t.voucherGenerated)).toHaveLength(1);
    expect(accountBalance(after.accounts[1], after.txns, addDays(expiry, 1))).toBe(400);
    const late = spend(10, [{ id: 'v1', amount: 10 }]);
    late.time = startOfDay(addDays(expiry, 1));
    await expect(store.saveTxn(late)).rejects.toThrow('過期');
  });

  it('免費取得記收入，使用設定的損失分類，作廢與轉帳可互相修改', async () => {
    const category = snap.categories.find((c) => c.kind === '支出')!;
    await store.saveVoucherLossCategory(category.id);
    const income = formToTxn({ ...emptyForm('收入', startOfDay(acquired)), account: '禮券', cats: [{ category: null, amount: 1000 }] });
    income.vouchers = { receipts: [{ id: 'v1', accountId: voucherAccount, amount: 1000, label: '免費券', expiryDate: null }], allocations: [] };
    await store.saveTxn(income);
    const id = await store.saveTxn(spend(700, [{ id: 'v1', amount: 700, extra: 300, remainder: '作廢' }]));
    snap = await store.load();
    expect(snap.txns.find((t) => t.voucherGenerated)?.lines[0]).toMatchObject({ amount: 300, category: category.path });
    await store.saveTxn(spend(700, [{ id: 'v1', amount: 700, extra: 300, remainder: '轉帳', destinationId: cashAccount }]), snap.txns.find((t) => t.id === id)!);
    snap = await store.load();
    expect(snap.txns.find((t) => t.voucherGenerated)).toMatchObject({ amount: 300, toAccount: '現金', lines: [] });
    await store.saveTxn(spend(700, [{ id: 'v1', amount: 700, extra: 300, remainder: '作廢' }]), snap.txns.find((t) => t.id === id)!);
    snap = await store.load();
    expect(snap.txns.filter((t) => t.voucherGenerated)).toHaveLength(1);
    expect(snap.txns.find((t) => t.voucherGenerated)?.lines[0]).toMatchObject({ amount: 300, category: category.path });
    expect(snap.issues).toEqual([]);
  });
});
