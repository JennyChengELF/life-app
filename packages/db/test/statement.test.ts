import { beforeEach, describe, expect, it } from 'vitest';
import type { MoneySnapshot, Statement, TxnInput } from '../src';
import {
  bookBalance,
  accountDelta,
  budgetMonth,
  cardTxnStatus,
  checkDiff,
  checkTxn,
  defaultCloseDate,
  dueDateFor,
  formToTxn,
  itemToForm,
  LocalBackend,
  monthStats,
  moneyDayTotals,
  memoryStorage,
  noteSuggestions,
  MoneyStore,
  monthlyReconcileRows,
  NO_MATCH,
  parseDateTimeText,
  parseStatementText,
  parseStmtDate,
  parseStmtNumber,
  reconcile,
  reconciledAccountsByTxn,
  stocktakeStatus,
  stocktakeWindow,
  statementPaid,
  statementPeriodOptions,
  statementPaymentRemaining,
  storeForStatementText,
  txnToForm,
  txnReconcileStatus,
  unpaidStatements,
} from '../src';

const at = (s: string) => parseDateTimeText(s)!;
const base = { currency: 'TWD', org: '永豐銀行', openingDate: '2026-09-30', closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: true, archived: false, note: null };

function spend(time: string, amount: number, account = '大戶卡', patch: Partial<TxnInput> = {}): TxnInput {
  return {
    time: at(time),
    direction: amount < 0 ? '入' : '出',
    account,
    amount: Math.abs(amount),
    paidBy: null,
    currency: null,
    toAccount: null,
    toAmount: null,
    store: null,
    branch: null,
    statementText: null,
    note: null,
    tagIds: [],
    lines: [{ kind: '支出', amount, category: '食 / 三餐' }],
    ...patch,
  };
}

describe('帳單日期', () => {
  it('預設對帳哪一期：信用卡最近一次結帳日；其他帳戶上個月底', () => {
    expect(defaultCloseDate({ type: '信用卡', closingDay: 15 }, '2026-11-18')).toBe('2026-11-15');
    expect(defaultCloseDate({ type: '信用卡', closingDay: 25 }, '2026-11-18')).toBe('2026-10-25');
    expect(defaultCloseDate({ type: '信用卡', closingDay: 31 }, '2026-11-18')).toBe('2026-10-31');
    expect(defaultCloseDate({ type: '銀行', closingDay: null }, '2026-11-18')).toBe('2026-10-31');
    expect(defaultCloseDate({ type: '銀行', closingDay: null }, '2026-01-05')).toBe('2025-12-31');
  });
  it('繳款期限：結帳日之後第一個繳款日', () => {
    expect(dueDateFor({ type: '信用卡', dueDay: 3 }, '2026-11-15')).toBe('2026-12-03');
    expect(dueDateFor({ type: '信用卡', dueDay: 30 }, '2026-11-15')).toBe('2026-11-30');
    expect(dueDateFor({ type: '信用卡', dueDay: 30 }, '2027-01-15')).toBe('2027-01-30');
    expect(dueDateFor({ type: '信用卡', dueDay: 30 }, '2027-02-15')).toBe('2027-02-28');
    expect(dueDateFor({ type: '銀行', dueDay: 3 }, '2026-11-15')).toBeNull();
  });
  it('所有帳單由新到舊，只有該帳戶同月多期時顯示完整日期', () => {
    const make = (closeDate: string, account = '大戶卡'): Statement => ({ id: `${account}-${closeDate}`, rowNumber: 2, account, closeDate, dueDate: null, amountDue: null, doneAt: null, note: null });
    const rows = [make('2026-11-15'), make('2027-01-15'), make('2026-11-30'), make('2026-12-15'), make('2026-12-31', '別家卡'),
      ...Array.from({ length: 12 }, (_, index) => make(`2025-${String(index + 1).padStart(2, '0')}-15`))];
    const options = statementPeriodOptions(rows, '大戶卡');
    expect(options).toHaveLength(16);
    expect(options.slice(0, 4).map(({ statement, label }) => [statement.closeDate, label])).toEqual([
      ['2027-01-15', '2027/01'], ['2026-12-15', '2026/12'], ['2026-11-30', '2026/11/30'], ['2026-11-15', '2026/11/15'],
    ]);
    expect(options.at(-1)?.label).toBe('2025/01');
  });
});

describe('貼上帳單明細', () => {
  it('日期、金額的各種寫法', () => {
    expect(parseStmtDate('115/11/03', '2026-11-15')).toBe('2026-11-03');
    expect(parseStmtDate('2026/11/03', '2026-11-15')).toBe('2026-11-03');
    expect(parseStmtDate('11/03', '2026-11-15')).toBe('2026-11-03');
    expect(parseStmtDate('12/28', '2027-01-15')).toBe('2026-12-28');
    expect(parseStmtDate('13/03', '2026-11-15')).toBeNull();
    expect(parseStmtNumber('1,280')).toBe(1280);
    expect(parseStmtNumber('-320')).toBe(-320);
    expect(parseStmtNumber('320-')).toBe(-320);
    expect(parseStmtNumber('(320)')).toBe(-320);
    expect(parseStmtNumber('NT$1,280')).toBe(1280);
    expect(parseStmtNumber('−45')).toBe(-45);
    expect(parseStmtNumber('全聯')).toBeNull();
  });

  it('PDF 複製（空白分開）：消費日、入帳日、說明、金額、外幣', () => {
    const text = [
      '消費日 入帳日 消費明細 新臺幣金額',
      '115/10/28 115/10/30 全聯福利中心 台北 1,280 TW',
      '115/10/20 115/10/22 NETFLIX.COM 390 10/21 NL USD 12.00',
      '115/11/02 115/11/03 退款 UNIQLO -590',
      '本期應繳金額 1,080',
    ].join('\n');
    const { rows, skipped } = parseStatementText(text, '2026-11-15');
    expect(skipped).toBe(2);
    expect(rows).toEqual([
      { date: '2026-10-28', postedDate: '2026-10-30', description: '全聯福利中心 台北', amount: 1280, origCurrency: null, origAmount: null },
      { date: '2026-10-20', postedDate: '2026-10-22', description: 'NETFLIX.COM', amount: 390, origCurrency: 'USD', origAmount: 12 },
      { date: '2026-11-02', postedDate: '2026-11-03', description: '退款 UNIQLO', amount: -590, origCurrency: null, origAmount: null },
    ]);
  });

  it('Excel 複製（有標題）：支出、存入分兩欄，餘額不要', () => {
    const text = ['日期\t摘要\t支出\t存入\t餘額', '2026/10/03\t薪資\t\t52,000\t80,000', '2026/10/05\t轉帳 卡費\t12,345\t\t67,655'].join('\n');
    const { rows } = parseStatementText(text, '2026-10-31');
    expect(rows.map((r) => [r.date, r.description, r.amount])).toEqual([
      ['2026-10-03', '薪資', 52000],
      ['2026-10-05', '轉帳 卡費', -12345],
    ]);
  });
});

describe('對帳', () => {
  let store: MoneyStore;
  let snap: MoneySnapshot;
  beforeEach(async () => {
    store = new MoneyStore(new LocalBackend(memoryStorage()));
    await store.load();
    await store.saveAccount({ ...base, name: '大戶卡', type: '信用卡', openingBalance: 0, closingDay: 15, dueDay: 3 });
    await store.saveAccount({ ...base, name: '大戶活存', type: '銀行', openingBalance: 100000 });
    await store.ensureCategories(['食', '食 / 三餐'], '支出');
    await store.saveTxn(spend('2026-10-20 12:00', 1280, '大戶卡', { store: '全聯', statementText: null }));
    await store.saveTxn(spend('2026-10-25 12:00', 390));
    await store.saveTxn(spend('2026-11-01 12:00', 100)); // 早餐
    await store.saveTxn(spend('2026-11-01 18:00', 200)); // 晚餐（帳單上兩筆合成 300）
    await store.saveTxn(spend('2026-11-14 12:00', 500)); // 帳單上沒有（下期才入帳）
    await store.addStatementItems('大戶卡', '2026-11-15', [
      { date: '2026-10-21', postedDate: '2026-10-23', description: '全聯福利中心', amount: 1280, origCurrency: null, origAmount: null },
      { date: '2026-10-25', postedDate: '2026-10-27', description: 'NETFLIX', amount: 390, origCurrency: null, origAmount: null },
      { date: '2026-11-01', postedDate: '2026-11-02', description: '合併的一筆', amount: 300, origCurrency: null, origAmount: null },
      { date: '2026-11-05', postedDate: '2026-11-06', description: '7-ELEVEN', amount: 85, origCurrency: null, origAmount: null },
    ]);
    snap = await store.load();
  });

  const card = () => snap.accounts.find((a) => a.name === '大戶卡')!;
  const stmt = () => snap.statements[0];

  it('每月清單依結帳月份顯示每期及沒有帳單的帳戶', async () => {
    await store.saveStatement('大戶卡', '2026-11-30');
    await store.finishReconcile(stmt(), []);
    await store.saveStatement('大戶活存', '2026-10-31');
    snap = await store.load();
    const rows = monthlyReconcileRows(snap, '2026-11');
    expect(rows.filter(({ account }) => account.name === '大戶卡').map(({ statement }) => [statement?.closeDate, statement?.doneAt != null]))
      .toEqual([['2026-11-15', true], ['2026-11-30', false]]);
    expect(rows.find(({ account }) => account.name === '大戶活存')?.statement).toBeNull();
    expect(monthlyReconcileRows(snap, '2026-10').find(({ account }) => account.name === '大戶活存')?.statement?.closeDate).toBe('2026-10-31');
  });

  it('每月清單依狀態、帳戶類型排序，銀行收支、轉帳及帳單明細皆算當期紀錄', () => {
    const bank = snap.accounts.find((account) => account.type === '銀行')!;
    const account = (name: string, type: '銀行' | '信用卡') => ({ ...(type === '銀行' ? bank : card()), id: name, name });
    const accounts = [account('無記錄卡', '信用卡'), account('已對卡', '信用卡'), account('未對卡', '信用卡'),
      account('未對銀行甲', '銀行'), account('已對銀行', '銀行'), account('無記錄銀行', '銀行'), account('未對銀行乙', '銀行')];
    const txn = snap.txns[0];
    const statement = (name: string, closeDate: string, doneAt: number | null) => ({ ...stmt(), account: name, id: name, closeDate, doneAt });
    const rows = monthlyReconcileRows({ accounts,
      statements: [statement('已對卡', '2026-11-15', 1), statement('已對銀行', '2026-11-30', 1), statement('無記錄銀行', '2026-11-30', null)],
      statementItems: [{ ...snap.statementItems[0], account: '未對銀行乙', closeDate: '2026-11-30', matched: [] }],
      txns: [
        { ...txn, id: 'income', account: '未對銀行甲', direction: '入', date: '2026-11-30', postedDate: null },
        { ...txn, id: 'transfer', account: '未對銀行甲', direction: '轉帳', toAccount: '未對卡', date: '2026-11-01', postedDate: null },
        { ...txn, id: 'next', account: '無記錄卡', date: '2026-11-16', postedDate: null },
      ],
    }, '2026-11');
    expect(rows.map(({ account, status }) => [account.name, status])).toEqual([
      ['未對銀行甲', '未對帳'], ['未對銀行乙', '未對帳'], ['未對卡', '未對帳'],
      ['已對銀行', '已對帳'], ['已對卡', '已對帳'], ['無記錄銀行', '本期無記帳'], ['無記錄卡', '本期無記帳'],
    ]);
  });

  it('信用卡依結帳日及入帳日判斷，月底短月、缺期、已配對其他期和拆付款皆正確', () => {
    const bank = snap.accounts.find((account) => account.type === '銀行')!;
    const accounts = [{ ...card(), name: '月底卡', closingDay: 31 }, { ...card(), name: '十五卡' },
      { ...card(), name: '另一張卡' }, { ...card(), name: '缺期卡' }, { ...bank, name: '拆付款銀行' }].map((a) => ({ ...a, id: a.name }));
    const old = { ...stmt(), id: 'old', account: '缺期卡', closeDate: '2025-12-15' };
    const txn = snap.txns[0];
    const activity = monthlyReconcileRows({ accounts, statements: [old],
      statementItems: [{ ...snap.statementItems[0], account: '另一張卡', closeDate: '2026-03-15', matched: ['matched'] }],
      txns: [
        { ...txn, account: '月底卡', date: '2026-01-31', postedDate: null },
        { ...txn, account: '十五卡', date: '2026-02-16', postedDate: '2026-02-17' },
        { ...txn, account: '十五卡', date: '2026-01-14', postedDate: '2026-01-16' },
        { ...txn, account: '缺期卡', date: '2026-01-01', postedDate: null },
        { ...txn, id: 'matched', account: '另一張卡', date: '2026-02-12', postedDate: null },
        { ...txn, account: null, date: '2026-02-28', postedDate: null, payments: [{ id: 'split', rowNumber: 2, account: '拆付款銀行', amount: 30, sort: 1 }] },
      ],
    }, '2026-02');
    const statuses = Object.fromEntries(activity.map(({ account, status, closeDate }) => [account.name, [status, closeDate]]));
    expect(statuses).toEqual({
      月底卡: ['本期無記帳', '2026-02-28'], 十五卡: ['未對帳', '2026-02-15'], 另一張卡: ['本期無記帳', '2026-02-15'],
      缺期卡: ['本期無記帳', '2026-02-15'], 拆付款銀行: ['未對帳', '2026-02-28'],
    });
  });

  it('新建銀行與信用卡預設列入，既有空白的帳戶需自行開啟', async () => {
    const backend = new LocalBackend(memoryStorage());
    await backend.append('moneyAccounts', [{ id: 'legacy', name: '舊銀行', type: '銀行', createdAt: 1, updatedAt: 1 }]);
    const legacyStore = new MoneyStore(backend);
    const legacySnap = await legacyStore.load();
    const legacy = legacySnap.accounts.find((a) => a.id === 'legacy')!;
    expect(monthlyReconcileRows(legacySnap, '2026-11')).toHaveLength(0);
    expect(monthlyReconcileRows(snap, '2026-11').map(({ account }) => account.type).sort()).toEqual(['信用卡', '銀行']);
    await legacyStore.saveAccount({ ...legacy, monthlyReconcile: true }, legacy);
    expect(monthlyReconcileRows(await legacyStore.load(), '2026-11').map(({ account }) => account.id)).toEqual(['legacy']);
    await legacyStore.saveAccount({ ...legacy, monthlyReconcile: false }, legacy);
    expect(monthlyReconcileRows(await legacyStore.load(), '2026-11')).toHaveLength(0);
  });

  it('交易對帳注記需有配對及完成期別，轉出與轉入帳戶分開判定', () => {
    const txn = { ...snap.txns[0], direction: '轉帳' as const, account: '大戶活存', toAccount: '大戶卡' };
    const cardStatement = stmt();
    const closeDate = '2026-11-30';
    const bankStatement = { ...cardStatement, account: '大戶活存', closeDate };
    const cardItem = { ...snap.statementItems[0], matched: [txn.id] };
    const bankItem = { ...cardItem, account: bankStatement.account, closeDate };
    const doneAt = at('2026-12-01 12:00');
    const index = () => reconciledAccountsByTxn({ statements: [cardStatement, bankStatement], statementItems: [cardItem, bankItem] });
    const status = () => txnReconcileStatus(txn, snap.accounts, index().get(txn.id));

    expect(status()).toBeNull();
    cardStatement.doneAt = doneAt;
    expect(index().get(txn.id)).toEqual(new Set(['大戶卡']));
    expect(status()).toBe('部分已對帳');
    bankStatement.doneAt = doneAt;
    expect(status()).toBe('已對帳');
    cardItem.matched = [NO_MATCH];
    bankItem.matched = [];
    expect(status()).toBeNull();
  });

  it('貼上時自動建立帳單（繳款期限依繳款日算）', () => {
    expect(snap.statements).toHaveLength(1);
    expect(stmt()).toMatchObject({ account: '大戶卡', closeDate: '2026-11-15', dueDate: '2026-12-03' });
  });

  it('自動配對：金額相同、日期 3 天內；補登、留到下一期、一起配對的建議', () => {
    const r = reconcile(snap, card(), stmt());
    expect(r.start).toBe('2026-10-15');
    expect(r.pairs.map((p) => [p.item.description, p.txns[0].amount, p.auto])).toEqual([
      ['全聯福利中心', 1280, true],
      ['NETFLIX', 390, true],
    ]);
    expect(r.itemsOnly.map((i) => i.description)).toEqual(['合併的一筆', '7-ELEVEN']);
    expect(r.txnsOnly.map((t) => t.amount)).toEqual([100, 200, 500]);
    const sug = r.suggestions.get(r.itemsOnly[0].id)!;
    expect(sug).toHaveLength(1);
    expect(sug[0].map((t) => t.amount)).toEqual([100, 200]);
  });

  it('手動配對、取消配對；完成對帳後填入帳日、學會帳單名稱；下一期不再出現已配對的', async () => {
    let r = reconcile(snap, card(), stmt());
    const combo = r.suggestions.get(r.itemsOnly[0].id)![0];
    await store.setItemMatch(r.itemsOnly[0], combo.map((t) => t.id));
    snap = await store.load();
    r = reconcile(snap, card(), stmt());
    expect(r.pairs).toHaveLength(3);
    expect(r.txnsOnly.map((t) => t.amount)).toEqual([500]);

    // 取消自動配對 → 不再自動配
    const netflix = r.pairs.find((p) => p.item.description === 'NETFLIX')!;
    await store.setItemMatch(netflix.item, [NO_MATCH]);
    snap = await store.load();
    r = reconcile(snap, card(), stmt());
    expect(r.pairs).toHaveLength(2);
    expect(r.itemsOnly.map((i) => i.description)).toContain('NETFLIX');
    await store.setItemMatch(netflix.item, []);
    snap = await store.load();
    r = reconcile(snap, card(), stmt());

    await store.finishReconcile(stmt(), r.pairs.map((p) => ({ item: p.item, txnIds: p.txns.map((t) => t.id) })));
    snap = await store.load();
    expect(stmt().doneAt).not.toBeNull();
    const px = snap.txns.find((t) => t.amount === 1280)!;
    expect(px.postedDate).toBe('2026-10-23');
    expect(px.statementText).toBe('全聯福利中心');
    // 合併配對的不填帳單名稱
    expect(snap.txns.find((t) => t.amount === 100)!.statementText).toBeNull();
    expect(storeForStatementText(snap.txns, ' 全聯福利中心 ')).toBe('全聯');

    // 下一期：500 那筆留下來，已配對的不出現
    await store.saveStatement('大戶卡', '2026-12-15');
    snap = await store.load();
    const next = reconcile(snap, card(), snap.statements[1]);
    expect(next.start).toBe('2026-11-15');
    expect(next.txnsOnly.map((t) => t.amount)).toEqual([500]);
  });

  it('補登：帶入日期、金額、帳單名稱；認得的帳單名稱帶入店家和分類', async () => {
    const r = reconcile(snap, card(), stmt());
    await store.finishReconcile(stmt(), r.pairs.map((p) => ({ item: p.item, txnIds: p.txns.map((t) => t.id) })));
    snap = await store.load();
    const f = itemToForm(snap, card(), { ...r.itemsOnly[1], description: '全聯福利中心' });
    expect(f).toMatchObject({ mode: '支出', account: '大戶卡', store: '全聯', statementText: '全聯福利中心' });
    expect(f.cats).toEqual([{ category: '食 / 三餐', amount: 85 }]);
    // 銀行：負 = 支出、正 = 收入
    const bank = snap.accounts.find((a) => a.name === '大戶活存')!;
    expect(itemToForm(snap, bank, { ...r.itemsOnly[1], amount: -85 })).toMatchObject({ mode: '支出', cats: [{ amount: 85 }] });
    expect(itemToForm(snap, bank, { ...r.itemsOnly[1], amount: 500 })).toMatchObject({ mode: '收入', cats: [{ amount: 500 }] });
  });

  it('繳卡費：選繳哪一期；繳清後明細變已繳', async () => {
    await store.saveStatement('大戶卡', '2026-11-15', { amountDue: 1670 });
    snap = await store.load();
    const r = reconcile(snap, card(), stmt());
    await store.finishReconcile(stmt(), r.pairs.map((p) => ({ item: p.item, txnIds: p.txns.map((t) => t.id) })));
    snap = await store.load();
    const px = snap.txns.find((t) => t.amount === 1280)!;
    expect(cardTxnStatus(snap, px, '大戶卡')).toBe('已出帳未繳');
    expect(cardTxnStatus(snap, snap.txns.find((t) => t.amount === 500)!, '大戶卡')).toBe('未出帳');
    expect(unpaidStatements(snap, '大戶卡').map((s) => s.closeDate)).toEqual(['2026-11-15']);

    const pay = formToTxn({ ...txnToForm({ ...snap.txns[0] }), mode: '轉帳', time: at('2026-12-01 09:00'), account: '大戶活存', toAccount: '大戶卡', amount: 1670, toAmount: null, statement: stmt().id });
    await store.saveTxn(pay);
    snap = await store.load();
    expect(snap.txns.find((t) => t.direction === '轉帳')!.statement).toBe(stmt().id);
    expect(cardTxnStatus(snap, px, '大戶卡')).toBe('已繳');
    expect(unpaidStatements(snap, '大戶卡')).toEqual([]);
  });

  it('一筆銀行扣款可分配到同機構多張卡，並支援同一期分次繳', async () => {
    await store.saveAccount({ ...base, name: '大戶卡 2', type: '信用卡', openingBalance: 0, closingDay: 20, dueDay: 8 });
    await store.saveAccount({ ...base, name: '別家卡', type: '信用卡', org: '台新銀行', openingBalance: 0, closingDay: 20, dueDay: 8 });
    await store.saveStatement('大戶卡', '2026-11-15', { amountDue: 1500 });
    await store.saveStatement('大戶卡 2', '2026-11-20', { amountDue: 800 });
    await store.saveStatement('別家卡', '2026-11-20', { amountDue: 500 });
    snap = await store.load();
    const first = snap.statements.find((s) => s.account === '大戶卡' && s.closeDate === '2026-11-15')!;
    const second = snap.statements.find((s) => s.account === '大戶卡 2')!;
    const other = snap.statements.find((s) => s.account === '別家卡')!;
    const makePay = (payments: { account: string; statement: string; amount: number }[]): TxnInput => ({
      time: at('2026-12-01 09:00'),
      direction: '轉帳',
      account: '大戶活存',
      amount: payments.reduce((n, x) => n + x.amount, 0),
      paidBy: null,
      currency: null,
      toAccount: null,
      toAmount: null,
      store: null,
      branch: null,
      statementText: null,
      note: '信用卡合併扣款',
      tagIds: [],
      lines: [],
      cardPayments: payments,
    });

    await store.saveTxn(
      makePay([
        { account: '大戶卡', statement: first.id, amount: 1000 },
        { account: '大戶卡 2', statement: second.id, amount: 800 },
      ]),
    );
    snap = await store.load();
    const pay = snap.txns.find((t) => t.cardPayments.length === 2)!;
    expect(pay).toMatchObject({ direction: '轉帳', account: '大戶活存', amount: 1800, toAccount: null, statement: null });
    expect(accountDelta(pay, '大戶活存')).toBe(-1800);
    expect(accountDelta(pay, '大戶卡')).toBe(1000);
    expect(accountDelta(pay, '大戶卡 2')).toBe(800);
    expect(statementPaid(first, snap.txns)).toBe(1000);
    expect(statementPaid(second, snap.txns)).toBe(800);

    await store.saveTxn(makePay([{ account: '大戶卡', statement: first.id, amount: 300 }]));
    snap = await store.load();
    expect(statementPaid(first, snap.txns)).toBe(1300);
    expect(unpaidStatements(snap, '大戶卡').some((s) => s.id === first.id)).toBe(true);

    const mixed = makePay([
      { account: '大戶卡', statement: first.id, amount: 200 },
      { account: '別家卡', statement: other.id, amount: 500 },
    ]);
    expect(checkTxn(mixed, { ...snap, statements: snap.statements }).join('、')).toContain('同一家發卡機構');
    await expect(store.saveTxn(mixed)).rejects.toThrow('同一家發卡機構');
  });

  it('帳戶改名：帳單、帳單明細一起改', async () => {
    await store.saveAccount({ ...card(), name: '大戶 信用卡' }, card());
    snap = await store.load();
    expect(snap.statements[0].account).toBe('大戶 信用卡');
    expect(snap.statementItems.every((i) => i.account === '大戶 信用卡')).toBe(true);
    expect(snap.issues).toEqual([]);
  });

  it('負數帳單可分次抵扣、重新載入並避免重複使用', async () => {
    await store.saveAccount({ ...base, name: '抵扣卡', type: '信用卡', openingBalance: 0 });
    const debit = await store.saveStatement('大戶卡', '2026-12-15', { amountDue: 1000 });
    const credit = await store.saveStatement('抵扣卡', '2026-12-15', { amountDue: -500 });
    const makePay = (charge: number, offset: number) => formToTxn({
      ...txnToForm(snap.txns[0]), mode: '轉帳', time: at('2026-12-28 09:00'), account: '大戶活存', toAccount: null, toAmount: null,
      cardPayments: [{ account: debit.account, statement: debit.id, amount: charge }, { account: credit.account, statement: credit.id, amount: offset }],
    });
    expect(statementPaymentRemaining(credit, snap.txns)).toBe(-500);
    const id = await store.saveTxn(makePay(600, -200));
    snap = await store.load();
    expect(snap.issues).toEqual([]);
    const payment = snap.txns.find((t) => t.id === id)!;
    expect(payment.amount).toBe(400);
    expect(accountDelta(payment, debit.account)).toBe(600);
    expect(accountDelta(payment, credit.account)).toBe(-200);
    expect(accountDelta(payment, '大戶活存')).toBe(-400);
    expect(statementPaymentRemaining(credit, snap.txns)).toBe(-300);
    await expect(store.saveTxn(makePay(400, -301))).rejects.toThrow('可抵扣金額已變更');
    await expect(store.saveTxn(makePay(400, 100))).rejects.toThrow('負數帳單請填負數');
    await store.saveTxn(makePay(600, -250), payment);
    snap = await store.load();
    expect(statementPaymentRemaining(credit, snap.txns)).toBe(-250);
    await store.saveTxn(makePay(250, -250));
    snap = await store.load();
    expect(snap.issues).toEqual([]);
    expect(statementPaymentRemaining(credit, snap.txns)).toBe(0);
    expect(unpaidStatements(snap, credit.account)).toEqual([]);
    expect(snap.txns.some((t) => t.direction === '轉帳' && t.amount === 0)).toBe(true);
    await expect(store.saveTxn(makePay(100, -1))).rejects.toThrow('可抵扣金額已變更');
  });
});

describe('月底盤點', () => {
  it('提醒期間：月底當天起到下個月 10 號', () => {
    expect(stocktakeWindow('2026-11-30')).toEqual({ month: '2026-11', from: '2026-11-30', to: '2026-12-10' });
    expect(stocktakeWindow('2026-12-10')).toEqual({ month: '2026-11', from: '2026-11-30', to: '2026-12-10' });
    expect(stocktakeWindow('2026-12-11')).toBeNull();
    expect(stocktakeWindow('2026-11-29')).toBeNull();
    expect(stocktakeWindow('2027-01-05')).toEqual({ month: '2026-12', from: '2026-12-31', to: '2027-01-10' });
  });

  it('盤點、差額（原本 / 現在）、補登後重算、調整差額；盤點完就不提醒', async () => {
    const store = new MoneyStore(new LocalBackend(memoryStorage()));
    await store.load();
    await store.saveAccount({ ...base, name: '台幣現金', type: '現金', org: null, openingBalance: 5000 });
    await store.saveAccount({ ...base, name: '大戶卡', type: '信用卡', openingBalance: 0 });
    await store.saveAccount({ ...base, name: '舊帳戶', type: '銀行', openingDate: null, openingBalance: null, monthlyCheck: false });
    await store.ensureCategories(['食', '食 / 三餐'], '支出');
    await store.saveTxn(spend('2026-11-10 12:00', 300, '台幣現金'));
    await store.saveTxn(spend('2026-11-10 12:00', 1000, '大戶卡'));
    await store.saveTxn(spend('2026-12-01 12:00', 50, '台幣現金')); // 月底之後，不算進 11/30 的餘額
    let snap = await store.load();
    let st = stocktakeStatus(snap, '2026-12-02')!;
    expect(st.pending.map((a) => a.name)).toEqual(['台幣現金', '大戶卡']);

    await store.saveBalanceCheck('台幣現金', '2026-11-30', 4500);
    await store.saveBalanceCheck('大戶卡', '2026-11-30', 1000);
    snap = await store.load();
    const cash = snap.accounts.find((a) => a.name === '台幣現金')!;
    const chk = snap.balanceChecks.find((c) => c.account === '台幣現金')!;
    expect(chk.bookSnapshot).toBe(4700);
    expect(checkDiff(cash, chk, snap.txns)).toEqual({ original: -200, now: -200 });
    expect(checkDiff(snap.accounts.find((a) => a.name === '大戶卡')!, snap.balanceChecks.find((c) => c.account === '大戶卡')!, snap.txns)).toEqual({ original: 0, now: 0 });
    st = stocktakeStatus(snap, '2026-12-02')!;
    expect(st.pending).toEqual([]);

    // 補登漏記的 150 → 現在差 −50
    await store.saveTxn(spend('2026-11-20 12:00', 150, '台幣現金'));
    snap = await store.load();
    expect(checkDiff(cash, chk, snap.txns)).toEqual({ original: -200, now: -50 });
    // 找不到原因 → 調整差額
    await store.adjustBalance(chk);
    snap = await store.load();
    expect(checkDiff(cash, chk, snap.txns).now).toBe(0);
    const adj = snap.txns.find((t) => t.note?.startsWith('盤點調整'))!;
    expect(adj).toMatchObject({ direction: '出', amount: 50, date: '2026-11-30', lines: [{ kind: '支出', amount: 50 }] });
    expect(bookBalance(cash, snap.txns, '2026-11-30')).toBe(4500);

    // 信用卡：實際欠比較多 → 調整是「出」
    await store.saveBalanceCheck('大戶卡', '2026-11-30', 1200);
    snap = await store.load();
    await store.adjustBalance(snap.balanceChecks.at(-1)!);
    snap = await store.load();
    expect(bookBalance(snap.accounts.find((a) => a.name === '大戶卡')!, snap.txns, '2026-11-30')).toBe(1200);
    expect(snap.txns.find((t) => t.account === '大戶卡' && t.note?.startsWith('盤點調整'))).toMatchObject({ direction: '出', amount: 200, lines: [{ kind: '支出', amount: 200 }] });

    // 現金實際較多 → 調整是收入，重複按調整也不再產生紀錄。
    await store.saveBalanceCheck('台幣現金', '2026-11-30', 4530);
    snap = await store.load();
    const latestCashCheck = snap.balanceChecks.at(-1)!;
    await store.adjustBalance(latestCashCheck);
    await store.adjustBalance(latestCashCheck);
    snap = await store.load();
    expect(snap.txns.filter((t) => t.note?.startsWith('盤點調整'))).toHaveLength(3);
    expect(snap.txns.find((t) => t.account === '台幣現金' && t.direction === '入')).toMatchObject({ amount: 30, lines: [{ kind: '收入', amount: 30 }] });
    expect(bookBalance(cash, snap.txns, '2026-11-30')).toBe(4530);
    expect(monthStats(snap.txns, snap.categories, snap.accounts, '2026-11')[0]).toMatchObject({ expense: 1700, income: 30 });

    // 沒有期初餘額：用盤點金額當期初
    await store.setOpeningFromCheck('舊帳戶', '2026-11-30', 8000);
    snap = await store.load();
    expect(bookBalance(snap.accounts.find((a) => a.name === '舊帳戶')!, snap.txns, '2026-12-02')).toBe(8000);
    expect(snap.issues).toEqual([]);
  });

  it('舊盤點調整依原出入納入收支及預算，可編輯分類而保留編號與餘額', async () => {
    const backend = new LocalBackend(memoryStorage());
    const store = new MoneyStore(backend);
    await store.load();
    await store.saveAccount({ ...base, name: '錢包', type: '現金', org: null, openingBalance: 1000 });
    await store.ensureCategories(['盤點支出'], '支出');
    await store.ensureCategories(['盤點收入'], '收入');
    await store.saveBudget({ name: '日常', ideal: 100, basic: 100, monthly: true, goal: null, archived: false, note: null });
    await backend.append('moneyTransactions', [
      { id: 'old-out', date: '2026-11-30', direction: '出', account: '錢包', amount: 5, note: '盤點調整（找不到原因的差額）' },
      { id: 'old-in', date: '2026-11-30', direction: '入', account: '錢包', amount: 12, note: '盤點調整' },
      { id: 'old-uncategorized', date: '2026-11-30', direction: '出', account: '錢包', amount: 3, note: '盤點調整' },
    ]);
    await backend.append('moneyLines', [
      { id: 'line-out', transaction: 'old-out', kind: '調整', amount: 5, category: '盤點支出', budget: '日常', note: '舊明細備註' },
      { id: 'line-in', transaction: 'old-in', kind: '調整', amount: 12, category: '盤點收入', budget: '日常' },
      { id: 'line-uncategorized', transaction: 'old-uncategorized', kind: '調整', amount: 3, category: '盤點收入' },
    ]);
    let snap = await store.load();
    expect(snap.issues).toEqual([]);
    const out = snap.txns.find((t) => t.id === 'old-out')!;
    const income = snap.txns.find((t) => t.id === 'old-in')!;
    const uncategorized = snap.txns.find((t) => t.id === 'old-uncategorized')!;
    expect(out.lines).toMatchObject([{ id: 'line-out', kind: '支出', amount: 5, category: '盤點支出', budget: '日常', note: '舊明細備註' }]);
    expect(income.lines).toMatchObject([{ id: 'line-in', kind: '收入', amount: 12, category: '盤點收入', budget: '日常' }]);
    expect(uncategorized.lines).toMatchObject([{ id: 'line-uncategorized', kind: '支出', amount: 3, category: null }]);
    expect(monthStats(snap.txns, snap.categories, snap.accounts, '2026-11')[0]).toMatchObject({ expense: 8, income: 12, realExpense: 8, realIncome: 12 });
    expect(moneyDayTotals(snap, '2026-11-30')).toEqual({ expense: 8, income: 12 });
    expect(budgetMonth(snap, '2026-11').rows[0]).toMatchObject({ used: 5, income: 12 });
    expect(bookBalance(snap.accounts[0], snap.txns, '2026-11-30')).toBe(1004);
    expect((await backend.read('moneyLines')).every((row) => row.values.kind === '調整')).toBe(true);
    const draft = txnToForm(uncategorized);
    expect(draft.mode).toBe('支出');
    draft.cats[0] = { ...draft.cats[0], category: '盤點支出', budget: '日常' };
    await store.saveTxn(formToTxn(draft), uncategorized);
    snap = await store.load();
    expect(snap.txns.find((t) => t.id === 'old-uncategorized')?.lines[0]).toMatchObject({ id: 'line-uncategorized', kind: '支出', category: '盤點支出', budget: '日常' });
    expect(budgetMonth(snap, '2026-11').rows[0]).toMatchObject({ used: 8, income: 12 });
    expect(bookBalance(snap.accounts[0], snap.txns, '2026-11-30')).toBe(1004);
    expect((await backend.read('moneyLines')).find((row) => row.values.id === 'line-uncategorized')?.values.kind).toBe('支出');
  });
});

describe('分類的常用備註', () => {
  it('用最多次的在前；「、」分開各算一個；不夠時補上一層的；自動產生的不算', async () => {
    const store = new MoneyStore(new LocalBackend(memoryStorage()));
    await store.load();
    await store.saveAccount({ ...base, name: '台幣現金', type: '現金', org: null, openingBalance: 5000 });
    await store.ensureCategories(['食', '食 / 三餐', '食 / 三餐 / 早餐', '食 / 三餐 / 午餐', '食 / 飲料點心'], '支出');
    const eat = (time: string, cat: string, note: string) =>
      store.saveTxn({ ...spend(time, 100, '台幣現金'), note, lines: [{ kind: '支出', amount: 100, category: cat }] });
    await eat('2026-11-01 08:00', '食 / 三餐 / 早餐', '蛋餅');
    await eat('2026-11-02 08:00', '食 / 三餐 / 早餐', '蛋餅、豆漿');
    await eat('2026-11-03 08:00', '食 / 三餐 / 早餐', '1/3 期：豆漿');
    await eat('2026-11-03 12:00', '食 / 三餐 / 午餐', '便當');
    await eat('2026-11-04 12:00', '食 / 三餐 / 午餐', '和同事聚餐');
    await eat('2026-11-04 15:00', '食 / 飲料點心', '珍奶');
    await eat('2026-11-05 12:00', '食 / 三餐 / 午餐', '樂 / 數位 國外交易服務費');
    const snap = await store.load();
    expect(noteSuggestions(snap.txns, ['食 / 三餐 / 早餐'])).toEqual(['豆漿', '蛋餅', '和同事聚餐', '便當']);
    expect(noteSuggestions(snap.txns, ['食 / 三餐 / 早餐'], 8, 2)).toEqual(['豆漿', '蛋餅']);
    expect(noteSuggestions(snap.txns, [])).toEqual([]);
  });

  it('拆成多個分類時，每一行明細的備註只算那一行的分類；存檔後留著', async () => {
    const store = new MoneyStore(new LocalBackend(memoryStorage()));
    await store.load();
    await store.saveAccount({ ...base, name: '台幣現金', type: '現金', org: null, openingBalance: 5000 });
    await store.ensureCategories(['食 / 食材', '住 / 日用品'], '支出');
    await store.saveTxn({
      ...spend('2026-11-01 18:00', 1280, '台幣現金'),
      note: '全聯',
      lines: [
        { kind: '支出', amount: 800, category: '食 / 食材', note: '牛肉、雞蛋' },
        { kind: '支出', amount: 480, category: '住 / 日用品', note: '衛生紙' },
      ],
    });
    const snap = await store.load();
    expect(snap.txns[0].lines.map((l) => l.note)).toEqual(['牛肉、雞蛋', '衛生紙']);
    expect(txnToForm(snap.txns[0]).cats.map((c) => c.note)).toEqual(['牛肉、雞蛋', '衛生紙']);
    expect(noteSuggestions(snap.txns, ['食 / 食材'], 8, 1)).toEqual(['牛肉', '雞蛋', '全聯']);
    expect(noteSuggestions(snap.txns, ['住 / 日用品'], 8, 1)).toEqual(['衛生紙', '全聯']);
  });
});
