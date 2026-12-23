import { describe, expect, it, vi } from 'vitest';
import { emptyExpiryDraft, expiryDateLabel, expiryDisplayName, expiryExtension, expiryGroups, expiryReminderDays, expiryStatus, readExpiryMoneyMetadata,
  ExpiryStore, LocalBackend, memoryStorage, parseExpiryDate, type ExpiryDraft, type ExpiryRule } from '../src/index';

const today = '2026-12-17';
const now = new Date(2026, 11, 17, 9).getTime();
const form = (patch: Partial<ExpiryDraft> = {}) => ({ ...emptyExpiryDraft(today), customName: '用品', ...patch });
const setup = () => { const backend = new LocalBackend(memoryStorage()); return { backend, store: new ExpiryStore(backend) }; };

describe('效期追蹤規則', () => {
  it('年月以月底判斷並保留顯示精度，會員延長依原到期日', () => {
    expect(parseExpiryDate('2028/2')).toEqual({ date: '2028-02-29', precision: 'month' });
    expect(parseExpiryDate('2026-02-12', 'month')).toEqual({ date: '2026-02-28', precision: 'month' });
    expect(parseExpiryDate('2026-02-30')).toBeNull();
    expect(parseExpiryDate('2026-13')).toBeNull();
    expect(expiryDateLabel({ expiryDate: '2026-02-28', expiryPrecision: 'month' })).toBe('2026/02');
    expect(expiryExtension('2026-01-31', 1, 'month')).toBe('2026-02-28');
    expect(expiryExtension('2026-12-31', 30, 'day')).toBe('2027-01-30');
  });

  it('分類依完整路徑、上層、全域回退，0 天只標當日', () => {
    const rule = (categoryPath: string, days: number, categoryId = ''): ExpiryRule => ({ id: categoryPath, rowNumber: 2, categoryPath, days, categoryId });
    const rules = [rule('住', 30), rule('住 / 日用品', 7), rule('住 / 日用品 / 衛生棉', 0, 'cat')];
    expect(expiryReminderDays(form({ categoryPath: '住 / 日用品 / 牙刷' }), rules, 60)).toBe(7);
    expect(expiryReminderDays(form({ categoryId: 'cat', categoryPath: '新分類' }), rules, 60)).toBe(0);
    expect(expiryReminderDays(form({ categoryPath: '其他' }), rules, 60)).toBe(60);
    expect(expiryStatus(form({ categoryId: 'cat', expiryDate: '2026-12-17' }), rules, 60, today)).toBe('due');
    expect(expiryStatus(form({ categoryId: 'cat', expiryDate: '2026-12-18' }), rules, 60, today)).toBe('normal');
    expect(expiryStatus(form({ expiryDate: '2026-12-16' }), rules, 60, today)).toBe('expired');
  });

  it('份數分開建立、尾差給最後一份，刪除與結束分開處理', async () => {
    const { store } = setup();
    await store.add(form({ amount: 100, expiryDate: '2027-01-01', kind: '實體物品', quantity: 2 }), 3, [], today);
    let snapshot = await store.load(now, today);
    expect(snapshot.batches.map((item) => item.amount)).toEqual([33, 33, 34]);
    expect(new Set(snapshot.batches.map((item) => item.id)).size).toBe(3);
    await store.edit(snapshot.batches[1], { ...snapshot.batches[1], expiryDate: '2027-02-01' }, [], today);
    await store.finish(snapshot.batches[0], [], today);
    await store.remove(snapshot.batches[2]);
    snapshot = await store.load(now, today);
    expect(snapshot.batches).toHaveLength(2);
    expect(snapshot.batches.find((item) => item.endReason)?.endReason).toBe('已用完');
    expect(snapshot.batches.find((item) => !item.endReason)?.expiryDate).toBe('2027-02-01');
    await expect(store.remove(snapshot.batches[0])).rejects.toThrow('歷史');
    await expect(store.add(form(), 101, [], today)).rejects.toThrow('份數');
  });

  it('會員隔天到期、實體物品照常使用，延長及修正保留紀錄', async () => {
    const { store } = setup();
    await store.add(form({ customName: '會員', kind: '會員／訂閱', expiryDate: today }), 1, [], today);
    await store.add(form({ customName: '過期食品', kind: '實體物品', expiryDate: '2026-12-16' }), 1, [], today);
    let snapshot = await store.load(now, today);
    expect(snapshot.batches.every((item) => !item.endReason)).toBe(true);
    snapshot = await store.load(now, '2026-12-18');
    const ended = snapshot.batches.find((item) => item.kind === '會員／訂閱')!;
    expect(ended).toMatchObject({ endReason: '已到期', endedDate: today, nameSnapshot: '會員' });
    expect(snapshot.batches.find((item) => item.kind === '實體物品')?.endReason).toBe('');
    await store.correct(ended, '2027-01-31', 'day', '填錯', '2026-12-18');
    snapshot = await store.load(now, '2026-12-18');
    const restored = snapshot.batches.find((item) => item.id === ended.id)!;
    expect(restored.endReason).toBe('');
    expect(restored.note).toContain('修正');
    await store.extend(restored, 1, 'month', '加買', '2026-12-18');
    snapshot = await store.load(now, '2026-12-18');
    expect(snapshot.batches.find((item) => item.id === ended.id)).toMatchObject({ expiryDate: '2027-02-28', note: expect.stringContaining('延長 1 個月') });
    await store.finish(snapshot.batches.find((item) => item.id === ended.id)!, [], '2026-12-18');
    const manuallyEnded = (await store.load(now, today)).batches.find((item) => item.id === ended.id)!;
    await expect(store.correct(manuallyEnded, '2027-02-28', 'day', '')).rejects.toThrow('自動到期');
  });

  it('標籤改名和刪除只影響使用中，歷史保存名稱；分類改名同步提醒', async () => {
    const { store } = setup();
    let snapshot = await store.load(now, today);
    await store.saveTag(' 衛生棉 35cm ', snapshot);
    snapshot = await store.load(now, today);
    await expect(store.saveTag('衛生棉 35CM', snapshot)).rejects.toThrow('重複');
    const tag = snapshot.tags[0];
    const category = { id: 'category', path: '住 / 日用品', archived: false };
    await store.saveRule(category, 7, snapshot);
    await store.add(form({ categoryId: category.id, categoryPath: category.path, productTagId: tag.id }), 2, snapshot.tags, today);
    snapshot = await store.load(now, today);
    await store.finish(snapshot.batches[0], snapshot.tags, today);
    snapshot = await store.load(now, today);
    await store.saveTag('新標籤', snapshot, tag);
    await store.syncCategories(snapshot, [{ ...category, path: '住 / 清潔' }]);
    snapshot = await store.load(now, today);
    expect(snapshot.rules[0].categoryPath).toBe('住 / 清潔');
    expect(snapshot.batches.find((item) => !item.endReason)?.categoryPath).toBe('住 / 清潔');
    await store.syncCategories(snapshot, [{ ...category, path: '住 / 清潔', archived: true }]);
    snapshot = await store.load(now, today);
    expect(snapshot.batches.find((item) => !item.endReason)?.categoryInactive).toBe(true);
    const historical = snapshot.batches.find((item) => item.endReason)!;
    expect(historical.categoryPathSnapshot).toBe('住 / 日用品');
    expect(historical.productTagSnapshot).toBe('衛生棉 35cm');
    await store.removeTag(snapshot.tags[0], snapshot);
    snapshot = await store.load(now, today);
    expect(snapshot.batches.find((item) => !item.endReason)?.productTagId).toBe('');
    expect(expiryGroups(snapshot, true, 'all')[0].name).toBe('衛生棉 35cm');
  });

  it('待補日期置頂，同組近到遠，群組最早效期排序；搜尋不讀取資料', async () => {
    const { backend, store } = setup();
    await store.add(form({ customName: '還沒補日期' }), 1, [], today);
    await store.add(form({ categoryPath: '住 / 商品 A', expiryDate: '2027-01-01' }), 1, [], today);
    await store.add(form({ categoryPath: '住 / 商品 A', expiryDate: '2026-12-16' }), 1, [], today);
    await store.add(form({ categoryPath: '住 / 商品 B', expiryDate: '2026-12-20' }), 1, [], today);
    const snapshot = await store.load(now, today);
    const reads = vi.spyOn(backend, 'read');
    const groups = expiryGroups(snapshot, false, 'all', '', today);
    expect(groups.map((group) => group.name)).toEqual(['待補日期', '商品 A', '商品 B']);
    expect(groups[1].items.map((item) => item.expiryDate)).toEqual(['2026-12-16', '2027-01-01']);
    expect(expiryGroups(snapshot, false, 'due', '', today)[0].name).toBe('待補日期');
    expect(expiryGroups(snapshot, false, 'all', '還沒補', today)[0].items.map(expiryDisplayName)).toEqual(['還沒補日期']);
    expect(reads).not.toHaveBeenCalled();
  });

  it('大量直接貼入一次補全系統欄位及會員到期，錯誤資料列出且不刪除', async () => {
    const { backend, store } = setup();
    await backend.append('expiryBatches', Array.from({ length: 240 }, (_, i) => ({
      recordDate: '2026-01-01', name: `商品 ${i}`, expiryDate: '2026/02', kind: '會員／訂閱',
    })));
    await backend.append('expiryBatches', [{ recordDate: '2026-01-01', name: '錯誤', expiryDate: '2026-13' }]);
    const write = vi.spyOn(backend, 'writeBatch');
    const snapshot = await store.load(now, today);
    expect(snapshot.batches).toHaveLength(240);
    expect(snapshot.issues).toHaveLength(1);
    expect(snapshot.batches[0]).toMatchObject({ expiryDate: '2026-02-28', expiryPrecision: 'month', endReason: '已到期' });
    expect(write).toHaveBeenCalledTimes(1);
    expect((await backend.read('expiryBatches')).every((row) => !row.values.deletedAt)).toBe(true);
    write.mockClear();
    expect((await store.load(now, today)).batches.map((item) => item.id)).toEqual(snapshot.batches.map((item) => item.id));
    expect(write).not.toHaveBeenCalled();
  });

  it('分類提醒按需只讀分類；批次修改保留各份原有數量及金額', async () => {
    const { backend, store } = setup();
    await backend.append('moneyCategories', [{ id: 'food', path: '食 / 食品', kind: '支出' }]);
    await backend.append('moneyAccounts', [{ id: 'bank', currency: 'USD' }]);
    await backend.append('moneyTransactions', [{ id: 'foreign', origCurrency: 'GBP' }]);
    const read = vi.spyOn(backend, 'read');
    expect((await readExpiryMoneyMetadata(backend, false)).categories[0].path).toBe('食 / 食品');
    expect(read.mock.calls.map(([table]) => table)).toEqual(['moneyCategories']);
    expect((await readExpiryMoneyMetadata(backend)).currencies).toEqual(['TWD', 'USD', 'GBP']);
    await store.add(form({ quantity: 2, amount: 101 }), 2, [], today);
    let snapshot = await store.load(now, today);
    await store.changeMany(snapshot.batches, { kind: '實體物品', expiryDate: '2026-12-31', expiryPrecision: 'month' }, [], today);
    snapshot = await store.load(now, today);
    expect(snapshot.batches.map((item) => [item.quantity, item.amount, item.kind, item.expiryDate])).toEqual([[2, 50, '實體物品', '2026-12-31'], [2, 51, '實體物品', '2026-12-31']]);
    await store.changeMany(snapshot.batches, { expiryDate: '', expiryPrecision: 'day' }, [], today);
    snapshot = await store.load(now, today);
    expect(snapshot.batches.every((item) => !item.expiryDate)).toBe(true);
  });
});
