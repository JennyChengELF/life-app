import { describe, expect, it, vi } from 'vitest';
import { accountDelta, cardOriginal, formToTxn, itemToForm, LocalBackend, memoryStorage, MoneyStore, NO_MATCH, parseDateTimeText, reconcile, statementFxPlan, twdRate, txnToForm, type ParsedItem, type TxnInput } from '../src';

const close = '2026-11-30';
const at = (day: string) => parseDateTimeText(`${day} 12:00`)!;
const base = { currency: 'TWD', org: null, openingDate: '2026-10-01', openingBalance: 0, closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: false, archived: false, note: null };
const item = (description: string, amount: number, origAmount: number | null, date = '2026-11-10', origCurrency: string | null = 'JPY'): ParsedItem => ({ date, postedDate: date, description, amount, origCurrency, origAmount });
const fx = (amount: number, twdAmount: number | null, date = '2026-11-10', patch: Partial<TxnInput> = {}): TxnInput => ({
  time: at(date), direction: amount < 0 ? '入' : '出', account: '測試卡', amount: Math.abs(amount), origCurrency: 'JPY', twdAmount, twdStatus: twdAmount == null ? 'pending' : 'estimated',
  paidBy: null, currency: null, toAccount: null, toAmount: null, store: null, branch: null, statementText: null, note: null, tagIds: [],
  lines: [{ kind: '支出', category: '食', amount }], ...patch,
});

async function setup() {
  const backend = new LocalBackend(memoryStorage()), store = new MoneyStore(backend);
  await store.load();
  await store.saveAccount({ ...base, name: '測試卡', type: '信用卡' });
  await store.saveAccount({ ...base, name: '另一張卡', type: '信用卡' });
  await store.ensureCategories(['食'], '支出');
  const load = async () => {
    const snap = await store.load();
    const card = snap.accounts.find((a) => a.name === '測試卡')!;
    const stmt = snap.statements.find((s) => s.account === card.name && s.closeDate === close)!;
    return { snap, card, stmt, result: reconcile(snap, card, { id: stmt?.id ?? '', closeDate: close }) };
  };
  return { backend, store, load };
}

describe('外幣信用卡原幣對帳', () => {
  it('原幣配對包含未換算及預估交易，完成才補入實際台幣，退款照帳單方向，取消可恢復', async () => {
    const { store, load } = await setup();
    const pending = await store.saveTxn(fx(10000, null));
    const estimated = await store.saveTxn(fx(20000, 4200, '2026-11-12', { payments: [{ account: '測試卡', amount: 4200 }] }));
    const refund = await store.saveTxn(fx(-1000, 210, '2026-11-14'));
    await store.saveTxn(fx(10000, null, '2026-11-10', { account: '另一張卡' }));
    await store.addStatementItems('測試卡', close, [item('未換算', 2135, 10000), item('預估', 4270, 20000, '2026-11-12'), item('退款', -215, 1000, '2026-11-14')]);
    let { snap, card, stmt, result } = await load();
    expect(result.pairs.map((p) => p.txns[0].id)).toEqual([pending, estimated, refund]);
    expect(snap.txns.find((t) => t.id === pending)?.twdAmount).toBeNull();
    expect(await store.finishReconcile(stmt, result.pairs.map((p) => ({ item: p.item, txnIds: p.txns.map((t) => t.id) })))).toBe(3);
    ({ snap, card, stmt, result } = await load());
    for (const [id, amount] of [[pending, 2135], [estimated, 4270], [refund, 215]] as const) expect(snap.txns.find((t) => t.id === id)).toMatchObject({ twdAmount: amount, twdStatus: 'final' });
    const p = snap.txns.find((t) => t.id === pending)!;
    expect(p.lines[0].amount).toBe(10000);
    expect(cardOriginal(p, card)).toBe(10000);
    expect(twdRate(p)).toBe(0.2135);
    expect(accountDelta(p, card.name)).toBe(-2135);
    expect(snap.txns.find((t) => t.id === estimated)?.payments?.[0].amount).toBe(4270);
    expect(accountDelta(snap.txns.find((t) => t.id === refund)!, card.name)).toBe(215);
    expect(await store.finishReconcile(stmt, result.pairs.map((pair) => ({ item: pair.item, txnIds: pair.txns.map((t) => t.id) })))).toBe(0);
    expect(await store.setItemMatch(result.pairs[0].item, [NO_MATCH], true)).toEqual({ restored: 1, skipped: 0 });
    expect(await store.setItemMatch(result.pairs[1].item, [NO_MATCH], true)).toEqual({ restored: 1, skipped: 0 });
    ({ snap } = await load());
    expect(snap.txns.find((t) => t.id === pending)).toMatchObject({ twdAmount: null, twdStatus: 'pending' });
    expect(snap.txns.find((t) => t.id === estimated)).toMatchObject({ twdAmount: 4200, twdStatus: 'estimated', payments: [{ amount: 4200 }] });
  });

  it('已填實際金額不默默覆蓋；接受或保留由使用者選擇，取消時不覆蓋日後手動修改', async () => {
    const { store, load } = await setup();
    const id = await store.saveTxn(fx(1000, 200, '2026-11-10', { twdStatus: 'final' }));
    await store.addStatementItems('測試卡', close, [item('實際差異', 215, 1000)]);
    let { stmt, result, snap } = await load();
    const pair = () => ({ item: result.pairs[0].item, txnIds: [id] });
    await expect(store.finishReconcile(stmt, [pair()])).rejects.toThrow('已有實際台幣金額');
    await store.finishReconcile(stmt, [{ ...pair(), fxChoices: { [id]: { useStatement: false, beforeAmount: 200, afterAmount: 215 } } }]);
    ({ stmt, result, snap } = await load());
    expect(snap.txns[0].twdAmount).toBe(200);
    expect(await store.finishReconcile(stmt, [pair()])).toBe(0);
    await store.finishReconcile(stmt, [{ ...pair(), fxChoices: { [id]: { useStatement: true, beforeAmount: 200, afterAmount: 215 } } }]);
    ({ result, snap } = await load());
    expect(snap.txns[0].twdAmount).toBe(215);
    const txn = snap.txns[0];
    await store.saveTxn(formToTxn({ ...txnToForm(txn), twdAmount: 220, twdStatus: 'final' }), txn);
    ({ result } = await load());
    expect(await store.setItemMatch(result.pairs[0].item, [NO_MATCH], true)).toEqual({ restored: 0, skipped: 1 });
    expect((await load()).snap.txns[0].twdAmount).toBe(220);
  });

  it('多筆原幣合計給出配對建議，使用比例分配整元；補登退款保存原幣及實際台幣', async () => {
    const { store, load } = await setup();
    const a = await store.saveTxn(fx(100, null)), b = await store.saveTxn(fx(200, 40));
    await store.addStatementItems('測試卡', close, [item('合併', 101, 300), item('補登退款', -45, -200, '2026-11-17')]);
    let { snap, card, stmt, result } = await load();
    const combined = result.itemsOnly.find((i) => i.description === '合併')!;
    const group = result.suggestions.get(combined.id)![0];
    expect(group.map((t) => t.id)).toEqual([a, b]);
    expect(statementFxPlan(combined, group, card).changes.map((c) => c.amount)).toEqual([34, 67]);
    const refund = itemToForm(snap, card, result.itemsOnly.find((i) => i.description === '補登退款')!);
    expect(formToTxn(refund)).toMatchObject({ direction: '入', amount: 200, origCurrency: 'JPY', twdAmount: 45, twdStatus: 'final', lines: [{ amount: -200 }] });
    await store.setItemMatch(combined, [a, b]);
    ({ stmt, result } = await load());
    await store.finishReconcile(stmt, result.pairs.map((p) => ({ item: p.item, txnIds: p.txns.map((t) => t.id) })));
    ({ snap } = await load());
    expect(snap.txns.find((t) => t.id === a)?.twdAmount).toBe(34);
    expect(snap.txns.find((t) => t.id === b)?.twdAmount).toBe(67);
  });

  it('同時符合而無法確定時保留手動，已知帳單名稱優先；缺少原幣資訊時沿用台幣配對', async () => {
    const { store, load } = await setup();
    await store.saveTxn(fx(100, null));
    await store.saveTxn(fx(100, 21));
    const named = await store.saveTxn(fx(200, null, '2026-11-11', { statementText: '店名' }));
    await store.saveTxn(fx(200, 45, '2026-11-10'));
    const legacy = await store.saveTxn(fx(300, 65, '2026-11-15'));
    await store.addStatementItems('測試卡', close, [item('不確定', 21, 100), item('店名', 44, 200), item('缺原幣', 65, null, '2026-11-15', null)]);
    const { result } = await load();
    expect(result.itemsOnly.map((it) => it.description)).toContain('不確定');
    expect(result.pairs.map((p) => [p.item.description, p.txns[0].id])).toEqual([['店名', named], ['缺原幣', legacy]]);
  });

  it('大量對帳分成共用上限內的原子批次，並完整保存每筆恢復資訊', async () => {
    const { store, backend, load } = await setup();
    const count = 100;
    const transactions = Array.from({ length: count }, (_, i) => ({ id: `t${i}`, date: '2026-11-10', direction: '出', account: '測試卡', amount: 1000 + i, origCurrency: 'JPY', twdStatus: 'pending' }));
    await backend.append('moneyTransactions', transactions);
    await backend.append('moneyLines', transactions.map((t, i) => ({ id: `l${i}`, transaction: t.id, kind: '支出', category: '食', amount: t.amount })));
    await store.addStatementItems('測試卡', close, transactions.map((t, i) => item(`海外 ${i}`, 200 + i, t.amount)));
    let { stmt, result, snap } = await load();
    expect(result.pairs).toHaveLength(count);
    const write = backend.writeBatch.bind(backend);
    let calls = 0;
    const batch = vi.spyOn(backend, 'writeBatch').mockImplementation(async (writes) => {
      if (++calls === 2) throw new Error('模擬第二批網路中斷');
      await write(writes);
    });
    await expect(store.finishReconcile(stmt, result.pairs.map((p) => ({ item: p.item, txnIds: p.txns.map((t) => t.id) })))).rejects.toThrow('模擬第二批網路中斷');
    ({ stmt, result, snap } = await load());
    expect(stmt.doneAt).toBeNull();
    const already = snap.txns.filter((t) => t.twdStatus === 'final').length;
    expect(already).toBeGreaterThan(0);
    expect(already).toBeLessThan(count);
    expect(await store.finishReconcile(stmt, result.pairs.map((p) => ({ item: p.item, txnIds: p.txns.map((t) => t.id) })))).toBe(count - already);
    expect(batch.mock.calls.length).toBeGreaterThan(1);
    for (const [writes] of batch.mock.calls) expect(writes.reduce((sum, w) => sum + (w.update ?? []).reduce((cells, u) => cells + Object.keys(u.values).length, 0), 0)).toBeLessThanOrEqual(500);
    ({ snap } = await load());
    expect(snap.txns.every((t) => t.twdStatus === 'final')).toBe(true);
    expect(snap.statementItems.every((i) => i.fxHistory?.length === 1)).toBe(true);
  });

  it('缺少原幣的帳單可手動配對並更新台幣；分開付款的部分卡費不覆蓋整筆實際金額', async () => {
    const { store, load } = await setup();
    const pending = await store.saveTxn(fx(1000, null));
    const split = await store.saveTxn(fx(4000, 800, '2026-11-12', { payments: [{ account: '測試卡', amount: 300 }, { account: '另一張卡', amount: 500 }] }));
    await store.addStatementItems('測試卡', close, [item('缺原幣', 215, null, '2026-11-10', null), item('部分卡費', 300, null, '2026-11-12', null)]);
    let { card, stmt, result, snap } = await load();
    const manual = result.itemsOnly.find((i) => i.description === '缺原幣')!;
    expect(result.pool.some((t) => t.id === pending)).toBe(true);
    await store.setItemMatch(manual, [pending]);
    ({ card, stmt, result } = await load());
    expect(statementFxPlan(result.pairs.find((p) => p.txns[0].id === split)!.item, result.pairs.find((p) => p.txns[0].id === split)!.txns, card).changes).toHaveLength(0);
    await store.finishReconcile(stmt, result.pairs.map((p) => ({ item: p.item, txnIds: p.txns.map((t) => t.id) })));
    ({ snap, result } = await load());
    expect(snap.txns.find((t) => t.id === pending)).toMatchObject({ twdAmount: 215, twdStatus: 'final' });
    expect(snap.txns.find((t) => t.id === split)).toMatchObject({ twdAmount: 800, twdStatus: 'estimated' });
    await store.setItemMatch(result.pairs.find((p) => p.txns[0].id === pending)!.item, [NO_MATCH], false);
    expect((await load()).snap.txns.find((t) => t.id === pending)?.twdAmount).toBe(215);
  });
});
