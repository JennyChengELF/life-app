import { describe, expect, it, vi } from 'vitest';
import { addTestCategories } from './helpers';
import { copyTxnForm, emptyForm, emptyUsageDraft, formToTxn, installmentTxns, LocalBackend, memoryStorage, MoneyStore, newId, parseDateTimeText, txnToForm,
  UsageStore, usageCost, usageDailyLabel, usageDays, usageGross, usageList, type EntryForm, type UsageItem } from '../src';

const at = (day: string) => parseDateTimeText(`${day} 12:00`)!;
const item = (patch: Partial<UsageItem> = {}): UsageItem => ({ ...emptyUsageDraft('2025-12-24'), id: 'x', rowNumber: 2, createdAt: 1, createdVia: 'usage', name: '電腦', categoryId: '',
  endDate: '', endReason: '', soldAmount: null, soldCurrency: 'TWD', moneyAmounts: [], moneyCount: 0, edited: false, origin: null, ...patch });

describe('使用時間與日均成本', () => {
  it('當天 0 天、依開始日計算、結束後停止', () => {
    expect(usageDays(item({ purchaseDate: '2026-12-24' }), '2026-12-24')).toBe(0);
    expect(usageDays(item(), '2026-12-24')).toBe(365);
    expect(usageDays(item({ startDate: '2026-12-20' }), '2026-12-24')).toBe(4);
    expect(usageDays(item({ startDate: '2026-12-30' }), '2026-12-24')).toBe(0);
    expect(usageDays(item({ endDate: '2026-01-03' }), '2026-12-24')).toBe(10);
  });

  it('手動金額加記帳金額；賣出金額扣掉；0 元或未滿一天不顯示日均', () => {
    const cost = usageCost(item({ price: 300, moneyAmounts: [{ currency: 'TWD', amount: 30000 }] }), '2026-12-24');
    expect(cost.gross).toEqual([{ currency: 'TWD', amount: 30300 }]);
    expect(usageDailyLabel(cost.daily!)).toBe('NT$83');
    const sold = usageCost(item({ purchaseDate: '2024-01-01', price: 30000, endDate: '2026-09-27', soldAmount: 8000 }));
    expect([sold.days, sold.net[0].amount, sold.daily![0].amount]).toEqual([1000, 22000, 22]);
    expect(usageDailyLabel([{ currency: 'TWD', amount: 0.52 }])).toBe('NT$0.5');
    expect(usageCost(item({ price: 0 }), '2026-12-24').daily).toBeNull();
    expect(usageCost(item({ price: 100, purchaseDate: '2026-12-24' }), '2026-12-24').daily).toBeNull();
  });

  it('依上層分類篩選、搜尋與使用時長排序', () => {
    const items = [item({ id: 'a', categoryPath: '3C / 電腦' }), item({ id: 'b', name: '手機', categoryPath: '3C', purchaseDate: '2026-01-01' }), item({ id: 'c', categoryPath: '3C配件' }), item({ id: 'd', endDate: '2026-01-01' })];
    expect(usageList(items, { ended: false, category: '3C', sort: 'days' }, '2026-12-24').map((x) => x.id)).toEqual(['a', 'b']);
    expect(usageList(items, { ended: false, category: '3C', sort: 'date' }, '2026-12-24').map((x) => x.id)).toEqual(['b', 'a']);
    expect(usageList(items, { ended: true, search: '電腦' }).map((x) => x.id)).toEqual(['d']);
  });
});

async function setup() {
  const backend = new LocalBackend(memoryStorage()), money = new MoneyStore(backend), usage = new UsageStore(backend);
  await money.load(); await addTestCategories(money);
  for (const [name, currency] of [['錢包', 'TWD'], ['日幣', 'JPY']]) await money.saveAccount({ name, type: '現金', currency, org: null, openingDate: null,
    openingBalance: null, closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: false, archived: false, note: null });
  const load = async () => { const ledger = await usage.loadLedger(); return { ledger, ...await usage.load(ledger) }; };
  const buy = (note: string, amount: number, day = '2026-12-01', patch: Partial<EntryForm['cats'][number]> = {}, form: Partial<EntryForm> = {}) =>
    money.saveTxn(formToTxn({ ...emptyForm('支出', at(day)), account: '錢包', cats: [{ category: '住 / 日用品', amount, note, ...patch }], ...form }));
  const find = async (id: string) => (await money.load()).txns.find((txn) => txn.id === id)!;
  const change = async (id: string, patch: Partial<EntryForm['cats'][number]>, form: Partial<EntryForm> = {}) => {
    const txn = await find(id), edit = txnToForm(txn);
    return money.saveTxn(formToTxn({ ...edit, cats: [{ ...edit.cats[0], ...patch }], ...form }), txn);
  };
  return { backend, money, usage, load, buy, find, change };
}

describe('使用追蹤與記帳連動', () => {
  it('記帳存檔不讀使用追蹤；載入時建立一件，重複載入不多建；複製不帶連結', async () => {
    const { backend, load, buy, find } = await setup();
    const read = vi.spyOn(backend, 'read');
    const id = await buy('電腦', 30000, '2026-12-01', { usageItemId: newId() });
    expect(read.mock.calls.some(([table]) => table === 'usageItems')).toBe(false);
    await load(); await load();
    const { items } = await load();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ name: '電腦', purchaseDate: '2026-12-01', categoryPath: '住 / 日用品', createdVia: 'money', moneyAmounts: [{ currency: 'TWD', amount: 30000 }] });
    expect(copyTxnForm(await find(id), at('2026-12-02')).cats[0].usageItemId).toBeUndefined();
  });

  it('記帳更正會跟著更新，手動改過的欄位保留；無備註用分類名稱', async () => {
    const { usage, load, buy, change } = await setup();
    const id = await buy('電腦', 30000, '2026-12-01', { usageItemId: newId() });
    let state = await load();
    await usage.edit(state.items[0], { ...state.items[0], name: 'MacBook' }, state.ledger);
    await change(id, { note: '筆電', amount: 28000 }, { time: at('2026-12-03') });
    state = await load();
    expect(state.items[0]).toMatchObject({ name: 'MacBook', purchaseDate: '2026-12-03', moneyAmounts: [{ currency: 'TWD', amount: 28000 }] });
    await buy('', 0, '2026-12-05', { usageItemId: newId() });
    expect((await load()).items.find((x) => x.purchaseDate === '2026-12-05')).toMatchObject({ name: '日用品', moneyAmounts: [{ currency: 'TWD', amount: 0 }] });
  });

  it('連結運費加總；移除主要記帳保留名稱；最後一筆取消時移除從沒改過的物品', async () => {
    const { money, usage, load, buy, find } = await setup();
    const main = await buy('電腦', 30000, '2026-12-01', { usageItemId: newId() });
    const fee = await buy('運費', 300, '2026-12-02');
    let state = await load();
    await usage.link(state.items[0], state.ledger, [(await find(fee)).lines[0].id], false);
    state = await load();
    expect(usageGross(state.items[0])).toEqual([{ currency: 'TWD', amount: 30300 }]);
    await expect(usage.link(state.items[0], state.ledger, [(await find(fee)).lines[0].id], false)).rejects.toThrow('一件物品');
    await money.deleteTxn(await find(main));
    state = await load();
    expect(state.items[0]).toMatchObject({ name: '電腦', purchaseDate: '2026-12-01', moneyAmounts: [{ currency: 'TWD', amount: 300 }], moneyCount: 1 });
    await usage.unlink(state.items[0], state.ledger, (await find(fee)).lines[0].id);
    state = await load();
    expect(state.items).toEqual([]);
    expect(state.removed).toEqual(['電腦']);
    expect((await load()).removed).toEqual([]);
  });

  it('改過的或手動建立的物品，最後一筆記帳取消後保留金額', async () => {
    const { usage, load, buy, change, find } = await setup();
    const id = await buy('手機', 20000, '2026-12-01', { usageItemId: newId() });
    let state = await load();
    await usage.edit(state.items[0], { ...state.items[0], note: '黑色' }, state.ledger);
    await change(id, { usageItemId: null });
    state = await load();
    expect(state.items[0]).toMatchObject({ name: '手機', price: 20000, moneyAmounts: [], moneyCount: 0 });
    await usage.add({ ...emptyUsageDraft('2026-12-05'), name: '包包', price: 3000 }, state.ledger);
    const bag = await buy('包包', 3200, '2026-12-05');
    state = await load();
    await usage.link(state.items.find((x) => x.name === '包包')!, state.ledger, [(await find(bag)).lines[0].id], true);
    state = await load();
    expect(state.items.find((x) => x.name === '包包')).toMatchObject({ price: null, moneyAmounts: [{ currency: 'TWD', amount: 3200 }] });
    await change(bag, { amount: -3200 });
    state = await load();
    expect((await find(bag)).lines[0].usageItemId).toBeUndefined();
    expect(state.items.find((x) => x.name === '包包')).toMatchObject({ price: 3200, moneyCount: 0 });
  });

  it('已結束的保留當時成本；恢復後重新核對；可更正結束資料', async () => {
    const { money, usage, load, buy, find } = await setup();
    const id = await buy('手機', 20000, '2026-12-01', { usageItemId: newId() });
    let state = await load();
    const end = { endDate: '2026-12-11', endReason: '換新', soldAmount: 5000, soldCurrency: 'TWD' };
    await expect(usage.finish(state.items[0], { ...end, endDate: '2026-11-30' }, '2026-12-24')).rejects.toThrow('早於');
    await expect(usage.finish(state.items[0], { ...end, endDate: '2026-12-25' }, '2026-12-24')).rejects.toThrow('今天');
    await usage.finish(state.items[0], end, '2026-12-24');
    await money.deleteTxn(await find(id));
    state = await load();
    expect(usageCost(state.items[0])).toMatchObject({ days: 10, net: [{ currency: 'TWD', amount: 15000 }] });
    await usage.finish(state.items[0], { ...end, endDate: '2026-12-21', soldAmount: null }, '2026-12-24');
    expect(usageCost((await load()).items[0])).toMatchObject({ days: 20, net: [{ currency: 'TWD', amount: 20000 }] });
    await usage.restore((await load()).items[0]);
    expect((await load()).items[0]).toMatchObject({ endDate: '', endReason: '', price: 20000, moneyCount: 0 });
  });

  it('新分期整組連到同一件，備註期數不當名稱；既有交易改分期也保留', async () => {
    const { money, load, buy, find } = await setup();
    const snap = await money.load();
    const tx = formToTxn({ ...emptyForm('支出', at('2026-12-01')), account: '錢包', note: '冰箱', cats: [{ category: '住 / 日用品', amount: 10000, usageItemId: newId() }] });
    await money.saveExpiryInstallments(installmentTxns(tx, 3, snap.accounts));
    let state = await load();
    expect(state.items).toHaveLength(1);
    expect(state.items[0]).toMatchObject({ name: '冰箱', purchaseDate: '2026-12-01', moneyCount: 3, moneyAmounts: [{ currency: 'TWD', amount: 10000 }] });
    const id = await buy('洗衣機', 9000, '2026-12-02', { usageItemId: newId() });
    await load();
    const txn = await find(id);
    await money.convertToInstallments(formToTxn(txnToForm(txn)), 3, txn);
    state = await load();
    expect(state.items.find((x) => x.name === '洗衣機')).toMatchObject({ moneyCount: 3, moneyAmounts: [{ currency: 'TWD', amount: 9000 }] });
  });

  it('外幣先用原幣，補上台幣金額後改用台幣', async () => {
    const { load, buy, change } = await setup();
    const id = await buy('相機', 50000, '2026-12-01', { usageItemId: newId() }, { origCurrency: 'JPY' });
    expect((await load()).items[0].moneyAmounts).toEqual([{ currency: 'JPY', amount: 50000 }]);
    await change(id, {}, { twdAmount: 10500, twdStatus: 'final' });
    expect((await load()).items[0].moneyAmounts).toEqual([{ currency: 'TWD', amount: 10500 }]);
  });

  it('沒有記帳、或記帳讀不出來時，不會誤刪物品', async () => {
    const { backend, usage, load, buy, find } = await setup();
    const id = await buy('手機', 20000, '2026-12-01', { usageItemId: newId() });
    await load();
    expect((await usage.load({ sources: [], transactions: [], available: false })).items).toHaveLength(1);
    expect((await usage.load(null)).items).toHaveLength(1);
    const line = (await find(id)).lines[0];
    await backend.update('moneyLines', [{ rowNumber: line.rowNumber, values: { amount: null } }]);
    const state = await load();
    expect(state.items[0]).toMatchObject({ name: '手機', moneyCount: 1 });
    expect(state.issues[0].message).toContain('讀不出來');
  });

  it('刪除物品會取消記帳勾選；試算表直接刪除時可恢復或取消勾選', async () => {
    const { backend, usage, load, buy, find } = await setup();
    const first = await buy('手機', 20000, '2026-12-01', { usageItemId: newId() });
    let state = await load();
    await usage.remove(state.items[0], state.ledger);
    expect((await find(first)).lines[0].usageItemId).toBeUndefined();
    expect(await load()).toMatchObject({ items: [], issues: [] });
    const second = await buy('平板', 10000, '2026-12-02', { usageItemId: newId() });
    state = await load();
    await backend.update('usageItems', [{ rowNumber: state.items[0].rowNumber, values: { deletedAt: 1 } }]);
    state = await load();
    expect(state.issues[0].deleted).toBeTruthy();
    await usage.resolveDeleted(state.issues[0].deleted!, state.ledger, 'restore');
    state = await load();
    expect(state).toMatchObject({ items: [{ name: '平板' }], issues: [] });
    await backend.update('usageItems', [{ rowNumber: state.items[0].rowNumber, values: { deletedAt: 1 } }]);
    state = await load();
    await usage.resolveDeleted(state.issues[0].deleted!, state.ledger, 'unlink');
    expect(await load()).toMatchObject({ items: [], issues: [] });
    expect((await find(second)).lines[0].usageItemId).toBeUndefined();
  });

  it('試算表大量貼上：一次補齊系統欄位，缺欄位的列入需要處理', async () => {
    const { backend, usage } = await setup();
    await backend.append('usageItems', [...Array.from({ length: 300 }, (_, i) => ({ name: `衣服 ${i}`, purchaseDate: '2026-01-01', price: 100 })), { name: '沒日期' }, { name: '早結束', purchaseDate: '2026-02-01', endDate: '2026-01-01' }]);
    const write = vi.spyOn(backend, 'writeBatch');
    const state = await usage.load(null);
    expect(write).toHaveBeenCalledTimes(1);
    expect([state.items.length, new Set(state.items.map((x) => x.id)).size, state.issues.length]).toEqual([300, 300, 2]);
    await usage.load(null);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('分類改名同步；畫面拿到舊資料時不覆蓋別處改過的連結', async () => {
    const { money, usage, load, buy, find } = await setup();
    let state = await load();
    await usage.add({ ...emptyUsageDraft('2026-12-05'), name: '毛巾', categoryPath: '住 / 日用品' }, state.ledger);
    const category = (await money.load()).categories.find((x) => x.path === '住 / 日用品')!;
    await money.updateCategory(category, { path: '住 / 居家用品' });
    expect((await load()).items[0].categoryPath).toBe('住 / 居家用品');
    const id = await buy('浴巾', 500, '2026-12-05', { category: '住 / 居家用品' });
    const stale = await find(id);
    state = await load();
    await usage.link(state.items[0], state.ledger, [stale.lines[0].id], false);
    await expect(money.saveTxn(formToTxn(txnToForm(stale)), stale)).rejects.toThrow('使用追蹤設定已變更');
  });
});
