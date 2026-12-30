import { describe, expect, it, vi } from 'vitest';
import {
  accountBalance, addDays, applyLotteryProgress, awaitingResult, blankAsset, blankInvestEvent, blankLottery, canRebate, duplicateLotteries, InvestMoney, investmentCashCandidates, investPortfolio, LocalBackend, LotteryMoney,
  lotteryCashCandidates, lotteryDates, lotteryDefaultStore, lotteryFunds, lotteryProgress, lotteryStats, memoryStorage, prepareLotteryCash, refundAmounts, setLotteryResult, todayKey, type Lottery,
} from '../src';

const today = todayKey(), ago = (n: number) => addDays(today, -n);
const FULL = { principal: 50000, applyFee: 20, noticeFee: 50 }, BACK = { principal: 50000, applyFee: 0, noticeFee: 50 };
const make = (values: Partial<Lottery> = {}): Lottery => ({ ...blankLottery(), asset: 'a', price: 50, accountId: 'bank', appliedDate: ago(9), closeDate: ago(8), chargeDue: ago(7), drawDate: ago(5), refundDue: ago(4), listingDue: ago(2), ...values });

async function setup() {
  const backend = new LocalBackend(memoryStorage());
  const invest = new InvestMoney(backend), money = invest.money, lottery = new LotteryMoney(backend);
  await backend.append('moneyAccounts', [{ id: 'bank', name: '測試銀行', type: '銀行', currency: 'TWD', openingDate: '2020-01-01', openingBalance: 200000 }]);
  await backend.append('moneyBudgets', [{ id: 'budget', name: '投資預算' }]);
  for (const id of ['a', 'b']) await invest.investments.saveAsset({ ...blankAsset, id, symbol: id });
  const add = async (values: Partial<Lottery> = {}) => (await lottery.save(make(values))).id;
  const get = async (id: string) => (await lottery.lotteries.load()).find((l) => l.id === id)!;
  const balance = async () => { const s = await money.load(); return accountBalance(s.accounts[0], s.txns, today); };
  const change = async (id: string, values: Partial<Lottery>) => lottery.save({ ...await get(id), ...values });
  return { backend, invest, money, lottery, add, get, balance, change };
}

describe('股票抽籤進度', () => {
  it('依日期與結果推算進度，直接選進度會補齊需要的日期', () => {
    const l = make({ appliedDate: '' });
    expect(lotteryProgress(l)).toBe('planned');
    for (const progress of ['applied', 'charged', 'won', 'listed', 'lost', 'refunded', 'invalidRefund', 'invalid', 'abandoned', 'chargeFailed', 'planned'] as const) {
      expect(lotteryProgress(applyLotteryProgress(l, progress, today))).toBe(progress);
    }
    expect(applyLotteryProgress(l, 'refunded', today)).toMatchObject({ appliedDate: ago(8), chargedDate: ago(7), resultDate: ago(5), refundedDate: ago(4) });
    expect(awaitingResult(make())).toBe(true);
    expect(awaitingResult(make({ drawDate: addDays(today, 1) }))).toBe(false);
    expect(duplicateLotteries(make({ id: 'x' }), [make({ id: 'y' }), make({ id: 'z', closeDate: ago(1) })], [{ ...blankAsset, id: 'a', symbol: 'a' }]).map((r) => r.id)).toEqual(['y']);
  });

  it('到期才列入扣款；未確認結果、中籤不列退款；放棄與扣款失敗不列扣款', () => {
    const ids = (side: 'charge' | 'refund', rows: Lottery[]) => lotteryCashCandidates(rows, side).map((l) => l.id);
    const rows = [make({ id: 'due' }), make({ id: 'future', chargeDue: addDays(today, 1) }), make({ id: 'planned', appliedDate: '' }), make({ id: 'gone', outcome: 'abandoned', appliedDate: '' }),
      make({ id: 'fail', outcome: 'chargeFailed' }), make({ id: 'lost', outcome: 'lost', chargedDate: ago(7), chargeMoneyId: 'm' }), make({ id: 'won', outcome: 'won', chargedDate: ago(7) })];
    expect(ids('charge', rows)).toEqual(['due', 'won']);
    expect(ids('refund', rows)).toEqual(['lost']);
  });

  it('日曆區分預計與已完成，入帳後交給買進紀錄', () => {
    const labels = (l: Lottery) => lotteryDates([l]).map((row) => `${row.label}:${row.done}`);
    expect(labels(make())).toEqual(['申購截止:true', '已申購:true', '預計扣款:false', '預計開獎:false', '預計退款（未中籤）:false', '預計股票入帳（中籤）:false']);
    expect(labels(make({ outcome: 'won', resultDate: ago(5), chargedDate: ago(7), listedDate: ago(2) }))).toEqual(['申購截止:true', '已申購:true', '已扣款:true', '開獎：中籤:true']);
  });
});

describe('股票抽籤與記帳', () => {
  it('扣款 50,070、退款 50,050 記負數支出，沿用扣款分類與預算，淨費用 20', async () => {
    const { lottery, money, add, get, balance } = await setup();
    const id = await add();
    await money.ensureInvestmentCategories([{ path: '投資 / 股票', kind: '支出', invested: true }]);
    const line = { category: '投資 / 股票', budget: '投資預算' };
    expect((await lottery.generate('charge', [{ id, amounts: FULL }], { date: ago(7), accountId: 'bank', lines: { [`${id}~noticeFee`]: line, [`${id}~principal`]: line } })).error).toBeUndefined();
    expect(await balance()).toBe(149930);
    expect(await get(id)).toMatchObject({ chargedDate: ago(7), chargedPrincipal: 50000, chargePending: false, cashDraft: '' });
    await lottery.save(setLotteryResult(await get(id), 'lost', ago(5)));
    expect(refundAmounts(await get(id))).toEqual(BACK);
    await lottery.generate('refund', [{ id, amounts: BACK }], { date: ago(4), accountId: 'bank' });
    const refund = (await money.load()).txns.find((t) => t.direction === '入')!;
    expect(refund.amount).toBe(50050);
    expect(refund.lines.map((l) => [l.kind, l.amount, l.category, l.budget])).toEqual([['支出', -50000, '投資 / 股票', '投資預算'], ['支出', -50, '投資 / 股票', '投資預算']]);
    expect(await balance()).toBe(199980);
    expect(lotteryStats([await get(id)])).toMatchObject({ joined: 1, lost: 1, rate: 0, fees: { applyFee: 20, noticeFee: 0, total: 20, spent: 20 } });
    await expect(lottery.generate('refund', [{ id, amounts: BACK }], { date: ago(4), accountId: 'bank' })).rejects.toThrow('已有記帳');
  });

  it('中籤確認入帳才建立買進，兩種費用計入成本且不再產生扣款；修改扣款同步買進與記帳', async () => {
    const { invest, lottery, money, add, get, change } = await setup();
    const id = await add();
    await lottery.generate('charge', [{ id, amounts: FULL }], { date: ago(7), accountId: 'bank' });
    await change(id, { outcome: 'won', resultDate: ago(5) });
    expect((await invest.investments.load()).events).toEqual([]);
    await change(id, { listedDate: ago(2) });
    let snap = await invest.investments.load();
    expect(snap.events).toHaveLength(1);
    expect(snap.events[0]).toMatchObject({ kind: 'buy', lotteryId: id, quantity: 1000, price: 50, fee: 70, tradeDate: ago(2) });
    expect(investPortfolio(snap.assets, snap.events).positions.get('a')).toMatchObject({ quantity: 1000, cost: 50070 });
    expect(investmentCashCandidates(snap.events)).toEqual([]);
    expect(canRebate(snap.events[0], snap.assets[0])).toBe(false);
    await expect(invest.saveStandalone(snap.events[0])).rejects.toThrow('股票抽籤');
    await expect(invest.remove(snap.events[0])).rejects.toThrow('股票抽籤');
    expect((await change(id, { chargedPrincipal: 49000 })).error).toBeUndefined();
    snap = await invest.investments.load();
    expect(investPortfolio(snap.assets, snap.events).positions.get('a')?.cost).toBe(49070);
    expect((await money.load()).txns[0]).toMatchObject({ amount: 49070, date: ago(7) });
    await change(id, { chargedNoticeFee: 0 });
    expect((await money.load()).txns[0].lines).toHaveLength(2);
    expect((await change(id, { chargedNoticeFee: 50 })).error).toBeUndefined();
    expect((await money.load()).txns[0]).toMatchObject({ amount: 49070, lines: [{ amount: 49000 }, { amount: 20 }, { amount: 50 }] });
    await change(id, { listedDate: '' });
    expect((await invest.investments.load()).events).toEqual([]);
    expect(lotteryProgress(await get(id))).toBe('won');
    await change(id, { listedDate: ago(1) });
    expect((await invest.investments.load()).events).toMatchObject([{ tradeDate: ago(1) }]);
  });

  it('抽籤同券商預設帶入店家，合併不同券商留空，手動選擇與清空都保留', async () => {
    const { invest, lottery, money, add } = await setup();
    const a = await add({ broker: '甲券商' }), b = await add({ asset: 'b', broker: '乙券商' });
    const rows = await lottery.lotteries.load(), assets = await invest.investments.loadAssets(), snap = await money.load();
    const entry = { id: a, amounts: FULL }, details = { date: ago(7), accountId: 'bank' };
    expect(lotteryDefaultStore(rows)).toBeNull();
    expect(prepareLotteryCash('charge', [entry], rows, assets, details, snap).input.store).toBe('甲券商');
    expect(prepareLotteryCash('charge', [entry, { id: b, amounts: FULL }], rows, assets, details, snap).input.store).toBeNull();
    expect(prepareLotteryCash('charge', [entry], rows, assets, { ...details, store: null }, snap).input.store).toBeNull();
    expect(prepareLotteryCash('charge', [entry], rows, assets, { ...details, store: '另選機構' }, snap).input.store).toBe('另選機構');
    const saved = await lottery.generate('charge', [entry], details);
    expect(saved.error).toBeUndefined();
    expect((await money.load()).txns.find((txn) => txn.id === saved.moneyId)?.store).toBe('甲券商');
  });

  it('合併扣款的退款按各檔各項最新明細帶入原分類及預算，保留未選預算與分類', async () => {
    const { invest, lottery, money, add, get } = await setup();
    const a = await add({ broker: '甲券商' }), b = await add({ asset: 'b', broker: '甲券商' });
    const entries = [{ id: a, amounts: FULL }, { id: b, amounts: FULL }];
    const charge = await lottery.generate('charge', entries, { date: ago(7), accountId: 'bank' });
    expect(charge.error).toBeUndefined();
    const original = (await money.load()).txns.find((txn) => txn.id === charge.moneyId)!;
    await money.ensureInvestmentCategories(['測試 / 甲價款', '測試 / 乙價款', '測試 / 甲通知費'].map((path) => ({ path, kind: '支出' as const, invested: true })));
    const selections = new Map<string, { category: string | null; budget: string | null }>([
      [`${charge.moneyId}~${a}~principal`, { category: '測試 / 甲價款', budget: '投資預算' }],
      [`${charge.moneyId}~${a}~noticeFee`, { category: '測試 / 甲通知費', budget: null }],
      [`${charge.moneyId}~${b}~principal`, { category: '測試 / 乙價款', budget: null }],
      [`${charge.moneyId}~${b}~noticeFee`, { category: null, budget: '投資預算' }],
    ]);
    await lottery.saveFromMoney({ ...original, lines: original.lines.map((line) => ({ ...line, ...selections.get(line.id) })) }, original);
    for (const id of [a, b]) await lottery.save(setLotteryResult(await get(id), 'lost', ago(5)));
    const refunds = [{ id: b, amounts: BACK }, { id: a, amounts: BACK }], details = { date: ago(4), accountId: 'bank' };
    const preview = prepareLotteryCash('refund', refunds, await lottery.lotteries.load(), await invest.investments.loadAssets(), details, await money.load());
    expect(preview.input.store).toBe('甲券商');
    expect(preview.lines.map(({ input, missingChargeLine }) => [input.category, input.budget, missingChargeLine])).toEqual([
      ['測試 / 乙價款', null, false], [null, '投資預算', false], ['測試 / 甲價款', '投資預算', false], ['測試 / 甲通知費', null, false],
    ]);
    const saved = await lottery.generate('refund', refunds, { ...details, store: '手動選擇', lines: { [`${a}~principal`]: { budget: null } } });
    expect(saved.error).toBeUndefined();
    const refund = (await money.load()).txns.find((txn) => txn.id === saved.moneyId)!;
    expect(refund.store).toBe('手動選擇');
    expect(Object.fromEntries(refund.lines.map(({ id, category, budget }) => [id.slice(saved.moneyId.length + 1), [category, budget]]))).toEqual({
      [`${b}~principal`]: ['測試 / 乙價款', null], [`${b}~noticeFee`]: [null, '投資預算'],
      [`${a}~principal`]: ['測試 / 甲價款', null], [`${a}~noticeFee`]: ['測試 / 甲通知費', null],
    });
  });

  it('記帳中斷後重試沿用同一筆，不重複扣款', async () => {
    const { backend, lottery, money, add, get } = await setup();
    const id = await add();
    const original = backend.writeBatch.bind(backend);
    const spy = vi.spyOn(backend, 'writeBatch').mockImplementation(async (writes) => {
      if (writes.some((write) => write.table === 'moneyTransactions')) throw new Error('網路中斷');
      return original(writes);
    });
    const { moneyId, error } = await lottery.generate('charge', [{ id, amounts: FULL }], { date: ago(7), accountId: 'bank', time: '09:30', store: '測試券商' });
    expect(error).toBe('網路中斷');
    expect(await get(id)).toMatchObject({ chargePending: true, chargeMoneyId: moneyId });
    spy.mockRestore();
    await lottery.retry(moneyId, 'charge');
    await lottery.retry(moneyId, 'charge');
    const { txns } = await money.load();
    expect(txns).toHaveLength(1);
    expect(txns[0]).toMatchObject({ id: moneyId, amount: 50070, store: '測試券商', dateOnly: false });
    expect(await get(id)).toMatchObject({ chargePending: false, cashDraft: '' });
  });

  it('合併記帳刪除其中一檔只移除該檔明細並重算合計，買進一併刪除', async () => {
    const { invest, lottery, money, add, get, change } = await setup();
    const a = await add(), b = await add({ asset: 'b', price: 30 });
    const small = { principal: 30000, applyFee: 20, noticeFee: 50 };
    await lottery.generate('charge', [{ id: a, amounts: FULL }, { id: b, amounts: small }], { date: ago(7), accountId: 'bank' });
    expect((await money.load()).txns[0]).toMatchObject({ amount: 80140, note: 'A, B 股票抽籤扣款' });
    await expect(change(a, { chargedDate: ago(6) })).rejects.toThrow('合併成一筆記帳');
    await change(a, { outcome: 'won', resultDate: ago(5), listedDate: ago(2) });
    await lottery.remove(a);
    expect((await money.load()).txns[0]).toMatchObject({ amount: 30070, note: 'B 股票抽籤扣款' });
    expect((await invest.investments.load()).events).toEqual([]);
    expect(await get(a)).toBeUndefined();
    await lottery.cancel(b, 'charge');
    expect((await money.load()).txns).toEqual([]);
    expect(lotteryCashCandidates([await get(b)], 'charge')).toHaveLength(1);
  });

  it('從記帳修改會同步抽籤，刪除後恢復待產生並保留實際資料', async () => {
    const { lottery, money, add, get } = await setup();
    const id = await add();
    await lottery.generate('charge', [{ id, amounts: FULL }], { date: ago(7), accountId: 'bank' });
    let [txn] = (await money.load()).txns;
    const lines = txn.lines.map((l, i) => i === 2 ? { ...l, amount: 60 } : l);
    await lottery.saveFromMoney({ ...txn, amount: 50080, lines }, txn);
    expect(await get(id)).toMatchObject({ chargedNoticeFee: 60, chargedPrincipal: 50000 });
    [txn] = (await money.load()).txns;
    await expect(lottery.saveFromMoney({ ...txn, amount: 50090, lines: [...txn.lines, { kind: '支出', amount: 10, category: '投資 / 股票' }] }, txn)).rejects.toThrow('保留原本的明細');
    await lottery.deleteFromMoney(txn);
    expect(await get(id)).toMatchObject({ chargeMoneyId: '', chargedDate: ago(7), chargedNoticeFee: 60 });
    expect(lotteryProgress(await get(id))).toBe('charged');
  });

  it('連到既有記帳不改原資料，退款沿用其分類；解除及刪除只移除連結，一般投資不可再連', async () => {
    const { invest, lottery, money, add, get } = await setup();
    await money.ensureInvestmentCategories([{ path: '自訂 / 抽籤', kind: '支出', invested: true }]);
    const moneyId = await money.saveTxn({ time: new Date(`${ago(7)}T00:00:00`).getTime(), dateOnly: true, direction: '出', account: '測試銀行', amount: 50070, paidBy: null, currency: null, toAccount: null, toAmount: null,
      store: null, branch: null, statementText: null, note: '手動', tagIds: [], lines: [{ kind: '支出', amount: 50070, category: '自訂 / 抽籤', budget: '投資預算' }] });
    const id = await add({ outcome: 'lost', resultDate: ago(5) });
    await lottery.link('charge', [{ id, amounts: FULL }], moneyId);
    expect(await get(id)).toMatchObject({ chargeMoneyMode: 'linked', chargePending: false, chargedDate: ago(7) });
    await expect(invest.link({ ...blankInvestEvent('buy', ago(7)), asset: 'a' }, moneyId)).rejects.toThrow('股票抽籤');
    const ledger = await money.load();
    const preview = prepareLotteryCash('refund', [{ id, amounts: BACK }], await lottery.lotteries.load(), await invest.investments.loadAssets(), { date: ago(4), accountId: 'bank' }, ledger);
    expect(preview.input.lines.map((l) => [l.category, l.budget])).toEqual([['自訂 / 抽籤', '投資預算'], ['自訂 / 抽籤', '投資預算']]);
    await lottery.remove(id);
    expect((await money.load()).txns).toMatchObject([{ id: moneyId, investmentId: null, note: '手動', amount: 50070 }]);
  });

  it('不合格與扣款失敗不計中籤率，費用照實際；途中資金依目前狀態', () => {
    const rows = [make({ id: '1', chargedDate: ago(7), outcome: 'won', resultDate: ago(5) }), make({ id: '2', chargedDate: ago(7), outcome: 'lost', resultDate: ago(5) }),
      make({ id: '3', chargedDate: ago(7), outcome: 'invalid', refundedDate: ago(4) }), make({ id: '4', outcome: 'chargeFailed' }), make({ id: '5', chargedDate: ago(7) }), make({ id: '6' }), make({ id: '7', appliedDate: '' })];
    expect(lotteryStats(rows)).toMatchObject({ planned: 1, joined: 4, won: 1, lost: 1, waiting: 2, invalid: 1, chargeFailed: 1, rate: 0.5,
      fees: { applyFee: 80, noticeFee: 150, won: 70, spent: 90, waiting: 70 }, wonPrincipal: 50000, wonCost: 50070 });
    expect(lotteryFunds(rows)).toEqual({ applied: { count: 1, amount: 50070 }, charged: { count: 1, amount: 50070 }, refund: { count: 1, amount: 50050 }, listing: { count: 1, amount: 50070 } });
    expect(lotteryStats(rows, '2000').joined).toBe(0);
  });

  it('資料不完整或前後矛盾時拒絕；過期畫面不能覆蓋新資料', async () => {
    const { lottery, add, get, change } = await setup();
    await expect(add({ asset: '' })).rejects.toThrow('股票標的');
    await expect(add({ outcome: 'won', resultDate: addDays(today, 1) })).rejects.toThrow('不能晚於今天');
    await expect(add({ outcome: 'won', refundedDate: ago(1) })).rejects.toThrow('可以登記退款');
    const id = await add({ price: null });
    const old = await get(id);
    await new Promise((resolve) => setTimeout(resolve, 3));
    await change(id, { price: 50 });
    await expect(lottery.save({ ...old, note: '舊畫面' })).rejects.toThrow('已變更');
    await lottery.generate('charge', [{ id, amounts: FULL }], { date: ago(7), accountId: 'bank' });
    await expect(change(id, { chargedDate: '' })).rejects.toThrow('先取消');
  });
});
