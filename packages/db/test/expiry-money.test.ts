import { describe, expect, it, vi } from 'vitest';
import { addTestCategories } from './helpers';
import { emptyExpiryDraft, emptyForm, ExpiryMoney, ExpiryStore, formToTxn, installmentTxns, LocalBackend, memoryStorage, MoneyStore,
  newId, parseDateTimeText, txnToForm, copyTxnForm, type EntryForm, type ExpiryTracking, type Txn } from '../src/index';

const date = '2026-12-17';
const at = (day = date) => parseDateTimeText(`${day} 12:00`)!;
const track = (count: number, expiry = '2027-02-28'): ExpiryTracking => ({ groupId: newId(), primary: true, count, defaultDate: expiry, precision: 'day' });
async function setup() {
  const backend = new LocalBackend(memoryStorage()), money = new MoneyStore(backend), expiry = new ExpiryStore(backend), bridge = new ExpiryMoney(backend);
  await money.load(); await addTestCategories(money);
  for (const [name, currency] of [['錢包', 'TWD'], ['日幣', 'JPY']]) await money.saveAccount({ name, type: '現金', currency, org: null, openingDate: null,
    openingBalance: null, closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: false, archived: false, note: null });
  const form = (patch: Partial<EntryForm> = {}) => ({ ...emptyForm('支出', at()), account: '錢包', cats: [{ category: '住 / 日用品', amount: 100, note: '牙膏' }], ...patch });
  const find = async (id: string): Promise<Txn> => (await money.load()).txns.find((txn) => txn.id === id)!;
  return { backend, money, expiry, bridge, form, find };
}

describe('效期與記帳雙向連動', () => {
  it('一般記帳不讀取效期；0 元支出可以追蹤，複製使用新明細且不連原組', async () => {
    const { backend, money, expiry, form, find } = await setup();
    const read = vi.spyOn(backend, 'read');
    await money.saveTxn(formToTxn(form())); await money.load();
    expect(read.mock.calls.some(([table]) => table.startsWith('expiry'))).toBe(false);
    const id = await money.saveTxn(formToTxn(form({ account: null, cats: [{ category: '住 / 日用品', amount: 0, note: '贈品', expiry: track(2) }] })));
    const item = await find(id);
    const group = item.lines[0].expiry!.groupId;
    const batches = (await expiry.load()).batches.filter((batch) => batch.expiryGroupId === group);
    expect(batches.map((batch) => batch.amount)).toEqual([0, 0]);
    expect(batches.every((batch) => batch.name === '贈品' && batch.moneyLineId === item.lines[0].id)).toBe(true);
    expect(copyTxnForm(item, at()).cats[0].expiry).toBeUndefined();
  });

  it('增減份數保留原批次與歷史，末筆分攤尾差，取消勾選只移除使用中', async () => {
    const { money, expiry, form, find } = await setup();
    const tracking = track(3);
    const id = await money.saveTxn(formToTxn(form({ cats: [{ category: '住 / 日用品', amount: 100, note: '牙膏', expiry: tracking }] })));
    let state = await expiry.load();
    expect(state.batches.map((item) => item.amount)).toEqual([33, 33, 34]);
    const [first, second, third] = state.batches;
    await expiry.edit(first, { ...first, kind: '實體物品', expiryDate: '2027-01-10', customName: '自訂牙膏' }, [], '2026-12-17');
    await expiry.finish((await expiry.load()).batches.find((item) => item.id === first.id)!, [], date);
    let txn = await find(id), edit = txnToForm(txn);
    await money.saveTxn(formToTxn({ ...edit, cats: [{ ...edit.cats[0], amount: 200, note: '新名稱', expiry: { ...txn.lines[0].expiry!, count: 4, defaultDate: '2027-03-31' } }] }), txn);
    state = await expiry.load();
    expect(state.batches).toHaveLength(4);
    expect(state.batches.find((item) => item.id === first.id)).toMatchObject({ amount: 50, nameSnapshot: '自訂牙膏', expiryDate: '2027-01-10' });
    expect(state.batches.find((item) => item.id === second.id)?.expiryDate).toBe('2027-02-28');
    const added = state.batches.find((item) => ![first.id, second.id, third.id].includes(item.id))!;
    expect(added.expiryDate).toBe('2027-03-31');
    txn = await find(id); edit = txnToForm(txn);
    await expect(money.saveTxn(formToTxn({ ...edit, cats: [{ ...edit.cats[0], expiry: { ...txn.lines[0].expiry!, count: 3 } }] }), txn)).rejects.toThrow('勾選');
    await money.saveTxn(formToTxn({ ...edit, cats: [{ ...edit.cats[0], expiry: { ...txn.lines[0].expiry!, count: 3, removeIds: [second.id] } }] }), txn);
    state = await expiry.load();
    expect(state.batches.map((item) => item.id)).toEqual([first.id, third.id, added.id]);
    expect(state.batches.reduce((sum, item) => sum + item.amount!, 0)).toBe(200);
    txn = await find(id); edit = txnToForm(txn);
    await money.saveTxn(formToTxn({ ...edit, cats: [{ ...edit.cats[0], expiry: null }] }), txn);
    state = await expiry.load();
    expect(state.batches.map((item) => item.id)).toEqual([first.id]);
    expect((await find(id)).lines[0].expiry).toBeUndefined();
  });

  it('從效期合併多筆支出，主要記帳刪除時由剩餘日期最早接手', async () => {
    const { money, expiry, bridge, form, find } = await setup();
    const goods = await money.saveTxn(formToTxn(form({ time: at('2026-12-18'), cats: [{ category: '住 / 日用品', amount: 1500, note: '商品' }] })));
    const fee = await money.saveTxn(formToTxn(form({ time: at('2026-12-17'), cats: [{ category: '住 / 日用品', amount: 300, note: '運費' }] })));
    await expiry.add({ ...emptyExpiryDraft(date), customName: '自訂品名', amount: 50, expiryDate: '2027-01-01' }, 2, []);
    let state = await expiry.load();
    const ids = state.batches.map((item) => item.id);
    const goodsLine = (await find(goods)).lines[0], feeLine = (await find(fee)).lines[0];
    expect(await bridge.link(state, await bridge.load(), ids, [goodsLine.id, feeLine.id])).toBe('');
    state = await expiry.load();
    expect(state.batches.every((item) => item.amount === 900 && item.moneyLineId === goodsLine.id && item.customName === '自訂品名')).toBe(true);
    expect((await find(goods)).lines[0].expiry?.primary).toBe(true);
    expect((await find(fee)).lines[0].expiry?.primary).toBe(false);
    await money.deleteTxn(await find(goods));
    state = await expiry.load();
    expect(state.batches.every((item) => item.amount === 150 && item.moneyLineId === feeLine.id && item.recordDate === '2026-12-17')).toBe(true);
    expect((await find(fee)).lines[0].expiry).toMatchObject({ primary: true, count: 2 });
    expect(await bridge.release(state, await bridge.load(), [ids[0]])).toBe('');
    state = await expiry.load();
    expect(state.batches.find((item) => item.id === ids[0])).toMatchObject({ amount: null, expiryGroupId: '' });
    expect(state.batches.find((item) => item.id === ids[1])?.amount).toBe(300);
    expect((await find(fee)).lines[0].expiry?.count).toBe(1);
    expect(await bridge.release(state, await bridge.load(), [ids[1]])).toBe('');
    state = await expiry.load();
    expect(state.batches.find((item) => item.id === ids[1])).toMatchObject({ amount: 300, expiryGroupId: '' });
    expect((await find(fee)).lines[0].expiry).toBeUndefined();
  });

  it('不同原幣缺台幣金額時分幣別，負數退款解除連結保留最後金額', async () => {
    const { money, expiry, bridge, form, find } = await setup();
    const jpy = await money.saveTxn(formToTxn(form({ account: '日幣', cats: [{ category: '住 / 日用品', amount: 5000 }] })));
    const twd = await money.saveTxn(formToTxn(form({ cats: [{ category: '住 / 日用品', amount: 300 }] })));
    await expiry.add({ ...emptyExpiryDraft(date), customName: '代購' }, 1, []);
    let state = await expiry.load();
    await bridge.link(state, await bridge.load(), [state.batches[0].id], [(await find(jpy)).lines[0].id, (await find(twd)).lines[0].id]);
    state = await expiry.load();
    expect(state.batches[0].amountParts).toEqual([{ currency: 'JPY', amount: 5000 }, { currency: 'TWD', amount: 300 }]);
    await money.deleteTxn(await find(twd));
    const txn = await find(jpy), edit = txnToForm(txn);
    await money.saveTxn(formToTxn({ ...edit, cats: [{ ...edit.cats[0], amount: -5000 }] }), txn);
    state = await expiry.load();
    expect(state.batches[0]).toMatchObject({ expiryGroupId: '', moneyLineId: '', amount: 5000, currency: 'JPY' });
  });

  it('新分期各期同組，在非主要期取消勾選一併解除；既有支出改分期保留原批次', async () => {
    const { money, expiry, form, find } = await setup();
    const input = formToTxn(form({ cats: [{ category: '住 / 日用品', amount: 3600, expiry: track(1) }] }));
    const id = await money.saveExpiryInstallments(installmentTxns(input, 12, (await money.load()).accounts));
    let snap = await money.load();
    const first = snap.txns.find((txn) => txn.id === id)!;
    const group = first.lines[0].expiry!.groupId;
    expect(snap.txns.filter((txn) => txn.lines[0].expiry?.groupId === group)).toHaveLength(12);
    expect((await expiry.load()).batches[0].amount).toBe(3600);
    const next = snap.txns.find((txn) => txn.id !== id && txn.lines[0].expiry?.groupId === group)!;
    const formNext = txnToForm(next);
    await money.saveTxn(formToTxn({ ...formNext, cats: [{ ...formNext.cats[0], expiry: null }] }), next);
    snap = await money.load();
    expect(snap.txns.every((txn) => !txn.lines[0].expiry)).toBe(true);
    expect((await expiry.load()).batches).toHaveLength(0);
    const single = await money.saveTxn(formToTxn(form({ cats: [{ category: '住 / 日用品', amount: 1000, expiry: track(2) }] })));
    const item = await find(single), prior = (await expiry.load()).batches.map((batch) => batch.id);
    await money.convertToInstallments(formToTxn(txnToForm(item)), 3, item);
    expect((await expiry.load()).batches.map((batch) => batch.id)).toEqual(prior);
    expect((await expiry.load()).batches.map((batch) => batch.amount)).toEqual([500, 500]);
  });

  it('效期寫入成功但回應中斷，重試使用固定批次 ID，不重複建立', async () => {
    const { backend, money, expiry, form } = await setup();
    const real = backend.writeBatch.bind(backend);
    let fail = true;
    vi.spyOn(backend, 'writeBatch').mockImplementation(async (writes) => {
      await real(writes);
      if (fail && writes.some((write) => write.table === 'expiryBatches' && write.append?.length)) { fail = false; throw new Error('測試：回應中斷'); }
    });
    const id = await money.saveTxn(formToTxn(form({ cats: [{ category: '住 / 日用品', amount: 100, expiry: track(4) }] })));
    const first = await expiry.load();
    expect(first.batches).toHaveLength(4);
    expect((await backend.read('moneyTransactions')).find((row) => row.values.id === id)?.values.expiryPending).toBeTruthy();
    expect((await money.load()).expirySyncIssues).toBeUndefined();
    expect((await expiry.load()).batches.map((item) => item.id)).toEqual(first.batches.map((item) => item.id));
    expect((await backend.read('moneyTransactions')).find((row) => row.values.id === id)?.values.expiryPending).toBeNull();
  });

  it('不同原幣都有台幣金額時合計台幣，對帳補金額及分類改名同步快照與提醒', async () => {
    const { backend, money, expiry, bridge, form, find } = await setup();
    const a = await money.saveTxn(formToTxn(form({ origCurrency: 'JPY', twdAmount: 100, twdStatus: 'estimated', cats: [{ category: '住 / 日用品', amount: 500 }] })));
    const b = await money.saveTxn(formToTxn(form({ cats: [{ category: '住 / 日用品', amount: 200 }] })));
    await expiry.add({ ...emptyExpiryDraft(date), customName: '代購' }, 1, []);
    let state = await expiry.load();
    const category = (await money.load()).categories.find((item) => item.path === '住 / 日用品')!;
    await expiry.saveRule({ id: category.id, path: category.path, archived: false }, 5, state);
    state = await expiry.load();
    await bridge.link(state, await bridge.load(), [state.batches[0].id], [(await find(a)).lines[0].id, (await find(b)).lines[0].id]);
    expect((await expiry.load()).batches[0]).toMatchObject({ amount: 300, currency: 'TWD' });
    const transaction = await find(a);
    await backend.update('moneyTransactions', [{ rowNumber: transaction.rowNumber, expectId: a, values: { twdAmount: 110, twdStatus: 'final' } }]);
    await money.load();
    expect((await expiry.load()).batches[0].amount).toBe(310);
    await money.updateCategory(category, { path: '住 / 清潔用品' });
    await money.load();
    state = await expiry.load();
    expect(state.batches[0].categoryPath).toBe('住 / 清潔用品');
    expect(state.rules[0].categoryPath).toBe('住 / 清潔用品');
  });

  it('會員加購連結、份數核對與補建，保留原有批次與期限', async () => {
    const { backend, money, expiry, bridge, form, find } = await setup();
    const id = await money.saveTxn(formToTxn(form({ cats: [{ category: '住 / 日用品', amount: 100, expiry: track(2, '2027-12-31') }] })));
    const extra = await money.saveTxn(formToTxn(form({ cats: [{ category: '住 / 日用品', amount: 60, note: '加購' }] })));
    let state = await expiry.load();
    await expiry.edit(state.batches[0], { ...state.batches[0], kind: '會員／訂閱' }, []);
    state = await expiry.load();
    await bridge.extend(state, await bridge.load(), state.batches[0], 30, 'day', '加購', [(await find(extra)).lines[0].id]);
    state = await expiry.load();
    expect(state.batches[0]).toMatchObject({ expiryDate: '2028-01-30', amount: 80 });
    expect(state.batches[1].amount).toBe(80);
    const groupId = (await find(id)).lines[0].expiry!.groupId;
    await backend.update('expiryBatches', [{ rowNumber: state.batches[1].rowNumber, expectId: state.batches[1].id, values: { deletedAt: Date.now() } }]);
    state = await expiry.load();
    expect(state.batches).toHaveLength(1);
    await bridge.repair(state, await bridge.load(), groupId, 'create');
    state = await expiry.load();
    expect(state.batches).toHaveLength(2);
    expect(state.batches[0].expiryDate).toBe('2028-01-30');
    expect(state.batches[1].expiryDate).toBe('2027-12-31');
  });

  it('效期新增頁連結記帳先存來源，100 份跨表寫入失敗可重試並保留自訂欄位', async () => {
    const { backend, money, expiry, bridge, form, find } = await setup();
    const id = await money.saveTxn(formToTxn(form({ cats: [{ category: '住 / 日用品', amount: 1000, note: '原記帳品名' }] })));
    const line = (await find(id)).lines[0];
    const real = backend.writeBatch.bind(backend);
    let fail = true;
    vi.spyOn(backend, 'writeBatch').mockImplementation(async (writes) => {
      if (fail && writes.some((write) => write.table === 'expiryBatches' && write.append?.length)) throw new Error('網路中斷測試');
      await real(writes);
    });
    const result = await bridge.linkNew(await expiry.load(), await bridge.load(), { ...emptyExpiryDraft(date), customName: '自訂品名', quantity: 2, unit: '片', kind: '實體物品', expiryDate: '2027-12-31' }, 100, [line.id]);
    expect(result).toContain('記帳已儲存，效期資料尚未同步');
    expect((await expiry.load()).batches).toHaveLength(0);
    expect((await money.load()).expirySyncIssues?.[0]).toContain('網路中斷測試');
    fail = false;
    expect((await money.load()).expirySyncIssues).toBeUndefined();
    const saved = await expiry.load();
    expect(saved.batches).toHaveLength(100);
    expect(saved.batches.every((item) => item.customName === '自訂品名' && item.name === '原記帳品名' && item.quantity === 2 && item.amount === 10 && item.moneyLineId === line.id)).toBe(true);
    expect(new Set(saved.batches.map((item) => item.sourceSlot)).size).toBe(100);
    expect((await expiry.load()).batches.map((item) => item.id)).toEqual(saved.batches.map((item) => item.id));
  });
});
