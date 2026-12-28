import { describe, expect, it, vi } from 'vitest';
import {
  accountBalance, blankAsset, blankInvestEvent, dividendEligibility, dividendEstimate, impliedInvestPrice,
  INVESTMENT_CATEGORY_FIELDS, InvestMoney, investmentCashCandidates, investmentCashInput, investmentCategoryChoices, investCategory, investPortfolio, investPurchaseAmounts, investRealizedResults, LocalBackend, memoryStorage, monthStats,
  investPolicyCashEstimate, investUnitAmount, prepareInvestmentCashBatch, startOfDay, toHHmm, type InvestAsset, type InvestEvent,
} from '../src';

const date = '2020-07-01';
const end = '2020-12-31';
const stock: InvestAsset = { ...blankAsset, id: 'stock', symbol: 'TEST', name: '測試股票' };
const fund: InvestAsset = { ...blankAsset, id: 'fund', symbol: 'FUND-A', kind: 'fund' };
const target: InvestAsset = { ...fund, id: 'target', symbol: 'FUND-B' };
const event = (values: Partial<InvestEvent>): InvestEvent => ({ ...blankInvestEvent('buy', date), id: 'evt', asset: stock.id, ...values });

describe('投資已實現收益統計', () => {
  it('同一標的不同券商分開，含已賣完標的，以交易匯率累計損益與實收配息', () => {
    const first = { ...stock, account: '測試券商甲' };
    const second = { ...stock, id: 'second', account: '測試券商乙' };
    const usd = { ...fund, currency: 'USD', account: '測試基金帳戶' };
    const rows = [
      event({ id: 'buy-a', quantity: 10, price: 100 }),
      event({ id: 'sale-a', kind: 'sell', quantity: 10, price: 120, fee: 10, tradeDate: '2020-08-01' }),
      event({ id: 'div-a', kind: 'dividend', cashAmount: 50, cashDate: '2020-09-01' }),
      event({ id: 'buy-b', asset: second.id, quantity: 5, price: 100 }),
      event({ id: 'sale-b', asset: second.id, kind: 'sell', quantity: 5, price: 80, tradeDate: '2020-08-01' }),
      event({ id: 'div-b', asset: second.id, kind: 'dividend', cashAmount: 30, cashDate: '2020-09-01' }),
      event({ id: 'buy-usd', asset: usd.id, quantity: 2, price: 100, cashCurrency: 'USD', cashAmount: 200, fx: 30 }),
      event({ id: 'sale-usd', asset: usd.id, kind: 'redeem', quantity: 2, price: 110, cashCurrency: 'USD', cashAmount: 220, fx: 32, tradeDate: '2020-08-01' }),
      event({ id: 'div-usd', asset: usd.id, kind: 'dividend', cashCurrency: 'USD', cashAmount: 5, cashDate: '2020-09-01', fx: 32 }),
      event({ id: 'future-div', kind: 'dividend', cashAmount: 999, cashDate: '2021-01-01' }),
      event({ id: 'removed-div', kind: 'dividend', cashAmount: 999, cashDate: '2020-09-01', removePending: true }),
      event({ id: 'future-sale', kind: 'sell', quantity: 1, price: 999, tradeDate: '2021-01-01' }),
    ];
    const results = investRealizedResults([first, second, usd], rows, end);
    expect(results.map(({ asset, saleGain, dividend, total }) => [asset.id, saleGain, dividend, total])).toEqual([
      [usd.id, 1040, 160, 1200], [first.id, 190, 50, 240], [second.id, -100, 30, -70],
    ]);
    expect(results[1].events.map(({ id }) => id)).toEqual(['div-a', 'sale-a']);
  });

  it('缺原始成本、實收金額、交易匯率或發放日時保留已知收益，總額標記為待補', () => {
    const usd = { ...stock, currency: 'USD' };
    const rows = [
      event({ id: 'sale', kind: 'sell', quantity: 1, price: 20, cashCurrency: 'USD', fx: 30 }),
      event({ id: 'confirmed', kind: 'dividend', cashAmount: 2, cashCurrency: 'USD', fx: 30, cashDate: date }),
      event({ id: 'no-fx', kind: 'dividend', cashAmount: 2, cashCurrency: 'USD', cashDate: date }),
      event({ id: 'other-currency', kind: 'dividend', cashAmount: 2, cashCurrency: 'EUR', fx: 30, cashDate: date }),
      event({ id: 'estimated', kind: 'dividend', originalAmount: 2, fx: 30, cashDate: date }),
      event({ id: 'no-date', kind: 'dividend', cashAmount: 2, cashCurrency: 'TWD' }),
    ];
    expect(investRealizedResults([usd], rows, end)[0]).toMatchObject({ saleGain: 0, dividend: 60, saleMissing: 1, dividendMissing: 4, total: null });
  });
});

async function setup() {
  const backend = new LocalBackend(memoryStorage());
  const bridge = new InvestMoney(backend);
  await backend.append('moneyAccounts', [{
    id: 'bank', name: '測試銀行', type: '銀行', currency: 'TWD', openingDate: '2020-01-01', openingBalance: 2000,
  }]);
  await bridge.investments.saveAsset(stock);
  return { backend, bridge, store: bridge.investments };
}

describe('投資 APP', () => {
  it('產生記帳清單依扣款／入帳日排序（未填用交易日），排除實扣金額明確為 0 的紀錄', () => {
    const rows = [
      event({ id: 'late', tradeDate: '2020-07-05', cashDate: '2020-07-20', cashAmount: 100 }),
      event({ id: 'zero', tradeDate: '2020-07-01', cashDate: '2020-07-02', cashAmount: 0 }),
      event({ id: 'noCash', tradeDate: '2020-07-10', cashAmount: null }),
      event({ id: 'early', tradeDate: '2020-07-08', cashDate: '2020-07-03', cashAmount: 50 }),
      event({ id: 'sameDay', tradeDate: '2020-07-01', cashDate: '2020-07-20', cashAmount: 30 }),
      event({ id: 'linked', cashDate: '2020-07-01', cashAmount: 10, moneyId: 'm1' }),
      event({ id: 'swZero', kind: 'switch', tradeDate: '2020-07-01', externalFee: 0 }),
    ];
    expect(investmentCashCandidates(rows).map((row) => row.id)).toEqual(['early', 'noCash', 'late', 'sameDay']);
  });

  it('補齊較早的買進時重算；移動平均成本含買進費用，賣出費用不重算持有單價', () => {
    const sale = event({ id: 'sell', kind: 'sell', tradeDate: '2020-08-01', quantity: 1, price: 130, fee: 4, tax: 1 });
    expect(investPortfolio([stock], [sale], end).shortages.has(sale.id)).toBe(true);
    const buy = event({ quantity: 10, price: 100, fee: 20 });
    const p = investPortfolio([stock], [sale, buy], end);
    expect(p.positions.get(stock.id)).toMatchObject({ quantity: 9, cost: 918, twdCost: 918, incomplete: false });
    expect(p.gains.get('sell')).toEqual({ native: 23, twd: 23 });
  });

  it('換出和換入可用不同日期，延續原成本，只加外扣費用', () => {
    const buy = event({ id: 'buy', asset: fund.id, quantity: 10, price: 100, cashAmount: 1000 });
    const sw = event({
      kind: 'switch', asset: fund.id, tradeDate: '2020-07-09', quantity: 5, secondAsset: target.id,
      secondDate: '2020-07-11', secondQuantity: 3, fee: 10, externalFee: 2,
    });
    const before = investPortfolio([fund, target], [buy, sw], '2020-07-10');
    expect(before.positions.get(fund.id)).toMatchObject({ quantity: 5, cost: 500 });
    expect(before.positions.get(target.id)?.quantity).toBe(0);
    const after = investPortfolio([fund, target], [buy, sw], end);
    expect(after.positions.get(target.id)).toMatchObject({ quantity: 3, cost: 502, twdCost: 502 });
    expect(after.gains.size).toBe(0);
  });

  it('基金實扣與單位為準，保留原匯率並推算淨值', () => {
    const usdFund = { ...fund, currency: 'USD' };
    const buy = event({ asset: fund.id, quantity: 12, cashAmount: 4000, fx: 32, tradeDate: '', cashDate: date });
    expect(impliedInvestPrice(buy, usdFund)).toBeCloseTo(10.4167, 4);
    expect(investPortfolio([usdFund], [buy], end).positions.get(fund.id)).toMatchObject({ quantity: 12, cost: 125, twdCost: 4000 });
  });

  it('分開試算換出及換入金額，保留原幣精度和未確認的一側', () => {
    expect(investUnitAmount(0.025, 12.5)).toBe(0.3125);
    expect(investUnitAmount(0.2, 0.1)).toBe(0.02);
    expect(investUnitAmount(null, 0.1)).toBeNull();
  });

  it('保單試算採用手填原幣金額及已知費用，且不蓋掉手填實扣', () => {
    const policy: InvestAsset = { ...fund, kind: 'policy', currency: 'USD' };
    const premium = event({ asset: policy.id, kind: 'premium', quantity: 2, price: 50, originalAmount: 99,
      fee: 1, fx: 32, cashDate: date, cashAccount: '測試銀行', cashAmount: 3201 });
    expect(investPolicyCashEstimate(premium, policy)).toBe(3200);
    expect(investmentCashInput(premium, policy).amount).toBe(3201);
    expect(investPolicyCashEstimate({ ...premium, kind: 'redeem', tax: 2 }, policy)).toBe(3072);
    expect(investPolicyCashEstimate({ ...premium, fx: null }, policy)).toBeNull();
    expect(investPolicyCashEstimate({ ...premium, kind: 'insuranceCost' }, policy)).toBeNull();
  });

  it('換入匯率不能把其他外幣的外扣費用換算成台幣', () => {
    const usdTarget = { ...target, currency: 'USD' };
    const buy = event({ id: 'buy', asset: fund.id, quantity: 10, price: 100 });
    const sw = event({ kind: 'switch', asset: fund.id, tradeDate: '2020-07-09', quantity: 5,
      secondAsset: usdTarget.id, secondDate: '2020-07-11', secondQuantity: 3, fx: 32, fxSource: 'reference', externalFee: 2 });
    const position = (cashCurrency: string) => investPortfolio([fund, usdTarget], [buy, { ...sw, cashCurrency }], end).positions.get(target.id);
    expect(position('EUR')?.twdCost).toBeNull();
    expect(position('USD')?.twdCost).toBe(564);
    expect(position('TWD')?.twdCost).toBe(502);
  });

  it('股票未填原幣金額時用股數與成交價試算，同幣別扣款含手續費', () => {
    const buy = event({ quantity: 43, price: 91.93, fee: 1 });
    expect(investPurchaseAmounts(buy, stock)).toMatchObject({ stockAmount: 3953, suggestedCash: 3954, fx: 1 });
    const usdStock = { ...stock, currency: 'USD' };
    const usdBuy = event({ quantity: 2, price: 50, fee: 1, fx: 32, cashCurrency: 'USD' });
    expect(investPurchaseAmounts(usdBuy, usdStock)).toMatchObject({ stockAmount: 100, suggestedCash: 101, estimatedTwd: 3232 });
  });

  it('股票手動成交金額與試算不同時可保留，連動記帳使用手動金額', async () => {
    const { backend, bridge, store } = await setup();
    const usdStock = { ...stock, currency: 'USD' };
    await store.saveAsset(usdStock);
    await backend.append('moneyAccounts', [{ id: 'usd', name: '外幣帳戶', type: '銀行', currency: 'USD' }]);
    const draft = event({ id: '', quantity: 2, price: 25, originalAmount: 49.99, fee: 1,
      cashCurrency: 'USD', cashAccount: '外幣帳戶', cashDate: date, fx: 32 });
    expect(investPurchaseAmounts(draft, usdStock)).toMatchObject({ stockAmount: 50, suggestedCash: 50.99 });
    const result = await bridge.generate(draft);
    expect(result.error).toBeUndefined();
    const [{ events, assets }, ledger] = await Promise.all([store.load(), bridge.money.load()]);
    expect(events.find((row) => row.id === result.id)).toMatchObject({ originalAmount: 49.99, quantity: 2, price: 25 });
    expect(ledger.txns.find((row) => row.investmentId === result.id)).toMatchObject({ amount: 50.99,
      lines: [expect.objectContaining({ amount: 49.99 }), expect.objectContaining({ amount: 1 })] });
    expect(investPortfolio(assets, events, end).positions.get(stock.id)?.cost).toBeCloseTo(50.99);
  });

  it('台幣實扣回推股票匯率時依費用幣別計算，記帳分列費用', () => {
    const usdStock = { ...stock, currency: 'USD' };
    const buy = event({ quantity: 2, price: 50, cashAmount: 3250, fee: 50, feeCurrency: 'TWD',
      cashDate: date, cashAccount: '測試銀行' });
    const rate = investPurchaseAmounts(buy, usdStock);
    expect(rate).toMatchObject({ stockAmount: 100, suggestedCash: null, inferredFx: 32, estimatedTwd: null });
    expect(investPurchaseAmounts({ ...buy, fee: 1, feeCurrency: 'USD' }, usdStock).inferredFx).toBeCloseTo(3250 / 101, 9);
    const ledger = investmentCashInput({ ...buy, fx: rate.inferredFx, fxSource: 'inferred' }, usdStock);
    expect(ledger.amount).toBe(3250);
    expect(ledger.lines.map((line) => line.amount)).toEqual([3200, 50]);
    expect(investPurchaseAmounts({ ...buy, fx: 33, fxSource: 'reference' }, usdStock))
      .toMatchObject({ fx: 33, inferredFx: null, estimatedTwd: 3350 });
  });

  it('基金優先依實扣推算淨值；只有公告淨值時可回推匯率，缺值時保留空白', () => {
    const buy = event({ asset: fund.id, quantity: 195.2, price: 15.36, cashAmount: 3000 });
    expect(impliedInvestPrice(buy, fund)).toBeCloseTo(3000 / 195.2, 8);
    const usdFund = { ...fund, currency: 'USD' };
    const usdBuy = event({ asset: fund.id, quantity: 5.325, cashAmount: 3000 });
    expect(investPurchaseAmounts(usdBuy, usdFund)).toMatchObject({ fx: null, fundPrice: null });
    expect(investPurchaseAmounts({ ...usdBuy, price: 20.28 }, usdFund).inferredFx).toBeCloseTo(3000 / 5.325 / 20.28, 8);
    expect(impliedInvestPrice({ ...usdBuy, fx: 27.7825 }, usdFund)).toBeCloseTo(20.2782, 4);
  });

  it('台股股利只核對除息日前持股，配股發放才加股數', () => {
    const exDate = '2020-08-01';
    const dividend = event({ kind: 'dividend', id: 'd', exDate, quantity: null, perUnit: 3, fee: 7 });
    const initial = event({ quantity: 1000, price: 42 });
    const same = event({ id: 'same', tradeDate: exDate, quantity: 500, price: 42 });
    const shares = event({ kind: 'stockDividend', id: 'shares', tradeDate: '2020-09-01', exDate, quantity: 50 });
    const rows = [initial, same, dividend, shares];
    const eligible = dividendEligibility(dividend, [stock], rows);
    expect(eligible).toBe(1000);
    expect(dividendEstimate(dividend, eligible, stock)).toBe(2993);
    expect(investPortfolio([stock], rows, end).positions.get(stock.id)).toMatchObject({ quantity: 1550, cost: 63000 });
  });

  it('現金股利按通知單股數、毛額及扣項試算，台幣實收取整數、外幣保留小數', () => {
    const dividend = event({ kind: 'dividend', eligible: 4689, perUnit: 0.06, cashCurrency: 'TWD' });
    expect(dividendEstimate(dividend, 4000, stock)).toBe(281);
    expect(dividendEstimate({ ...dividend, originalAmount: 281.5 }, null, stock)).toBe(282);
    expect(dividendEstimate({ ...dividend, originalAmount: 450.5, fee: 7, tax: 2, healthFee: 1 }, null, stock)).toBe(441);
    const foreign = { ...fund, currency: 'GBP' };
    const foreignDividend = { ...dividend, eligible: 34.915, perUnit: 0.5265, cashCurrency: 'GBP' };
    expect(dividendEstimate(foreignDividend, null, foreign)).toBe(18.3827475);
    expect(dividendEstimate({ ...foreignDividend, cashCurrency: 'TWD', fx: 42.569 }, null, foreign)).toBe(783);
    expect(dividendEstimate({ ...foreignDividend, cashCurrency: 'TWD', fx: null }, null, foreign)).toBeNull();
    expect(dividendEstimate({ ...foreignDividend, cashCurrency: 'USD', fx: 42.569 }, null, foreign)).toBeNull();
    expect(dividendEstimate({ ...dividend, eligible: Number.NaN }, 4000, stock)).toBeNull();
    expect(dividendEstimate({ ...dividend, originalAmount: 0 }, null, stock)).toBe(0);
  });

  it('只合併勾選的買進，個別分列本金及手續費，取消後可重新選取', async () => {
    const { bridge, store } = await setup();
    const orders = [
      { symbol: '0050', quantity: 2, price: 30 },
      { symbol: '00878', quantity: 3, price: 10 },
      { symbol: '00713', quantity: 4, price: 20 },
      { symbol: '00999', quantity: 1, price: 25 },
    ];
    for (const { symbol, quantity, price } of orders) {
      await store.saveAsset({ ...stock, id: symbol, symbol });
      await store.saveEvent(event({ id: `buy-${symbol}`, asset: symbol, cashDate: date, quantity, price, fee: 1 }));
    }
    const ids = orders.slice(0, 3).map(({ symbol }) => `buy-${symbol}`);
    const moneyId = await bridge.generateCashBatch(ids, date, '測試銀行');
    const ledger = await bridge.money.load();
    expect(ledger.txns).toHaveLength(1);
    expect(ledger.txns[0]).toMatchObject({
      id: moneyId, date, dateOnly: true, store: null, account: '測試銀行', amount: 173, note: '0050, 00878, 00713 扣款',
    });
    expect(ledger.txns[0].lines.map(({ amount, note, category }) => [amount, note, category])).toEqual([
      [60, '0050：2 股 × 每股 30', '投資 / 股票'],
      [1, '0050：手續費', '投資 / 投資手續費'],
      [30, '00878：3 股 × 每股 10', '投資 / 股票'],
      [1, '00878：手續費', '投資 / 投資手續費'],
      [80, '00713：4 股 × 每股 20', '投資 / 股票'],
      [1, '00713：手續費', '投資 / 投資手續費'],
    ]);
    const { events } = await store.load();
    expect(events.filter((row) => row.moneyId === moneyId).map((row) => row.id)).toEqual(ids);
    expect(events.find((row) => row.id === 'buy-00999')?.moneyId).toBe('');
    await expect(bridge.generateCashBatch(ids, date, '測試銀行')).rejects.toThrow('已連結');
    await bridge.cancelCashBatch(moneyId);
    expect((await bridge.money.load()).txns).toHaveLength(0);
    expect((await store.load()).events.every((row) => !row.moneyId)).toBe(true);
    expect(await bridge.generateCashBatch(ids, date, '測試銀行')).not.toBe(moneyId);
    expect((await bridge.money.load()).txns).toHaveLength(1);
  });

  it('合併記帳拒絕不同扣款日，跨試算表失敗時保留時間、店家和逐筆預算重試', async () => {
    const { backend, bridge, store } = await setup();
    await store.saveEvent(event({ id: 'a', cashDate: date, quantity: 2, price: 30, fee: 1 }));
    await store.saveEvent(event({ id: 'b', cashDate: date, quantity: 3, price: 10, fee: 1 }));
    await store.saveEvent(event({ id: 'c', cashDate: '2020-07-02', quantity: 1, price: 25 }));
    await expect(bridge.generateCashBatch(['a', 'c'], date, '測試銀行')).rejects.toThrow('扣款／入帳日不同');
    await backend.append('moneyBudgets', [{ id: 'principal', name: '本金預算' }, { id: 'fee', name: '手續費預算' }]);
    const { events, assets } = await store.load();
    const rows = events.filter((row) => row.id !== 'c');
    const { lineKeys } = prepareInvestmentCashBatch(rows, assets, date, '測試銀行', 'TWD');
    expect(new Set(lineKeys).size).toBe(4);
    await expect(bridge.generateCashBatch(['a', 'b'], date, '測試銀行', {}, { time: '24:00' })).rejects.toThrow('24 小時制');
    const details = { time: '00:00', store: '測試新店家', budgetIds: { [lineKeys[0]]: 'principal', [lineKeys[3]]: 'fee' } };
    const write = backend.writeBatch.bind(backend);
    let fail = true;
    backend.writeBatch = async (writes) => {
      if (fail && writes.some((item) => item.table === 'moneyTransactions')) {
        fail = false;
        throw new Error('網路暫時中斷');
      }
      await write(writes);
    };
    await expect(bridge.generateCashBatch(['a', 'b'], date, '測試銀行', {}, details)).rejects.toThrow('網路暫時中斷');
    const before = (await store.load()).events;
    expect(before.map(({ pending }) => pending)).toEqual([true, true, false]);
    expect(JSON.parse(before[0].cashBatchDetails)).toEqual(details);
    expect(before[1].cashBatchDetails).toBe('');
    await backend.update('moneyBudgets', [{ rowNumber: 3, expectId: 'fee', values: { name: '新版手續費預算' } }]);
    await new InvestMoney(backend).retryCashBatch(before[0].moneyId);
    await bridge.retryCashBatch(before[0].moneyId);
    const ledger = await bridge.money.load();
    expect(ledger.txns).toHaveLength(1);
    expect(ledger.txns[0].amount).toBe(92);
    expect(ledger.txns[0]).toMatchObject({ date, dateOnly: false, store: '測試新店家' });
    expect(toHHmm(ledger.txns[0].time)).toBe('00:00');
    expect(ledger.txns[0].lines.map((line) => line.budget)).toEqual(['本金預算', null, null, '新版手續費預算']);
    expect(ledger.orgs.filter((org) => org.name === '測試新店家')).toHaveLength(1);
    expect((await store.load()).events.map(({ pending }) => pending)).toEqual([false, false, false]);
    expect((await store.load()).events.every((row) => row.cashBatchDetails === '')).toBe(true);
  });

  it('在預覽設定個別分類，並依日期把另一組投資連到既有記帳', async () => {
    const { backend, bridge, store } = await setup();
    const custom = '投資 / 股票 / 定期定額';
    await backend.append('moneyBudgets', [{ id: 'original-budget', name: '原預算' }]);
    await bridge.money.ensureInvestmentCategories([{ path: custom, kind: '支出', invested: true }]);
    for (const [id, price] of [['a', 40], ['b', 60], ['c', 70], ['d', 30], ['unused', 20]] as const) {
      await store.saveEvent(event({ id, cashDate: date, quantity: 1, price }));
    }
    await bridge.generateCashBatch(['a', 'b'], date, '測試銀行', { a: custom });
    const [generated] = (await bridge.money.load()).txns;
    expect(generated.lines.map((line) => line.category)).toEqual([custom, '投資 / 股票']);
    expect((await store.load()).events.find((row) => row.id === 'a')?.category).toBe(custom);

    const existing = await bridge.money.saveTxn({
      time: startOfDay(date) + 14 * 3600000 + 25 * 60000, dateOnly: false, direction: '出', account: '測試銀行', amount: 100, paidBy: null,
      currency: null, toAccount: null, toAmount: null, store: '既有店家', branch: null, statementText: null, note: '銀行扣款',
      tagIds: [], lines: [{ kind: '支出', amount: 100, category: custom, note: '原始明細', budget: '原預算' }],
    });
    await expect(bridge.linkCashBatch(['c', 'd'], existing, '2020-07-02')).rejects.toThrow('選擇當天');
    await bridge.linkCashBatch(['c', 'd'], existing, date);
    const ledger = await bridge.money.load();
    expect(ledger.txns).toHaveLength(2);
    const linked = ledger.txns.find((txn) => txn.id === existing)!;
    expect(toHHmm(linked.time)).toBe('14:25');
    expect(linked).toMatchObject({
      amount: 100, note: '銀行扣款', investmentId: 'c', dateOnly: false, store: '既有店家',
      lines: [{ amount: 100, category: custom, note: '原始明細', budget: '原預算' }],
    });
    expect((await store.load()).events.filter((row) => row.moneyId === existing).map((row) => row.id)).toEqual(['c', 'd']);
    expect((await store.load()).events.find((row) => row.id === 'unused')?.moneyId).toBe('');
  });

  it('跨表失敗後重試使用同一筆，修改股數不重扣，刪除移除兩邊', async () => {
    const { backend, bridge, store } = await setup();
    const actual = backend.writeBatch.bind(backend);
    let failed = false;
    backend.writeBatch = async (writes) => {
      if (!failed && writes.some((w) => w.table === 'moneyTransactions')) {
        failed = true;
        throw new Error('網路暫時中斷');
      }
      return actual(writes);
    };
    const stockBuy = event({ id: '', quantity: 4, price: 100, fee: 10, cashAmount: 410, cashDate: date, cashAccount: '測試銀行' });
    const first = await bridge.generate(stockBuy);
    expect(first.error).toBe('網路暫時中斷');
    const pending = (await store.load()).events[0];
    expect(pending.pending).toBe(true);
    expect((await bridge.money.load()).txns).toHaveLength(0);
    expect((await bridge.generate(pending)).error).toBeUndefined();
    expect((await bridge.generate({ ...(await store.load()).events[0], quantity: 5 })).error).toBeUndefined();
    const cash = (await bridge.money.load()).txns;
    expect(cash).toHaveLength(1);
    expect(cash[0]).toMatchObject({ amount: 410, direction: '出', investmentId: first.id, dateOnly: true, date });
    expect(cash[0].lines.map((l) => [l.amount, l.category, l.note])).toEqual([
      [400, '投資 / 股票', '股票TEST'], [10, '投資 / 投資手續費', '股票TEST 交易手續費'],
    ]);
    await bridge.remove((await store.load()).events[0]);
    expect((await store.load()).events).toHaveLength(0);
    expect((await bridge.money.load()).txns).toHaveLength(0);
  });

  it('現金股利使用實收，是實際收入，未到發放日不改帳戶餘額', async () => {
    const { bridge } = await setup();
    const future = '2099-12-01';
    const d = event({ id: '', kind: 'dividend', tradeDate: '', cashDate: future, originalAmount: 202,
      cashAmount: 195, fee: 7, cashAccount: '測試銀行' });
    expect((await bridge.generate(d)).error).toBeUndefined();
    const snap = await bridge.money.load();
    expect(snap.txns[0]).toMatchObject({ date: future, amount: 195, investmentDeferred: true });
    expect(snap.txns[0].lines.map(({ kind, category, amount }) => ({ kind, category, amount }))).toEqual([
      { kind: '收入', category: '投資收入 / 投資配息', amount: 202 },
      { kind: '支出', category: '投資 / 投資手續費', amount: 7 },
    ]);
    expect(monthStats(snap.txns, snap.categories, snap.accounts, future.slice(0, 7))[0].income).toBe(202);
    expect(accountBalance(snap.accounts[0], snap.txns)).toBe(2000);
  });

  it('股利批次產生記帳使用各自的預設分類，並保留當筆匯費分類供後續同步', async () => {
    const { bridge, store } = await setup();
    await bridge.money.ensureCategories(['股利測試'], '收入');
    await bridge.money.ensureCategories(['匯費測試', '匯費測試 / 另選', '不相關匯費'], '支出');
    const { categories } = await bridge.money.load();
    const idOf = (path: string) => categories.find((category) => category.path === path)!.id;
    await bridge.money.saveDividendCategoryDefaults({ dividendIncomeCategoryId: idOf('股利測試'), dividendFeeCategoryId: idOf('匯費測試') });
    const draft = event({ id: '', kind: 'dividend', tradeDate: '', cashDate: date, originalAmount: 450,
      cashAmount: 443, fee: 7, cashAccount: '測試銀行' });
    const first = await store.saveEvent(draft);
    const second = await store.saveEvent(draft);
    const firstMoney = await bridge.generateCashBatch([first], date, '測試銀行');
    await expect(bridge.generateCashBatch([second], date, '測試銀行', {}, { dividendFeeCategory: '不相關匯費' })).rejects.toThrow('分類已變更');
    const secondMoney = await bridge.generateCashBatch([second], date, '測試銀行', {}, { dividendFeeCategory: '匯費測試 / 另選' });
    let ledger = await bridge.money.load();
    expect(ledger.txns.find((txn) => txn.id === firstMoney)?.lines.map(({ category, amount }) => [category, amount]))
      .toEqual([['股利測試', 450], ['匯費測試', 7]]);
    expect(ledger.txns.find((txn) => txn.id === secondMoney)?.lines.map(({ category, amount }) => [category, amount]))
      .toEqual([['股利測試', 450], ['匯費測試 / 另選', 7]]);
    expect(ledger.txns.map(({ amount }) => amount)).toEqual([443, 443]);
    const saved = (await store.load()).events.find((row) => row.id === second)!;
    expect(saved.dividendFeeCategory).toBe('匯費測試 / 另選');
    expect((await bridge.generate({ ...saved, fee: 8, cashAmount: 442 })).error).toBeUndefined();
    ledger = await bridge.money.load();
    expect(ledger.txns.find((txn) => txn.id === secondMoney)).toMatchObject({
      amount: 442, lines: [{ amount: 450, category: '股利測試' }, { amount: 8, category: '匯費測試 / 另選' }],
    });
  });

  it('十種預設分類各自保存，記帳預覽限分類與子分類，費用選擇同步失敗後仍可重試', async () => {
    const { backend, bridge, store } = await setup();
    const policy: InvestAsset = { ...fund, id: 'policy', kind: 'policy' };
    await store.saveAsset(fund);
    await store.saveAsset(policy);
    for (const { key, kind } of INVESTMENT_CATEGORY_FIELDS) await bridge.money.ensureCategories([key], kind);
    await bridge.money.ensureCategories(['tradeFeeCategoryId / 子分類', 'securitiesTaxCategoryId / 子分類'], '支出');
    const { categories } = await bridge.money.load();
    const defaults = Object.fromEntries(INVESTMENT_CATEGORY_FIELDS.map(({ key }) => [key, categories.find((c) => c.path === key)!.id]));
    await bridge.money.saveInvestmentCategoryDefaults(defaults);
    const ledger = await bridge.money.load();
    expect(ledger.settings).toMatchObject(defaults);
    expect(investCategory(event({ kind: 'buy' }), stock, ledger)).toBe('stockBuyCategoryId');
    expect(investCategory(event({ kind: 'buy' }), fund, ledger)).toBe('fundBuyCategoryId');
    expect(investCategory(event({ kind: 'premium' }), policy, ledger)).toBe('policyPremiumCategoryId');
    expect(investCategory(event({ kind: 'sell' }), stock, ledger)).toBe('stockSaleCategoryId');
    expect(investCategory(event({ kind: 'redeem' }), fund, ledger)).toBe('redemptionCategoryId');
    expect(investCategory(event({ kind: 'redeem' }), policy, ledger)).toBe('redemptionCategoryId');
    expect(investCategory(event({ kind: 'switch' }), fund, ledger)).toBe('switchFeeCategoryId');
    expect(investCategory(event({ kind: 'dividend' }), stock, ledger)).toBe('dividendIncomeCategoryId');
    expect(investmentCategoryChoices(ledger, 'tradeFeeCategoryId', '支出').map((c) => c.path)).toEqual(['tradeFeeCategoryId / 子分類']);
    const draft = event({ id: 'sale', kind: 'sell', cashDate: date, cashAmount: 93, quantity: 1, price: 100, fee: 4, tax: 3 });
    const id = await store.saveEvent(draft);
    const preview = prepareInvestmentCashBatch([{ ...draft, id }], [stock], date, '測試銀行', 'TWD', {}, [], ledger);
    expect(preview.input.lines.map((line) => line.category)).toEqual(['stockSaleCategoryId', 'tradeFeeCategoryId', 'securitiesTaxCategoryId']);
    const key = preview.lineKeys[1];
    await expect(bridge.generateCashBatch([id], date, '測試銀行', {}, { lineCategories: { [key]: 'fundBuyCategoryId' } })).rejects.toThrow('分類已變更');
    const write = backend.writeBatch.bind(backend);
    let fail = true;
    backend.writeBatch = async (writes) => {
      if (fail && writes.some((item) => item.table === 'moneyTransactions')) { fail = false; throw new Error('網路暫時中斷'); }
      await write(writes);
    };
    await expect(bridge.generateCashBatch([id], date, '測試銀行', {}, { lineCategories: { [key]: 'tradeFeeCategoryId / 子分類' } })).rejects.toThrow('網路暫時中斷');
    const pending = (await store.load()).events.find((row) => row.id === id)!;
    await bridge.money.saveInvestmentCategoryDefaults({ tradeFeeCategoryId: '', securitiesTaxCategoryId: '' });
    await bridge.retryCashBatch(pending.moneyId);
    const [txn] = (await bridge.money.load()).txns;
    expect(txn.lines.map((line) => line.category)).toEqual(['stockSaleCategoryId', 'tradeFeeCategoryId / 子分類', 'securitiesTaxCategoryId']);
    const saved = (await store.load()).events.find((row) => row.id === id)!;
    expect((await bridge.generate({ ...saved, fee: 5, cashAmount: 92 })).error).toBeUndefined();
    expect((await bridge.money.load()).txns[0].lines.map((line) => line.category)).toEqual(['stockSaleCategoryId', 'tradeFeeCategoryId / 子分類', 'securitiesTaxCategoryId']);
  });

  it('一般記帳表單可改已產生的投資記帳，之後改股數仍保留使用者填的欄位', async () => {
    const { bridge, store } = await setup();
    const buy = event({ id: '', quantity: 4, price: 100, cashAmount: 400, cashDate: date, cashAccount: '測試銀行' });
    expect((await bridge.generate(buy)).error).toBeUndefined();
    const [cash] = (await bridge.money.load()).txns;
    const depositDay = '2020-07-03';
    const time = startOfDay(depositDay) + 9 * 3600000;
    await bridge.saveFromMoney({
      ...cash, time, dateOnly: false, amount: 420, store: '測試店家', note: '自己填的備註',
      lines: [{ ...cash.lines[0], amount: 420, note: '明細備註' }],
    }, cash);
    const [investment] = (await store.load()).events;
    expect(investment).toMatchObject({ tradeDate: date, cashDate: depositDay, cashAmount: 420, quantity: 4 });
    expect((await bridge.generate({ ...investment, quantity: 5, price: 84 })).error).toBeUndefined();
    const edited = (await bridge.money.load()).txns;
    expect(edited).toHaveLength(1);
    expect(edited[0]).toMatchObject({ id: cash.id, time, dateOnly: false, amount: 420, store: '測試店家', note: '自己填的備註' });
    expect(edited[0].lines[0]).toMatchObject({ note: '明細備註', amount: 420 });
  });

  it('從原有記帳第一次補填投資時，使用完整連結編號且不重建現金交易', async () => {
    const { bridge, store } = await setup();
    const cashInput = {
      time: startOfDay(date), dateOnly: true, direction: '出' as const, account: '測試銀行',
      amount: 400, paidBy: null, currency: null, toAccount: null, toAmount: null,
      store: null, branch: null, statementText: null, note: '舊記帳', tagIds: [],
      lines: [{ kind: '支出' as const, amount: 400, category: '投資' }],
    };
    const cashId = await bridge.money.saveTxn(cashInput);
    const id = await bridge.link(event({ id: '', quantity: 4, price: 100 }), cashId);
    expect((await store.load()).events[0]).toMatchObject({ id, moneyId: cashId, moneyMode: 'linked' });
    const ledger = (await bridge.money.load()).txns;
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ id: cashId, investmentId: id, note: '舊記帳', amount: 400 });
  });

  it('標的從試算表新增時補空白系統欄位，已存在的內容保留', async () => {
    const { backend, store } = await setup();
    await backend.append('investAssets', [
      { symbol: 'EXAMPLE', name: '測試標的', createdAt: 1234 },
      { id: 'existing', symbol: 'UNKNOWN', updatedAt: 4321 },
      { name: '無代號' },
    ]);
    const snap = await store.load();
    expect(snap.assets.map((a) => a.symbol)).toEqual(['TEST', 'EXAMPLE', 'UNKNOWN']);
    const rows = await backend.read('investAssets');
    expect(rows[1].values).toMatchObject({ id: snap.assets[1].id, createdAt: 1234, name: '測試標的' });
    expect(rows[1].values.updatedAt).toBeGreaterThan(10000);
    expect(rows[2].values).toMatchObject({ id: 'existing', updatedAt: 4321 });
    expect(rows[2].values.createdAt).toBeGreaterThan(10000);
    expect(rows[3].values.id).toBeNull();
    await store.load();
    expect((await backend.read('investAssets'))[1].values.updatedAt).toBe(rows[1].values.updatedAt);
  });

  it('快速新增只存代號，不猜類型或幣別，已有代號可直接選用', async () => {
    const { bridge, store } = await setup();
    const id = await store.addAssetBySymbol(' 00301 ');
    expect(await store.addAssetBySymbol('00301')).toBe(id);
    expect(await store.addAssetBySymbol(stock.symbol.toLowerCase())).toBe(stock.id);
    const { assets } = await store.load();
    expect(assets).toHaveLength(2);
    const quick = assets.find((a) => a.id === id)!;
    expect(quick).toMatchObject({ symbol: '00301', name: '', kind: 'pending', currency: '', market: '', account: '' });
    await store.saveEvent(event({ id: '', asset: id, quantity: 1, price: 10 }));
    await expect(bridge.generate(event({ id: '', asset: id, cashDate: date, cashAmount: 10, cashAccount: '測試銀行' })))
      .rejects.toThrow('補上標的類型');
    expect((await bridge.money.load()).txns).toHaveLength(0);
    await store.saveAsset({ ...quick, kind: 'fund', currency: 'TWD' });
    expect((await store.load()).events[0].asset).toBe(id);
  });

  it('一次銀行扣款可對應三檔，金額不符時不能分列，解除一筆不刪扣款和其他投資', async () => {
    const { bridge, store } = await setup();
    await store.saveAsset({ ...stock, id: 'second', symbol: 'SECOND' });
    await store.saveAsset({ ...stock, id: 'third', symbol: 'THIRD' });
    const id = await bridge.money.saveTxn({
      time: startOfDay(date), dateOnly: true, direction: '出', account: '測試銀行', amount: 600, paidBy: null,
      currency: null, toAccount: null, toAmount: null, store: null, branch: null, statementText: null, note: '整筆扣款',
      tagIds: [], lines: [{ kind: '支出', amount: 600, category: '投資' }],
    });
    const first = await bridge.link(event({ id: '', quantity: 1, price: 100, cashAmount: 100 }), id);
    const second = await bridge.link(event({ id: '', asset: 'second', quantity: 2, price: 100, cashAmount: 200 }), id);
    await expect(bridge.allocatePurchases(id)).rejects.toThrow('核對差額');
    const third = await bridge.link(event({ id: '', asset: 'third', quantity: 3, price: 100, cashAmount: 300 }), id);
    expect(new Set([first, second, third]).size).toBe(3);
    await bridge.allocatePurchases(id);
    const [txn] = (await bridge.money.load()).txns;
    expect(txn).toMatchObject({ id, investmentId: first, amount: 600, note: '整筆扣款' });
    expect(txn.lines.map((line) => [line.amount, line.note])).toEqual([
      [100, '股票TEST'], [200, '股票SECOND'], [300, '股票THIRD'],
    ]);
    const group = (await store.load()).events;
    await bridge.unlink(group.find((e) => e.id === first)!);
    expect((await store.load()).events.filter((e) => e.moneyId === id).map((e) => e.id)).toEqual([second, third]);
    expect((await bridge.money.load()).txns).toMatchObject([{ id, investmentId: second, amount: 600 }]);
  });

  it('讀取直接貼入的交易時，只補齊有依據的空白欄位，重整不重複建立', async () => {
    const { backend, store, bridge } = await setup();
    await store.saveAsset({ ...fund, currency: 'USD' });
    await store.saveAsset(target);
    await backend.append('investEvents', [
      { kind: 'buy', asset: stock.id, tradeDate: date, quantity: 2, price: 33, fee: 3 },
      { kind: 'buy', asset: fund.id, cashDate: date, quantity: 4, cashAmount: 900, cashCurrency: 'TWD', fx: 25 },
      { id: 'manual', kind: 'buy', asset: stock.id, tradeDate: date, quantity: 2, price: 33, originalAmount: 65, cashAmount: 0, fx: 1 },
      { kind: 'switch', asset: fund.id, tradeDate: date, quantity: 5, price: 2,
        secondAsset: target.id, secondDate: date, secondQuantity: 2, secondAmount: 22 },
      { kind: 'dividend', asset: stock.id, cashDate: date, eligible: 10, perUnit: 0.05 },
      { kind: 'buy', asset: fund.id, cashDate: date, quantity: 2, price: 5, cashAmount: 320, cashCurrency: 'TWD' },
      { kind: 'buy', asset: fund.id, cashDate: date, quantity: 2, cashAmount: 320, cashCurrency: 'TWD' },
      { kind: 'buy', asset: 'missing', cashDate: date },
      { asset: stock.id, tradeDate: date, price: 10 },
      { kind: 'buy', asset: stock.id, tradeDate: date, deletedAt: 1 },
    ]);
    const snap = await store.load();
    expect(snap.events).toHaveLength(7);
    expect(snap.events[0]).toMatchObject({ originalAmount: 66, cashAmount: null, fx: 1, cashDate: '' });
    expect(snap.events[1]).toMatchObject({ tradeDate: '', cashDate: date, cashAmount: 900, price: 9, originalAmount: 36 });
    expect(snap.events[2]).toMatchObject({ id: 'manual', originalAmount: 65, cashAmount: 0, fx: 1 });
    expect(snap.events[3]).toMatchObject({ originalAmount: 10, secondAmount: 22, secondPrice: 11, fx: 1 });
    expect(snap.events[4]).toMatchObject({ originalAmount: 0.5, cashAmount: null });
    expect(snap.events[5]).toMatchObject({ originalAmount: 10, fx: 32, fxSource: 'inferred' });
    expect(snap.events[6]).toMatchObject({ price: null, fx: null, originalAmount: null });
    const rows = await backend.read('investEvents');
    expect(rows[0].values).toMatchObject({ id: snap.events[0].id, createdAt: expect.any(Number), updatedAt: expect.any(Number) });
    expect(rows.slice(7).map((row) => row.values.id)).toEqual([null, null, null]);
    const updates = vi.spyOn(backend, 'update');
    expect(await store.load()).toEqual(snap);
    expect(updates).not.toHaveBeenCalled();
    updates.mockRestore();
    expect((await bridge.money.load()).txns).toHaveLength(0);
  });

  it('重新整理期間有人填入金額時，重讀後保留該筆手填值', async () => {
    const { backend, store } = await setup();
    await backend.append('investEvents', [{ kind: 'buy', asset: stock.id, tradeDate: date, quantity: 2, price: 33 }]);
    const write = backend.update.bind(backend);
    const spy = vi.spyOn(backend, 'update').mockImplementationOnce(async (table, updates) => {
      await write(table, [{ rowNumber: updates[0].rowNumber, values: { originalAmount: 65 } }]);
      return write(table, updates);
    });
    const { events } = await store.load();
    expect(events[0]).toMatchObject({ originalAmount: 65, id: expect.any(String) });
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });

  it('基金試算金額與手填原幣金額不一致時，不依試算金額推算匯率', async () => {
    const { backend, store } = await setup();
    await store.saveAsset({ ...fund, currency: 'USD' });
    await backend.append('investEvents', [{ kind: 'buy', asset: fund.id, cashDate: date, quantity: 2, price: 33,
      originalAmount: 65, cashAmount: 2000, cashCurrency: 'TWD' }]);
    const { events } = await store.load();
    expect(events[0]).toMatchObject({ originalAmount: 65, cashAmount: 2000, fx: null });
  });

  it('補登匯率和淨值時不把畫面的預設幣別當成已填寫的資料', async () => {
    const { backend, store } = await setup();
    await backend.append('investAssets', [
      { id: 'unknown', symbol: 'UNCONFIRMED', kind: 'fund' },
      { id: 'twd', symbol: 'LOCAL', kind: 'fund', currency: 'TWD' },
    ]);
    await backend.append('investEvents', [
      { kind: 'buy', asset: 'unknown', cashDate: date, quantity: 2, price: 25, cashAmount: 1600, cashCurrency: 'TWD' },
      { kind: 'buy', asset: 'twd', cashDate: date, quantity: 2, cashAmount: 1600 },
    ]);
    const { events } = await store.load();
    expect(events[0]).toMatchObject({ originalAmount: 50, fx: null });
    expect(events[1]).toMatchObject({ price: null, originalAmount: null, fx: 1 });
  });
});
