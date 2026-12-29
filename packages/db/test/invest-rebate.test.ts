import { describe, expect, it } from 'vitest';
import {
  defaultCashAccount,
  accountBalance, allocateRebate, blankAsset, blankInvestEvent, INVESTMENT_CATEGORY_FIELDS, investmentCashCandidates, InvestMoney, investPortfolio, investRealizedResults,
  loadBrokerSettings, LocalBackend, memoryStorage, OrganizationDirectoryStore, prepareInvestmentCashBatch, rebateCandidates, rebateEstimate, rebateRate, saveBrokerSettings,
  InvestStore, type Account, type BrokerSettings, type InvestAsset, type InvestEvent, type InvestKind,
} from '../src';

const end = '2020-12-31';
const stock: InvestAsset = { ...blankAsset, id: 'stock', symbol: 'TEST', name: '測試股票', account: '測試券商' };
const other: InvestAsset = { ...stock, id: 'other', symbol: 'TEST2' };
const event = (values: Partial<InvestEvent>): InvestEvent => ({ ...blankInvestEvent('buy', '2020-07-01'), asset: stock.id, ...values });
const rebate = (sourceEvent: string, cashAmount: number, values: Partial<InvestEvent> = {}) =>
  event({ kind: 'rebate', tradeDate: '', sourceEvent, cashAmount, cashDate: '2020-09-05', ...values });
const buy = event({ id: 'buy', quantity: 10, price: 100, fee: 20 });
const sale = event({ id: 'sale', kind: 'sell', quantity: 10, price: 154, fee: 20, tradeDate: '2020-08-01' });

async function setup() {
  const backend = new LocalBackend(memoryStorage());
  const bridge = new InvestMoney(backend);
  await backend.append('moneyAccounts', [{ id: 'bank', name: '測試銀行', type: '銀行', currency: 'TWD', openingDate: '2020-01-01', openingBalance: 1000 }]);
  await bridge.investments.saveAsset(stock);
  await bridge.investments.saveAsset(other);
  for (const row of [buy, sale, event({ id: 'buy2', asset: other.id, quantity: 1, price: 100, fee: 30 })]) await bridge.investments.saveEvent(row);
  return { backend, bridge, store: bridge.investments };
}

describe('股票手續費折讓', () => {
  it('金額與比例互相試算，台幣取整元，不超過尚未折讓的手續費', () => {
    expect(rebateRate(16, 20)).toBe(80);
    expect(rebateEstimate(20, 72, 'TWD')).toBe(14);
    expect(rebateEstimate(20.5, 72, 'USD')).toBe(14.76);
    expect(rebateEstimate(20, 72, 'TWD', 5)).toBe(5);
    expect(rebateEstimate(20, null, 'TWD')).toBeNull();
    expect(rebateEstimate(null, 72, 'TWD')).toBeNull();
  });

  it('依原手續費比例分配，尾差補齊後合計等於總額', () => {
    expect(allocateRebate(100, [1, 1, 1], 'TWD')).toEqual([34, 33, 33]);
    expect(allocateRebate(50, [20, 80], 'TWD')).toEqual([10, 40]);
    expect(allocateRebate(0.1, [1, 2], 'USD').reduce((a, b) => a + b, 0)).toBeCloseTo(0.1, 10);
    expect(allocateRebate(10, [0, 0], 'TWD')).toEqual([0, 0]);
  });

  it('候選列同券商不同標的，依扣款／入帳日篩選，未填用成交日，已勾選的保留', () => {
    const usd: InvestAsset = { ...stock, id: 'usd', symbol: 'US', currency: 'USD' };
    const outside: InvestAsset = { ...stock, id: 'outside', account: '別家券商' };
    const fund: InvestAsset = { ...stock, id: 'fund', kind: 'fund' };
    const assets = [stock, other, usd, outside, fund];
    const day = '2020-07-03';
    const at = (id: string, asset: string, values: Partial<InvestEvent> = {}) => event({ id, asset, fee: 20, cashDate: day, ...values });
    const source = at('source', stock.id);
    const rows = [source, at('cross', other.id), at('undated', other.id, { cashDate: '', tradeDate: day }), at('later', other.id, { cashDate: '2020-07-06' }),
      at('usd', usd.id, { fx: 30 }), at('outside', outside.id), at('fund', fund.id), at('free', other.id, { fee: 0 }),
      at('done', other.id), rebate('done', 20, { id: 'r', asset: other.id })];
    const ids = (currency: string, from = day, to = day, keep: string[] = [], list = assets) =>
      rebateCandidates(list, rows, source, currency, from, to, keep).map((line) => line.event.id).sort();
    expect(ids('TWD')).toEqual(['cross', 'source', 'undated', 'usd']);
    expect(rebateCandidates(assets, rows, source, 'TWD', day, day).find((line) => line.event.id === 'usd')?.fee).toBe(600);
    expect(ids('USD')).toEqual(['source', 'usd']);
    expect(ids('TWD', day, '2020-07-06')).toContain('later');
    expect(ids('TWD', '2020-08-01', '2020-08-01', ['cross'])).toEqual(['cross', 'source']);
    expect(ids('TWD', day, day, [], assets.map((a) => ({ ...a, account: '' })))).toEqual(['source']);
  });

  it('全部賣出後收到買進折讓，獲利由 500 增為 516；入帳日前不計入', () => {
    const rows = [buy, sale];
    expect(investPortfolio([stock], rows, end).gains.get('sale')?.twd).toBe(500);
    const refunded = [...rows, rebate('buy', 16, { id: 'r1' })];
    expect(investPortfolio([stock], refunded, end).gains.get('sale')).toEqual({ native: 516, twd: 516 });
    expect(investPortfolio([stock], refunded, '2020-09-04').gains.get('sale')?.twd).toBe(500);
    expect(investRealizedResults([stock], refunded, end)[0].saleGain).toBe(516);
    const both = [...refunded, rebate('sale', 10, { id: 'r2' })];
    expect(investPortfolio([stock], both, end).gains.get('sale')?.twd).toBe(526);
    expect(investPortfolio([stock], [...rows, rebate('buy', 16, { id: 'r1', removePending: true })], end).gains.get('sale')?.twd).toBe(500);
  });

  it('部分賣出時，持有成本與已實現損益都依移動平均重算；外幣沿用原交易匯率', () => {
    const half = { ...sale, quantity: 5 };
    const result = investPortfolio([stock], [buy, half, rebate('buy', 10, { id: 'r' })], end);
    expect(result.positions.get(stock.id)).toMatchObject({ quantity: 5, cost: 505, twdCost: 505 });
    expect(result.gains.get('sale')?.twd).toBe(245);
    const usd = { ...stock, currency: 'USD' };
    const usdBuy = { ...buy, cashCurrency: 'USD', fx: 30 };
    expect(investPortfolio([usd], [usdBuy, rebate('buy', 300, { id: 'r' })], end).positions.get(stock.id)).toMatchObject({ cost: 1010, twdCost: 30300 });
  });

  it('同筆可多次折讓，累計不能超過原手續費；整批檢查失敗時一筆都不存', async () => {
    const { store } = await setup();
    await store.addRebates([rebate('buy', 12), rebate('sale', 5)]);
    await store.addRebates([rebate('buy', 8)]);
    await expect(store.addRebates([rebate('sale', 5), rebate('buy', 1)])).rejects.toThrow('累計折讓不能超過原手續費');
    await expect(store.addRebates([rebate('buy2', 5)])).rejects.toThrow('更換標的');
    const { events } = await store.load();
    expect(events.filter((row) => row.kind === 'rebate').map((row) => row.cashAmount)).toEqual([12, 5, 8]);
    await expect(store.saveEvent({ ...buy, fee: 15 })).rejects.toThrow('累計折讓不能超過原手續費');
    await expect(store.saveEvent({ ...buy, asset: other.id })).rejects.toThrow('先刪除折讓');
    await store.saveEvent({ ...buy, note: '只改備註' });
  });

  it('有折讓的原交易不能先刪除，刪掉折讓後即可刪除', async () => {
    const { bridge, store } = await setup();
    const [id] = await store.addRebates([rebate('buy', 12)]);
    await expect(bridge.remove(buy)).rejects.toThrow('請先刪除折讓');
    await bridge.remove((await store.load()).events.find((row) => row.id === id)!);
    await bridge.remove(buy);
    expect((await store.load()).events.map((row) => row.id)).toEqual(['sale', 'buy2']);
  });

  it('同次入帳合成一筆收入，各標的一筆明細；中斷後重試沿用分類，不重複入帳', async () => {
    const { backend, bridge, store } = await setup();
    await bridge.money.ensureCategories(['投資收入 / 投資手續費折抵 / 股票折讓'], '收入');
    const ids = [...await store.addRebates([rebate('buy', 12), rebate('sale', 5)]), ...await store.addRebates([rebate('buy2', 20, { asset: other.id })])];
    const { events, assets } = await store.load();
    const rows = investmentCashCandidates(events).filter((row) => row.kind === 'rebate');
    expect(rows.map((row) => row.id)).toEqual(ids);
    expect(() => prepareInvestmentCashBatch([rows[0], { ...buy, cashAmount: 1020 }], assets, '2020-09-05', '測試銀行', 'TWD')).toThrow('都勾選');
    const preview = prepareInvestmentCashBatch(rows, assets, '2020-09-05', '測試銀行', 'TWD', {}, [], await bridge.money.load());
    expect(preview.input).toMatchObject({ direction: '入', amount: 37 });
    expect(preview.input.lines.map((line) => [line.note, line.amount, line.category])).toEqual([
      ['股票TEST 手續費折讓', 17, '投資收入 / 投資手續費折抵'], ['股票TEST2 手續費折讓', 20, '投資收入 / 投資手續費折抵'],
    ]);
    const write = backend.writeBatch.bind(backend);
    let fail = true;
    backend.writeBatch = async (writes) => {
      if (fail && writes.some((item) => item.table === 'moneyTransactions')) { fail = false; throw new Error('網路暫時中斷'); }
      await write(writes);
    };
    const chosen = '投資收入 / 投資手續費折抵 / 股票折讓';
    await expect(bridge.generateCashBatch(ids, '2020-09-05', '測試銀行', {}, { lineCategories: { [preview.lineKeys[0]]: chosen } })).rejects.toThrow('中斷');
    const moneyId = (await store.load()).events.find((row) => row.id === ids[0])!.moneyId;
    await bridge.retryCashBatch(moneyId);
    const ledger = await bridge.money.load();
    expect(ledger.txns).toHaveLength(1);
    expect(ledger.txns[0].lines.map((line) => [line.amount, line.category])).toEqual([[17, chosen], [20, '投資收入 / 投資手續費折抵']]);
    expect(accountBalance(ledger.accounts[0], ledger.txns)).toBe(1037);
    const saved = (await store.load()).events;
    expect(investmentCashCandidates(saved).some((row) => row.kind === 'rebate')).toBe(false);
    await expect(bridge.generate({ ...saved.find((row) => row.id === ids[0])!, cashAmount: 10 })).rejects.toThrow('先取消產生的記帳');
    await bridge.cancelCashBatch(moneyId);
    expect((await bridge.money.load()).txns).toHaveLength(0);
  });

  it('單筆產生的記帳與折讓同步修改；從記帳改成超過手續費時兩邊都不變', async () => {
    const { bridge, store } = await setup();
    const [id] = await store.addRebates([rebate('buy', 12)]);
    await bridge.generateCashBatch([id], '2020-09-05', '測試銀行');
    const row = () => store.load().then((snap) => snap.events.find((item) => item.id === id)!);
    expect((await bridge.generate({ ...await row(), cashAmount: 15 })).error).toBeUndefined();
    const [txn] = (await bridge.money.load()).txns;
    expect(txn).toMatchObject({ amount: 15, direction: '入' });
    const change = (amount: number) => bridge.saveFromMoney({ ...txn, amount, lines: [{ ...txn.lines[0], amount }] }, txn);
    await expect(change(25)).rejects.toThrow('累計折讓不能超過');
    expect((await bridge.money.load()).txns[0].amount).toBe(15);
    await change(18);
    expect((await row()).cashAmount).toBe(18);
  });

  it('多筆折讓可連到既有收入，不改原記帳', async () => {
    const { bridge, store } = await setup();
    const category = INVESTMENT_CATEGORY_FIELDS.find(({ key }) => key === 'stockRebateCategoryId')!.fallback;
    await bridge.money.ensureCategories([category], '收入');
    const ids = await store.addRebates([rebate('buy', 12), rebate('sale', 5)]);
    const preview = prepareInvestmentCashBatch((await store.load()).events.filter((row) => ids.includes(row.id)), [stock], '2020-09-05', '測試銀行', 'TWD');
    const moneyId = await bridge.money.saveTxn({ ...preview.input, investmentId: undefined, investmentGenerated: undefined, investmentDeferred: undefined });
    await bridge.linkCashBatch(ids, moneyId, '2020-09-05');
    const linked = (await store.load()).events.filter((row) => ids.includes(row.id));
    expect(linked.every((row) => row.moneyId === moneyId && row.moneyMode === 'linked' && !row.pending)).toBe(true);
    expect((await bridge.money.load()).txns[0].amount).toBe(17);
  });
});

describe('券商設定', () => {
  it('存在機構資料，只改有帶入的欄位；改名後保留，手填券商會補建', async () => {
    const backend = new LocalBackend(memoryStorage());
    await backend.append('hubOrganizations', [{ id: 'org', name: '測試券商', kind: '證券', note: '保留' }]);
    await saveBrokerSettings(backend, [{ name: '測試券商', accountId: 'bank', rebateRate: 72 }, { name: '手填券商', accountId: '', rebateRate: 50 }]);
    await saveBrokerSettings(backend, [{ name: '測試券商', rebateRate: null }]);
    await expect(saveBrokerSettings(backend, [{ name: '測試券商', rebateRate: 101 }])).rejects.toThrow('0 到 100');
    const directory = new OrganizationDirectoryStore(backend);
    const original = (await directory.load()).find((row) => row.id === 'org')!;
    await directory.save({ ...original, name: '新券商' }, original);
    expect(await loadBrokerSettings(backend)).toEqual([
      { name: '新券商', kind: '證券', archived: false, accountId: 'bank', rebateRate: null },
      { name: '手填券商', kind: '證券', archived: false, accountId: '', rebateRate: 50 },
    ]);
    expect((await backend.read('hubOrganizations'))[0].values.note).toBe('保留');
  });
});

describe('新增交易自動帶入帳戶', () => {
  const account = (id: string, archived = false) => ({ id, name: id, archived }) as unknown as Account;
  const accounts = [account('broker'), account('bank'), account('old', true)];
  const brokers: BrokerSettings[] = [{ name: '測試券商', kind: '證券', archived: false, accountId: 'broker', rebateRate: null }];
  const pick = (values: Partial<InvestAsset>, kind: InvestKind) => defaultCashAccount({ ...blankAsset, id: 'a', symbol: 'A', account: '測試券商', ...values }, kind, brokers, accounts)?.id;

  it('股利先用標的指定帳戶，其次券商預設，皆無則不帶入；買賣不受標的設定影響', () => {
    expect(pick({ dividendAccountId: 'bank' }, 'dividend')).toBe('bank');
    expect(pick({}, 'dividend')).toBe('broker');
    expect(pick({ account: '其他券商' }, 'dividend')).toBeUndefined();
    expect(pick({ dividendAccountId: 'bank' }, 'buy')).toBe('broker');
    expect(pick({ dividendAccountId: 'bank' }, 'sell')).toBe('broker');
  });

  it('基金配息同樣適用；指定帳戶停用或已刪除時改用券商預設', () => {
    expect(pick({ kind: 'fund', dividendAccountId: 'bank' }, 'dividend')).toBe('bank');
    expect(pick({ kind: 'fund' }, 'dividend')).toBe('broker');
    expect(pick({ kind: 'fund' }, 'buy')).toBeUndefined();
    expect(pick({ dividendAccountId: 'old' }, 'dividend')).toBe('broker');
    expect(pick({ dividendAccountId: 'gone' }, 'dividend')).toBe('broker');
  });

  it('標的儲存後保留股利入帳帳戶', async () => {
    const store = new InvestStore(new LocalBackend(memoryStorage()));
    await store.saveAsset({ ...blankAsset, symbol: '0050', dividendAccountId: 'bank' });
    expect((await store.load()).assets[0].dividendAccountId).toBe('bank');
  });
});
