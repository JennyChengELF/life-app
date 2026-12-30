import { beforeEach, describe, expect, it } from 'vitest';
import { addTestCategories } from './helpers';
import type { Account, EntryForm, MoneySnapshot, Txn } from '../src';
import {
  accountBalance,
  accountDelta,
  accountLabel,
  accountMatches,
  advancePaymentAmount,
  canCopyTxn,
  categoryBreakdown,
  categoryMonths,
  moneyDayTotals,
  moneyEntries,
  monthlyTotals,
  parseEditHash,
  pendingAdvances,
  openRepaymentDebts,
  repaymentInput,
  categoryTree,
  checkTxn,
  copyTxnForm,
  MAX_CATEGORY_DEPTH,
  frequentCategories,
  DEFAULT_CATEGORIES,
  emptyForm,
  estimateFee,
  feeCategoryOf,
  feeTxnFrom,
  findFeeTxn,
  isFeeTxn,
  isRecordOnlyTxn,
  fmtMoney,
  formToTxn,
  installmentTxns,
  installmentConversionIssue,
  lastCategoryOfStore,
  recentStores,
  LocalBackend,
  memoryStorage,
  MoneyStore,
  NO_MATCH,
  monthStats,
  parseDateTimeText,
  personBalances,
  personRelatedMoney,
  splitEven,
  txnMissingCategory,
  txnMyNet,
  txnRepaymentLines,
  txnTitle,
  txnToForm,
  twdRate,
  agreedDebtRate,
  repaymentQuote,
} from '../src';

const at = (s: string) => parseDateTimeText(s)!;

const refs = {
  accounts: [
    { name: '大戶信用卡', currency: 'TWD' },
    { name: '台幣現金', currency: 'TWD' },
    { name: '日圓現金', currency: 'JPY' },
    { name: '美元活存', currency: 'USD' },
  ],
  categories: [
    { path: '食 / 三餐', kind: '支出' as const },
    { path: '住 / 日用品', kind: '支出' as const },
    { path: '人情 / 送禮', kind: '支出' as const },
    { path: '薪資', kind: '收入' as const },
    { path: '投資買進', kind: '支出' as const },
  ],
  people: [{ name: '小明' }, { name: '小華' }],
};

function form(patch: Partial<EntryForm>): EntryForm {
  return { ...emptyForm(patch.mode ?? '支出', at('2026-11-18 12:00')), dateOnly: false, ...patch };
}

/** 表單 → 交易 → 表單 */
function roundTrip(f: EntryForm) {
  const t = formToTxn(f);
  expect(checkTxn(t, refs)).toEqual([]);
  const txn: Txn = {
    ...t,
    rowNumber: 2,
    id: 'T',
    date: '2026-11-18',
    createdVia: 'money',
    postedDate: null,
    statement: t.statement ?? null,
    cardPayments: [],
    payments: t.payments?.map((x, i) => ({ id: `P${i}`, rowNumber: i + 2, sort: i + 1, account: x.account!, amount: x.amount! })),
    lines: t.lines.map((l, i) => ({
      rowNumber: 2 + i,
      id: `L${i}`,
      transaction: 'T',
      sort: i + 1,
      category: l.category ?? null,
      person: l.person ?? null,
      budget: null,
      note: l.note ?? null,
      kind: l.kind,
      amount: l.amount,
    })),
  };
  return { t, txn, back: txnToForm(txn) };
}

describe('帳戶搜尋', () => {
  const card = { name: '旅遊卡', org: '測試銀行', last4: '1234', currency: 'TWD' };
  const usd = { name: '外幣活存', org: '測試銀行', last4: null, currency: 'USD' };
  it('比對名稱、機構、後四碼、幣別，部分文字、不分大小寫，每個字都要對到', () => {
    expect(accountMatches(card, '旅遊')).toBe(true);
    expect(accountMatches(card, '測試')).toBe(true);
    expect(accountMatches(card, '234')).toBe(true);
    expect(accountMatches(usd, 'usd')).toBe(true);
    expect(accountMatches(usd, '測試 usd')).toBe(true);
    expect(accountMatches(card, '測試 usd')).toBe(false);
    expect(accountMatches(card, '  ')).toBe(true);
    expect(accountMatches(usd, '1234')).toBe(false);
  });
});

describe('金額', () => {
  it('平分：零頭由付錢的人負擔', () => {
    expect(splitEven(1000, 3, 0)).toEqual([334, 333, 333]);
    expect(splitEven(1000, 3, 2)).toEqual([333, 333, 334]);
    expect(splitEven(900, 3, 0)).toEqual([300, 300, 300]);
    expect(splitEven(10, 3, 1, 'USD')).toEqual([3.33, 3.34, 3.33]);
  });
  it('顯示：新台幣整數、美元兩位小數', () => {
    expect(fmtMoney(15521.6)).toBe('NT$15,522');
    expect(fmtMoney(-15521.6)).toBe('−NT$15,522');
    expect(fmtMoney(15521.6, 'TWD', false)).toBe('15,522');
    expect(fmtMoney(12.9, 'USD')).toBe('US$ 12.90');
    expect(fmtMoney(-4500, 'JPY')).toBe('−¥ 4,500');
  });
  it('投資平均成本可顯示 5 位，缺值維持空缺', () => {
    expect(fmtMoney(15.522, 'TWD', true, 5)).toBe('NT$15.52200');
    expect(fmtMoney(10.005002, 'USD', true, 5)).toBe('US$ 10.00500');
    expect(fmtMoney(null, 'TWD', true, 5)).toBe('—');
  });
});

describe('表單 ↔ 交易', () => {
  it('支出拆兩類：交易出 1,280，明細兩筆支出', () => {
    const { t, back } = roundTrip(
      form({ account: '大戶信用卡', cats: [{ category: '食 / 三餐', amount: 800 }, { category: '住 / 日用品', amount: 480 }] }),
    );
    expect(t).toMatchObject({ direction: '出', amount: 1280 });
    expect(t.lines.map((l) => [l.kind, l.amount])).toEqual([
      ['支出', 800],
      ['支出', 480],
    ]);
    expect(back.mode).toBe('支出');
    expect(back.cats).toHaveLength(2);
  });
  it('聚餐我付 1,000，和小明各半：支出 500＋他欠我 500（分帳）', () => {
    const { t, back } = roundTrip(
      form({ account: '台幣現金', cats: [{ category: '食 / 三餐', amount: 500 }], shares: [{ person: '小明', amount: 500 }] }),
    );
    expect(t.amount).toBe(1000);
    expect(t.lines[1]).toMatchObject({ kind: '他欠我', person: '小明', amount: 500 });
    expect(back).toMatchObject({ mode: '支出', shares: [{ person: '小明', amount: 500 }] });
  });
  it('小明先幫我付：沒帳戶，支出＋我欠他', () => {
    const { t, back } = roundTrip(form({ paidBy: '小明', cats: [{ category: '食 / 三餐', amount: 500 }] }));
    expect(t).toMatchObject({ direction: null, account: null, amount: null, paidBy: '小明' });
    expect(t.lines[1]).toMatchObject({ kind: '我欠他', person: '小明', amount: 500 });
    expect(back).toMatchObject({ mode: '支出', paidBy: '小明' });
  });
  it('購物同時記折抵收入：支出 1,000、收入 100，帳戶實際支出 900', () => {
    const { t, txn, back } = roundTrip(
      form({
        account: '台幣現金',
        cats: [{ category: '住 / 日用品', amount: 1000, note: '購物' }],
        counterCats: [{ category: '薪資', amount: 100, note: '滿千折百', budget: '小確幸' }],
      }),
    );
    expect(t).toMatchObject({ direction: '出', amount: 900 });
    expect(t.lines).toEqual([
      { kind: '支出', amount: 1000, category: '住 / 日用品', note: '購物', budget: null },
      { kind: '收入', amount: 100, category: '薪資', note: '滿千折百', budget: '小確幸' },
    ]);
    expect(back).toMatchObject({
      mode: '支出',
      cats: [{ category: '住 / 日用品', amount: 1000 }],
      counterCats: [{ category: '薪資', amount: 100 }],
    });
    expect(monthStats([txn], [], refs.accounts, '2026-11')[0]).toMatchObject({ expense: 1000, income: 100 });
  });
  it('薪資同時記扣除支出：收入 60,000、勞健保 2,000，帳戶實際入帳 58,000', () => {
    const { t, back } = roundTrip(
      form({
        mode: '收入',
        account: '台幣現金',
        cats: [{ category: '薪資', amount: 60000 }],
        counterCats: [{ category: '住 / 日用品', amount: 2000, note: '勞保／健保' }],
      }),
    );
    expect(t).toMatchObject({ direction: '入', amount: 58000 });
    expect(t.lines.map((l) => [l.kind, l.amount])).toEqual([
      ['收入', 60000],
      ['支出', 2000],
    ]);
    expect(back).toMatchObject({ mode: '收入', counterCats: [{ category: '住 / 日用品', amount: 2000, note: '勞保／健保' }] });
  });
  it('明確輸入 0 可當純記錄；空白仍提示，轉帳與人物明細仍須大於 0', () => {
    const zero = roundTrip(form({ account: null, store: '備忘店家', cats: [{ category: '食 / 三餐', amount: 0, note: '只記這次去過' }] }));
    expect(zero.t).toMatchObject({ direction: '出', account: null, amount: 0 });
    expect(zero.t.lines).toMatchObject([{ kind: '支出', amount: 0 }]);
    expect(isRecordOnlyTxn(zero.txn)).toBe(true);
    expect(txnMyNet(zero.txn)).toEqual({ expense: 0, income: 0 });
    expect(zero.back).toMatchObject({ mode: '支出', cats: [{ amount: 0 }] });

    const blank = checkTxn(formToTxn(form({ account: null, cats: [{ category: '食 / 三餐', amount: null }] })), refs).join('；');
    expect(blank).toContain('請填金額');
    expect(checkTxn(formToTxn(form({ mode: '轉帳', account: '台幣現金', toAccount: '日圓現金', amount: 0 })), refs).join()).toContain('請填金額');
    expect(checkTxn(formToTxn(form({ account: '台幣現金', cats: [], shares: [{ person: '小明', amount: 0 }] })), refs).join()).toContain('正數');
  });
  it('收入與支出互抵為 0 可不選帳戶，且不列入收支統計', () => {
    const mixed = roundTrip(
      form({
        account: null,
        cats: [{ category: '住 / 日用品', amount: 100 }],
        counterCats: [{ category: '薪資', amount: 100 }],
      }),
    );
    expect(mixed.t).toMatchObject({ direction: '出', account: null, amount: 0 });
    expect(isRecordOnlyTxn(mixed.txn)).toBe(true);
    expect(monthStats([mixed.txn], [], refs.accounts, '2026-11')).toEqual([]);
  });
  it('收入、轉帳、借錢、還款、不用還了', () => {
    expect(roundTrip(form({ mode: '收入', account: '台幣現金', cats: [{ category: '薪資', amount: 60000 }] })).back.mode).toBe('收入');
    const tr = roundTrip(form({ mode: '轉帳', account: '台幣現金', toAccount: '日圓現金', amount: 10500, toAmount: 50000 }));
    expect(tr.t).toMatchObject({ direction: '轉帳', toAmount: 50000, lines: [] });
    expect(tr.back).toMatchObject({ mode: '轉帳', toAccount: '日圓現金' });
    // 2026-11-19：借錢＝支出 / 收入只選人物（不分借款 / 代墊，備註可寫）
    const lend = roundTrip(form({ account: '台幣現金', cats: [], shares: [{ person: '小明', amount: 5000, note: '借款' }] }));
    expect(lend.t).toMatchObject({ direction: '出', amount: 5000, lines: [{ kind: '他欠我', person: '小明', note: '借款' }] });
    expect(lend.back).toMatchObject({ mode: '支出', cats: [], shares: [{ person: '小明', amount: 5000, note: '借款' }] });
    expect(txnTitle(lend.txn)).toBe('小明 欠我');
    const borrow = roundTrip(form({ mode: '收入', account: '台幣現金', cats: [], shares: [{ person: '小明', amount: 300 }] }));
    expect(borrow.t).toMatchObject({ direction: '入', amount: 300, lines: [{ kind: '我欠他', person: '小明' }] });
    expect(borrow.back).toMatchObject({ mode: '收入', shares: [{ person: '小明', amount: 300 }] });
    expect(txnTitle(borrow.txn)).toBe('我欠 小明');
    const repay = roundTrip(form({ mode: '還款', sub: '他還我', account: '台幣現金', person: '小明', amount: 500 }));
    expect(repay.t).toMatchObject({ direction: '入', lines: [{ kind: '他還我' }] });
    expect(txnTitle(repay.txn)).toBe('小明 還我');
    expect(txnRepaymentLines(repay.txn)).toMatchObject([{ kind: '他還我', person: '小明', amount: 500 }]);
    const pay = roundTrip(form({ mode: '還款', sub: '我還他', account: '美元活存', person: '小明', amount: 7.25 }));
    expect(txnRepaymentLines(pay.txn)).toMatchObject([{ kind: '我還他', person: '小明', amount: 7.25 }]);
    expect(txnMyNet(pay.txn)).toEqual({ expense: 0, income: 0 });
    const forgive = roundTrip(form({ mode: '不用還了', sub: '他還我', person: '小明', amount: 300, cats: [{ category: '人情 / 送禮', amount: null }] }));
    expect(forgive.t.lines.map((l) => l.kind)).toEqual(['支出', '他還我']);
    expect(forgive.back).toMatchObject({ mode: '不用還了', person: '小明', amount: 300 });
    expect(txnRepaymentLines(forgive.txn)).toEqual([]);
  });
});

describe('複製交易', () => {
  it('複製成新草稿，保留使用者內容並改時間；清除帳單配對、帳單文字與標籤', () => {
    const original = roundTrip(form({
      time: at('2026-11-01 08:00'),
      account: '台幣現金',
      store: '早餐店',
      branch: '站前店',
      note: '整筆備註',
      tagIds: ['旅行'],
      cats: [{ category: '食 / 三餐', amount: 80, note: '蛋餅', budget: '日常' }],
      shares: [{ person: '小明', amount: 20, note: '幫忙買' }],
    })).txn;
    original.statement = 'statement-1';
    original.statementText = '帳單上的店名';
    original.lines[0].budget = '日常';
    const copied = copyTxnForm(original, at('2026-11-21 13:30'));

    expect(copied).toMatchObject({
      mode: '支出',
      time: at('2026-11-21 13:30'),
      account: '台幣現金',
      store: '早餐店',
      branch: '站前店',
      note: '整筆備註',
      tagIds: [],
      statement: null,
      statementText: null,
      cats: [{ category: '食 / 三餐', amount: 80, note: '蛋餅', budget: '日常' }],
      shares: [{ person: '小明', amount: 20, note: '幫忙買' }],
    });
  });

  it('系統產生的手續費、分期、定存與盤點調整不提供複製', () => {
    const regular = roundTrip(form({ account: '台幣現金', cats: [{ category: '食 / 三餐', amount: 100 }] })).txn;
    const fee = { ...regular, lines: regular.lines.map((line) => ({ ...line, category: '食 / 國外交易手續費' })) };
    const installment = { ...regular, note: '1/6 期：手機' };
    const deposit = { ...regular, note: '開定存' };
    const adjustment = { ...regular, lines: regular.lines.map((line) => ({ ...line, kind: '調整' as const, category: null })) };

    expect(canCopyTxn(regular)).toBe(true);
    expect(canCopyTxn(fee)).toBe(false);
    expect(canCopyTxn(installment)).toBe(false);
    expect(canCopyTxn(deposit)).toBe(false);
    expect(canCopyTxn(adjustment)).toBe(false);
    expect(() => copyTxnForm(fee, Date.now())).toThrow('系統產生');
  });
});

describe('檢查', () => {
  it('明細加總對不上、分類不存在、轉帳不同幣別沒填轉入金額', () => {
    const bad = formToTxn(form({ account: '台幣現金', cats: [{ category: '食 / 三餐', amount: 500 }] }));
    expect(checkTxn({ ...bad, amount: 600 }, refs)[0]).toContain('對不上');
    expect(checkTxn(formToTxn(form({ account: '台幣現金', cats: [{ category: '不存在', amount: 5 }] })), refs)[0]).toContain('不在分類清單');
    expect(checkTxn(formToTxn(form({ mode: '轉帳', account: '台幣現金', toAccount: '日圓現金', amount: 100 })), refs)[0]).toContain('請填轉入金額');
    expect(checkTxn(formToTxn(form({ account: null, cats: [{ category: '食 / 三餐', amount: 5 }] })), refs)).toContain('沒有填帳戶');
  });
  it('新台幣要整數、美元可以小數', () => {
    expect(checkTxn(formToTxn(form({ account: '台幣現金', cats: [{ category: '食 / 三餐', amount: 1.5 }] })), refs).join()).toContain('整數');
    expect(checkTxn(formToTxn(form({ account: '美元活存', cats: [{ category: '食 / 三餐', amount: 12.99 }] })), refs)).toEqual([]);
  });
});

describe('計算', () => {
  const txn = (patch: Partial<Txn>): Txn => ({
    rowNumber: 2,
    id: 'x',
    time: at('2026-11-10 12:00'),
    date: '2026-11-10',
    direction: '出',
    account: '大戶信用卡',
    amount: 100,
    paidBy: null,
    currency: null,
    toAccount: null,
    toAmount: null,
    store: null,
    branch: null,
    statementText: null,
    note: null,
    tagIds: [],
    createdVia: 'money',
    postedDate: null,
    statement: null,
    cardPayments: [],
    lines: [],
    ...patch,
  });
  const line = (kind: Txn['lines'][number]['kind'], amount: number, patch: Partial<Txn['lines'][number]> = {}) => ({
    rowNumber: 2,
    id: 'l',
    transaction: 'x',
    kind,
    amount,
    category: null,
    person: null,
    budget: null,
    note: null,
    sort: 1,
    ...patch,
  });
  const card: Account = {
    rowNumber: 2,
    id: 'a',
    name: '大戶信用卡',
    type: '信用卡',
    currency: 'TWD',
    org: '永豐銀行',
    last4: '5009',
    openingDate: '2026-11-01',
    openingBalance: 2000,
    closingDay: 25,
    dueDay: 10,
    fxFeeRate: null,
    expiryDate: null,
    monthlyCheck: true,
    archived: false,
    sort: 1,
    note: null,
  };

  it('信用卡餘額：期初欠 2,000、刷 100、繳 1,500 → −600（欠 600）；期初當天的不算', () => {
    const txns = [
      txn({ amount: 100 }),
      txn({ direction: '轉帳', account: '台幣活存', toAccount: '大戶信用卡', amount: 1500, date: '2026-11-12' }),
      txn({ amount: 999, date: '2026-11-01' }),
    ];
    expect(accountBalance(card, txns)).toBe(-600);
    expect(accountBalance({ ...card, openingDate: null, openingBalance: null }, txns)).toBeNull();
  });

  it('每個人的淨額：代墊＋借錢合在一起，還款扣掉；外幣分開', () => {
    const accts = [{ name: '大戶信用卡', currency: 'TWD' }, { name: '日圓現金', currency: 'JPY' }];
    const txns = [
      txn({ lines: [line('支出', 500), line('他欠我', 500, { person: '小明' })] }),
      txn({ lines: [line('他欠我', 5000, { person: '小明' })] }),
      txn({ direction: null, account: null, paidBy: '小明', lines: [line('支出', 200), line('我欠他', 200, { person: '小明' })] }),
      txn({ direction: '入', lines: [line('他還我', 1000, { person: '小明' })] }),
      txn({ account: '日圓現金', lines: [line('他欠我', 4500, { person: '小明' })] }),
    ];
    const b = personBalances(txns, accts);
    expect(b.find((x) => x.currency === 'TWD')).toMatchObject({ person: '小明', net: 4300 });
    expect(b.find((x) => x.currency === 'JPY')).toMatchObject({ net: 4500 });
  });

  it('月統計：總收支、實際收支（扣投資類），依第一層分類', () => {
    const cats = [{ path: '投資買進', isInvest: true }, { path: '食 / 三餐', isInvest: false }];
    const txns = [
      txn({ lines: [line('支出', 300, { category: '食 / 三餐' }), line('支出', 10000, { category: '投資買進' })] }),
      txn({ direction: '入', lines: [line('收入', 60000, { category: '薪資' })] }),
      txn({ date: '2026-10-31', lines: [line('支出', 50, { category: '食 / 三餐' })] }),
    ];
    const [s] = monthStats(txns, cats, [{ name: '大戶信用卡', currency: 'TWD' }], '2026-11');
    expect(s).toMatchObject({ currency: 'TWD', expense: 10300, realExpense: 300, income: 60000, realIncome: 60000 });
    expect(s.expenseByTop[0]).toEqual({ name: '投資買進', amount: 10000 });
  });
});

describe('常用分類', () => {
  const expense = (time: string, category: string) => roundTrip(form({ time: at(time), account: '台幣現金', cats: [{ category, amount: 100 }] })).txn;
  const income = (time: string) => roundTrip(form({ mode: '收入', time: at(time), account: '台幣現金', cats: [{ category: '薪資', amount: 100 }] })).txn;

  it('最近 90 天依使用次數排序，支出收入分開；同次數以最近使用優先', () => {
    const txns = [
      expense('2026-11-20 12:00', '住 / 日用品'),
      expense('2026-11-19 12:00', '食 / 三餐'),
      expense('2026-11-10 12:00', '住 / 日用品'),
      expense('2026-11-09 12:00', '食 / 三餐'),
      expense('2026-11-08 12:00', '人情 / 送禮'),
      income('2026-11-21 08:00'),
      expense('2026-08-01 12:00', '人情 / 送禮'),
    ];
    const now = at('2026-11-21 12:00');

    expect(frequentCategories(txns, '支出', 2, now)).toEqual(['住 / 日用品', '食 / 三餐']);
    expect(frequentCategories(txns, '收入', 5, now)).toEqual(['薪資']);
  });
});

describe('MoneyStore', () => {
  let backend: LocalBackend;
  let store: MoneyStore;
  let snap: MoneySnapshot;
  beforeEach(async () => {
    backend = new LocalBackend(memoryStorage());
    store = new MoneyStore(backend);
    await store.load();
    await addTestCategories(store);
    snap = await store.load();
  });

  it('第一次打開放預設分類，只放一次', async () => {
    backend = new LocalBackend(memoryStorage());
    store = new MoneyStore(backend);
    snap = await store.load();
    expect(snap.categories).toHaveLength(DEFAULT_CATEGORIES.length);
    expect(categoryTree(snap.categories, '支出').map((n) => n.name)).toEqual(['食', '衣', '住', '行', '育', '樂', '投資']);
    expect(snap.categories.find((c) => c.path === '投資')?.isInvest).toBe(true);
    for (const c of snap.categories) await store.updateCategory(c, { archived: true });
    const rows = await backend.read('moneyCategories');
    for (const r of rows) await backend.update('moneyCategories', [{ rowNumber: r.rowNumber, values: { deletedAt: 1 } }]);
    expect((await store.load()).categories).toHaveLength(0);
  });

  it('分類：只填這一層的名字、樹狀、改名只改這一層、上下移、缺上層自動補', async () => {
    await store.ensureCategories(['食 / 三餐', '食 / 飲料點心', '食 / 食材'], '支出');
    snap = await store.load();
    expect(categoryTree(snap.categories, '支出').map((n) => n.name).slice(0, 3)).toEqual(['食', '衣', '住']);
    const p = await store.addCategory('食 / 三餐', '早餐', '收入');
    expect(p).toBe('食 / 三餐 / 早餐');
    snap = await store.load();
    expect(snap.categories.find((c) => c.path === p)?.kind).toBe('支出'); // 跟著上層
    await expect(store.addCategory(p, '蛋餅', '支出')).rejects.toThrow(`最多 ${MAX_CATEGORY_DEPTH} 層`);
    await expect(store.addCategory(null, '食 / 宵夜', '支出')).rejects.toThrow('不能有「/」');

    await store.renameCategory(snap.categories.find((c) => c.path === '食 / 三餐')!, '正餐');
    snap = await store.load();
    expect(snap.categories.some((c) => c.path === '食 / 正餐 / 早餐')).toBe(true);

    const food = categoryTree(snap.categories, '支出')[0];
    await store.moveCategory(food.children[0].cat, 1);
    snap = await store.load();
    expect(categoryTree(snap.categories, '支出')[0].children.map((n) => n.name)).toEqual(['飲料點心', '正餐', '食材']);

    await backend.appendRaw('moneyCategories', { path: '交通 / 高鐵', kind: '支出' });
    snap = await store.load();
    expect(snap.categories.find((c) => c.path === '交通')?.kind).toBe('支出');
    expect(frequentCategories(snap.txns, '支出')).toEqual([]);
  });

  it('新增帳戶（自動建立機構）、記一筆、修改（明細少一筆會標記刪除）、刪除', async () => {
    await store.saveAccount({
      name: '大戶 台幣活存',
      type: '銀行',
      currency: 'twd',
      org: '永豐銀行',
      openingDate: '2026-11-01',
      openingBalance: 10000,
      closingDay: null,
      dueDay: null,
      fxFeeRate: null,
      expiryDate: null,
      monthlyCheck: true,
      archived: false,
      note: null,
    });
    await store.addPerson('小明');
    snap = await store.load();
    expect(snap.orgs.map((o) => o.name)).toEqual(['永豐銀行']);
    expect(snap.accounts[0]).toMatchObject({ currency: 'TWD', org: '永豐銀行' });

    const f = form({ account: '大戶 台幣活存', cats: [{ category: '食 / 三餐', amount: 500 }], shares: [{ person: '小明', amount: 500 }] });
    await store.saveTxn(formToTxn(f));
    snap = await store.load();
    expect(snap.txns).toHaveLength(1);
    expect(accountBalance(snap.accounts[0], snap.txns)).toBe(9000);

    await store.saveTxn(formToTxn({ ...txnToForm(snap.txns[0]), shares: [] }), snap.txns[0]);
    snap = await store.load();
    expect(snap.txns[0].lines).toHaveLength(1);
    expect(snap.txns[0].amount).toBe(500);
    expect((await backend.read('moneyLines')).filter((r) => r.values.deletedAt != null)).toHaveLength(1);

    await store.deleteTxn(snap.txns[0]);
    snap = await store.load();
    expect(snap.txns).toHaveLength(0);
    expect(snap.issues).toEqual([]);
  });

  it('只記日期、修改時間和複製交易時，保留日期並區分空白與午夜', async () => {
    await store.saveAccount({ name: '錢包', type: '現金', currency: 'TWD', org: null, openingDate: null, openingBalance: null, closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: false, archived: false, note: null });
    const time = at('2026-11-26 14:30');
    const draft = { ...emptyForm('支出', time), account: '錢包', cats: [{ category: '食 / 三餐', amount: 100 }] };
    const purchaseId = await store.saveTxn(formToTxn(draft));
    snap = await store.load();
    const purchase = snap.txns[0];
    expect(purchase).toMatchObject({ id: purchaseId, date: '2026-11-26', dateOnly: true });
    expect((await backend.read('moneyTransactions'))[0].values).toMatchObject({ date: '2026-11-26', time: null });
    expect(moneyDayTotals(snap, '2026-11-26').expense).toBe(100);
    expect(moneyEntries(snap, '2026-11-26')[0].allDay).toBe(true);

    const copied = copyTxnForm(purchase, time);
    expect(copied).toMatchObject({ time, dateOnly: false });
    const timed = await store.saveTxn(formToTxn({ ...copied, time: at('2026-11-26 00:00') }));
    snap = await store.load();
    const midnight = snap.txns.find((t) => t.id === timed)!;
    expect(midnight.dateOnly).toBe(false);
    expect(moneyEntries(snap, '2026-11-26').find((t) => t.key === timed)?.allDay).toBe(false);
    await store.saveTxn(formToTxn({ ...txnToForm(midnight), dateOnly: true }), midnight);
    expect((await backend.read('moneyTransactions')).find((r) => r.values.id === timed)?.values.time).toBeNull();

    await backend.appendRaw('moneyTransactions', { date: '2026-11-27', direction: '出', account: '錢包', amount: 80, category: '食 / 三餐' });
    snap = await store.load();
    expect(snap.issues).toEqual([]);
    expect(snap.txns.find((t) => t.date === '2026-11-27')).toMatchObject({ dateOnly: true, amount: 80 });
  });

  it('各筆代付依約定匯率取整，還款只結清勾選的整筆支出且以實付扣帳', async () => {
    await store.saveAccount({ name: '錢包', type: '現金', currency: 'TWD', org: null, openingDate: '2026-11-01', openingBalance: 500, closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: false, archived: false, note: null });
    await store.addPerson('小明');
    const addAdvance = (amount: number, agreedRate: number | null) => store.saveTxn(formToTxn(form({ paidBy: '小明', currency: 'JPY', agreedRate, cats: [{ category: '食 / 三餐', amount }] })));
    const first = await addAdvance(50, 0.29);
    const second = await addAdvance(50, null);
    const third = await addAdvance(100, 0.21);
    snap = await store.load();
    expect(advancePaymentAmount(50, 'JPY', 'TWD', 0.29)).toBe(15);
    expect(pendingAdvances(snap.txns, '小明').find((x) => x.txn.id === first)?.rate).toBe(0.29);
    expect(personBalances(snap.txns, snap.accounts)).toEqual(expect.arrayContaining([{ person: '小明', currency: 'TWD', net: -36 }, { person: '小明', currency: 'JPY', net: -50 }]));

    const payment = (rate: number | null) => formToTxn(form({ mode: '還款', sub: '我還他', person: '小明', account: '錢包', amount: 30,
      settles: [{ transaction: first, rate: 0.29 }, { transaction: second, rate }],
    }));
    await expect(store.saveTxn(payment(null))).rejects.toThrow('填齊約定匯率');
    const paymentId = await store.saveTxn(payment(0.25)); // 應還 15 + 13，實付 30。
    snap = await store.load();
    expect(snap.issues).toEqual([]);
    expect(pendingAdvances(snap.txns, '小明').map((x) => x.txn.id)).toEqual([third]);
    expect(personBalances(snap.txns, snap.accounts)).toEqual([{ person: '小明', currency: 'TWD', net: -21 }]);
    expect(accountBalance(snap.accounts[0], snap.txns)).toBe(470);
    expect(moneyDayTotals(snap, '2026-11-18').expense).toBe(49);
    expect(txnToForm(snap.txns.find((t) => t.id === paymentId)!).settles).toEqual(payment(0.25).settles);
    await expect(store.saveTxn(payment(0.25))).rejects.toThrow('已有還款紀錄');
    await expect(store.deleteTxn(snap.txns.find((t) => t.id === first)!)).rejects.toThrow('先取消還款');
    await store.deleteTxn(snap.txns.find((t) => t.id === paymentId)!);
    snap = await store.load();
    expect(pendingAdvances(snap.txns, '小明')).toHaveLength(3);
    expect(accountBalance(snap.accounts[0], snap.txns)).toBe(500);
  });

  it('跨幣別相抵與部分還款依記帳時間分配，匯率及原幣餘額可重新讀取', async () => {
    await store.saveAccount({ name: '錢包', type: '現金', currency: 'TWD', org: null, openingDate: '2026-11-01', openingBalance: 500,
      closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: false, archived: false, note: null });
    await store.addPerson('小明');
    const advance = (hour: string) => store.saveTxn(formToTxn(form({ time: at(`2026-11-18 ${hour}:00`), paidBy: '小明', currency: 'JPY',
      cats: [{ category: '食 / 三餐', amount: 100 }] })));
    const later = await advance('14');
    const earlier = await advance('09');
    await store.saveTxn(formToTxn(form({ account: '錢包', cats: [], shares: [{ person: '小明', amount: 10 }] })));
    snap = await store.load();
    const debts = openRepaymentDebts(snap, '小明');
    expect(personRelatedMoney(snap, '小明')).toMatchObject({ net: null, missingRates: expect.arrayContaining([
      expect.objectContaining({ txn: expect.objectContaining({ id: earlier }) }),
      expect.objectContaining({ txn: expect.objectContaining({ id: later }) }),
    ]) });
    const quoted = { ...snap, txns: snap.txns.map((txn) => {
      const debt = debts.find((row) => row.txn.id === txn.id)!;
      const rates: Record<string, number> = debt.currency === 'JPY' ? { TWD: 0.2, USD: 0.006 } : { JPY: 5, USD: 0.03 };
      return { ...txn, debtRates: { [debt.line.id]: rates } };
    }) };
    expect(personRelatedMoney(quoted, '小明').net).toBe(-30);
    expect(personRelatedMoney(quoted, '小明', 'JPY').net).toBe(-150);
    expect(personRelatedMoney(quoted, '小明', 'USD').net).toBe(-0.9);
    const draft = form({ mode: '還款', sub: '我還他', account: '錢包', person: '小明', amount: 15,
      debtDraft: { selected: debts.map((row) => ({ line: row.line.id, rate: row.currency === 'JPY' ? 0.2 : null })), difference: 'debt' } });
    const input = repaymentInput(draft, snap)!;
    expect(input.debtRepayment?.allocations.filter((item) => item.originalCurrency === 'JPY')
      .map(({ transaction, originalAmount }) => [transaction, originalAmount]))
      .toEqual([[earlier, 100], [later, 25]]);
    const id = await store.saveDebtRepayment(draft, undefined, input);
    snap = await store.load();
    expect(snap.issues).toEqual([]);
    const saved = snap.txns.find((txn) => txn.id === id)!;
    expect(saved.debtRepayment?.allocations).toHaveLength(3);
    expect(snap.txns.find((txn) => txn.id === later)?.debtRates).toEqual({ [debts.find((row) => row.txn.id === later)!.line.id]: { TWD: 0.2 } });
    expect(openRepaymentDebts(snap, '小明').map(({ remaining, currency }) => [remaining, currency])).toEqual([[75, 'JPY']]);
    const related = personRelatedMoney(snap, '小明');
    expect(related.net).toBe(-15);
    expect(related.balances).toEqual([{ person: '小明', currency: 'JPY', net: -75 }]);
    expect(personRelatedMoney(snap, '小明', 'JPY').net).toBe(-75);
    expect(related.rows.find((row) => row.txn.id === earlier)).toMatchObject({ remaining: 0, rate: 0.2, status: '已結清' });
    expect(related.rows.find((row) => row.txn.id === later)).toMatchObject({ remaining: 75, rate: 0.2, converted: 20, status: '部分結清' });
    expect(related.rows.find((row) => row.txn.id === id)?.status).toBe('已指定');
    expect(accountBalance(snap.accounts[0], snap.txns)).toBe(475);
    const advanced = snap.txns.find((txn) => txn.id === later)!;
    const advancedForm = txnToForm(advanced);
    const debtId = advanced.lines.find((line) => line.kind === '我欠他')!.id;
    await store.saveTxn(formToTxn({ ...advancedForm, cats: [
      { category: '食 / 三餐', amount: 0 }, ...advancedForm.cats,
    ] }), advanced);
    snap = await store.load();
    const updatedAdvance = snap.txns.find((txn) => txn.id === later)!;
    expect(updatedAdvance.lines.find((line) => line.kind === '我欠他')?.id).toBe(debtId);
    expect(updatedAdvance.debtRates).toEqual({ [debtId]: { TWD: 0.2 } });
    expect(openRepaymentDebts(snap, '小明').map(({ remaining }) => remaining)).toEqual([75]);
    const updatedForm = txnToForm(updatedAdvance);
    await store.saveTxn(formToTxn({ ...updatedForm, cats: updatedForm.cats.slice(1) }), updatedAdvance);
    snap = await store.load();
    expect(snap.txns.find((txn) => txn.id === later)?.lines.find((line) => line.kind === '我欠他')?.id).toBe(debtId);
    expect(snap.txns.find((txn) => txn.id === later)?.debtRates).toEqual({ [debtId]: { TWD: 0.2 } });
    await expect(store.deleteTxn(snap.txns.find((txn) => txn.id === earlier)!)).rejects.toThrow('先取消還款');
    const edit = txnToForm(saved);
    await store.saveDebtRepayment({ ...edit, note: '只補備註' }, saved);
    expect(openRepaymentDebts(await store.load(), '小明').map(({ remaining }) => remaining)).toEqual([75]);
    await store.deleteTxn(saved);
    snap = await store.load();
    expect(openRepaymentDebts(snap, '小明')).toHaveLength(3);
    expect(personRelatedMoney(snap, '小明').net).toBe(-30);
  });

  it('相抵為零不動帳戶，人情差額及溢付借款依實際收付處理', async () => {
    await store.saveAccount({ name: '錢包', type: '現金', currency: 'TWD', org: null, openingDate: '2026-11-01', openingBalance: 500,
      closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: false, archived: false, note: null });
    await store.addPerson('小明');
    const owe = () => store.saveTxn(formToTxn(form({ paidBy: '小明', currency: 'TWD', cats: [{ category: '食 / 三餐', amount: 50 }] })));
    await owe();
    await store.saveTxn(formToTxn(form({ account: '錢包', cats: [], shares: [{ person: '小明', amount: 50 }] })));
    const select = (ledger: MoneySnapshot) => openRepaymentDebts(ledger, '小明').map((row) => ({ line: row.line.id, rate: null }));
    const base = form({ mode: '還款', person: '小明', sub: '我還他' });
    const offset = await store.saveDebtRepayment({ ...base, debtDraft: { selected: select(await store.load()) } });
    snap = await store.load();
    expect(snap.txns.find((txn) => txn.id === offset)).toMatchObject({ account: null, direction: null, amount: null });
    expect(openRepaymentDebts(snap, '小明')).toHaveLength(0);
    expect(accountBalance(snap.accounts[0], snap.txns)).toBe(450);
    const giftIncome = snap.categories.find((category) => category.path === '獎金')!;
    await store.saveGiftCategories(giftIncome.id, '');
    await owe();
    const gift = await store.saveDebtRepayment({ ...base, account: '錢包', amount: 40, debtDraft: { selected: select(await store.load()), difference: 'gift' } });
    snap = await store.load();
    expect(snap.txns.find((txn) => txn.id === gift)?.lines).toContainEqual(expect.objectContaining({ kind: '收入', amount: 10, category: '獎金' }));
    expect(openRepaymentDebts(snap, '小明')).toHaveLength(0);
    await owe();
    await store.saveDebtRepayment({ ...base, account: '錢包', amount: 60, debtDraft: { selected: select(await store.load()), difference: 'debt' } });
    snap = await store.load();
    expect(snap.issues).toEqual([]);
    expect(openRepaymentDebts(snap, '小明').map(({ line, remaining }) => [line.kind, remaining])).toEqual([['他欠我', 10]]);
    expect(accountBalance(snap.accounts[0], snap.txns)).toBe(350);
  });

  it('改名：帳戶、人物、分類（含底下的分類）用到的紀錄一起改', async () => {
    const acc = { type: '現金' as const, currency: 'TWD', org: null, openingDate: null, openingBalance: null, closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: true, archived: false, note: null };
    await store.saveAccount({ ...acc, name: '錢包' });
    await store.addPerson('小明');
    await store.saveTxn(formToTxn(form({ account: '錢包', cats: [{ category: '食 / 三餐', amount: 100 }], shares: [{ person: '小明', amount: 100 }] })));
    snap = await store.load();
    await store.saveAccount({ ...acc, name: '台幣現金' }, snap.accounts[0]);
    snap = await store.load();
    await store.updatePerson(snap.people[0], { name: '王小明' });
    snap = await store.load();
    await store.updateCategory(snap.categories.find((c) => c.path === '食 / 三餐')!, { path: '餐飲 / 三餐' });
    snap = await store.load();
    const t = snap.txns[0];
    expect(t.account).toBe('台幣現金');
    expect(t.lines.map((l) => l.category ?? l.person)).toEqual(['餐飲 / 三餐', '王小明']);
    expect(snap.issues).toEqual([]);
  });

  it('試算表直接新增：補上 id；沒有明細的交易、找不到交易的明細列入需要補齊', async () => {
    await backend.appendRaw('moneyTransactions', { time: at('2026-11-18 09:00'), direction: '出', account: '錢包', amount: 50 });
    await backend.appendRaw('moneyLines', { transaction: 'NOPE', kind: '支出', amount: 50, category: '食 / 三餐' });
    snap = await store.load();
    const probs = snap.issues.flatMap((i) => i.problems);
    expect(probs).toContain('帳戶「錢包」不在帳戶清單裡');
    expect(probs.some((p) => p.includes('找不到交易'))).toBe(true);
    const rows = await backend.read('moneyTransactions');
    expect(rows[0].values.id).toBeTruthy();
    expect(rows[0].values.createdVia).toBe('sheet');
  });
});

describe('店家 / 對象', () => {
  it('新增交易時店家自動加進機構；試算表填的也會補；改名時交易一起改；記住上次分類', async () => {
    const backend = new LocalBackend(memoryStorage());
    const store = new MoneyStore(backend);
    await store.load();
    await addTestCategories(store);
    const acc = { type: '現金' as const, currency: 'TWD', org: null, openingDate: null, openingBalance: null, closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: true, archived: false, note: null };
    await store.saveAccount({ ...acc, name: '錢包' });
    await store.saveTxn(formToTxn(form({ account: '錢包', store: '八方雲集', branch: '信義店', cats: [{ category: '食 / 三餐', amount: 86 }] })));
    let snap = await store.load();
    expect(snap.orgs.map((o) => o.name)).toEqual(['八方雲集']);
    expect(snap.txns[0]).toMatchObject({ store: '八方雲集', branch: '信義店' });
    expect(lastCategoryOfStore(snap.txns, '八方雲集', '支出')).toBe('食 / 三餐');
    expect(recentStores(snap.txns)).toEqual(['八方雲集']);

    const id = snap.txns[0].id;
    await backend.appendRaw('moneyTransactions', { time: at('2026-11-18 13:00'), direction: '出', account: '錢包', amount: 20, store: '全聯', id: 'T2' });
    await backend.appendRaw('moneyLines', { transaction: 'T2', kind: '支出', amount: 20, category: '住 / 日用品', id: 'L2' });
    await backend.appendRaw('healthLabReports', { date: '2026-11-18', kind: '健檢', place: '八方雲集', id: 'R1' });
    snap = await store.load();
    expect(snap.orgs.map((o) => o.name).sort()).toEqual(['八方雲集', '全聯'].sort());

    await store.updateOrg(snap.orgs.find((o) => o.name === '八方雲集')!, { name: '八方雲集鍋貼', kind: '餐飲', foreign: true });
    await store.addOrg('LYSN', null, true);
    snap = await store.load();
    expect(snap.txns.find((t) => t.id === id)?.store).toBe('八方雲集鍋貼');
    expect(snap.orgs.find((o) => o.name === '八方雲集鍋貼')).toMatchObject({ kind: '餐飲', foreign: true });
    expect(snap.orgs.find((o) => o.name === 'LYSN')?.foreign).toBe(true);
    expect(snap.orgs.find((o) => o.name === '全聯')?.foreign).toBe(false);
    expect((await backend.read('healthLabReports'))[0]?.values.place).toBe('八方雲集鍋貼');
  });
});

describe('外幣、混合付款與回饋', () => {
  const day = '2026-11-18';
  const discount = '小確幸收入 / 回饋收入 / 優惠折抵';
  const reward = '小確幸收入 / 回饋收入 / 消費回饋';

  async function setup() {
    const backend = new LocalBackend(memoryStorage());
    const store = new MoneyStore(backend);
    await store.load();
    await addTestCategories(store);
    await store.ensureCategories(['小確幸收入', '小確幸收入 / 回饋收入', discount, reward], '收入');
    const account = { currency: 'TWD', org: null, openingDate: '2026-11-01', openingBalance: 0, closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: false, archived: false, note: null };
    await store.saveAccount({ ...account, type: '信用卡', name: '刷卡' });
    await store.saveAccount({ ...account, type: '回饋點數', name: '點數' });
    return { backend, store };
  }

  it('外幣先記原幣，預估與實際沿用同一筆，原幣款不直接加進台幣餘額', async () => {
    const { store } = await setup();
    const id = await store.saveTxn(formToTxn(form({ account: '刷卡', origCurrency: 'JPY', cats: [
      { category: '食 / 三餐', amount: 3050 }, { category: '住 / 日用品', amount: 6950 },
    ] })));
    let snap = await store.load();
    let txn = snap.txns.find((t) => t.id === id)!;
    expect(txn).toMatchObject({ origCurrency: 'JPY', amount: 10000, twdStatus: 'pending', twdAmount: null });
    expect(accountDelta(txn, '刷卡')).toBe(0);
    expect(moneyDayTotals(snap, day).expense).toBe(0);
    expect(monthStats(snap.txns, snap.categories, snap.accounts, day)).toMatchObject([{ currency: 'JPY', expense: 10000 }]);

    await store.saveTxn(formToTxn({ ...txnToForm(txn), twdAmount: 2150, twdStatus: 'estimated' }), txn);
    snap = await store.load();
    txn = snap.txns[0];
    expect(moneyDayTotals(snap, day).expense).toBe(2150);
    expect(accountDelta(txn, '刷卡')).toBe(-2150);

    await store.saveTxn(formToTxn({ ...txnToForm(txn), twdAmount: 2175, twdStatus: 'final' }), txn);
    snap = await store.load();
    expect(snap.txns).toHaveLength(1);
    expect(snap.txns[0]).toMatchObject({ id, amount: 10000, twdAmount: 2175, twdStatus: 'final' });
    expect(twdRate(snap.txns[0])).toBeCloseTo(0.2175);
    const stats = monthStats(snap.txns, snap.categories, snap.accounts, day);
    expect(stats).toMatchObject([{ currency: 'TWD', expense: 2175 }]);
    expect(stats[0].expenseByPath.get('食 / 三餐')).toBe(663);
    expect(stats[0].expenseByPath.get('住 / 日用品')).toBe(1512);
    const fee = feeTxnFrom(formToTxn(txnToForm(snap.txns[0])), 33, null);
    expect(fee).toMatchObject({ amount: 33, origCurrency: null, twdAmount: null, twdStatus: null });
    expect(snap.issues).toEqual([]);
  });

  it('分開付款保留一筆消費，各帳戶只扣自己的款項；回饋另記收入', async () => {
    const { backend, store } = await setup();
    const purchase = form({ cats: [{ category: '住 / 日用品', amount: 1964 }], payments: [
      { account: '刷卡', amount: 1882 }, { account: '點數', amount: 82 },
    ] });
    await expect(store.saveTxn(formToTxn({ ...purchase, payments: [{ account: '刷卡', amount: 1881 }, purchase.payments![1]] }))).rejects.toThrow('加總');
    const id = await store.saveTxn(formToTxn(purchase));
    const rewardId = await store.saveTxn(formToTxn(form({ mode: '收入', account: '點數', rewardFor: id, cats: [{ category: reward, amount: 20 }] })));
    let snap = await store.load();
    const original = snap.txns.find((t) => t.id === id)!;
    expect(original.lines).toHaveLength(1);
    expect(original.payments?.map((x) => x.amount)).toEqual([1882, 82]);
    expect(accountDelta(original, '刷卡')).toBe(-1882);
    expect(accountDelta(original, '點數')).toBe(-82);
    const incoming = snap.txns.find((t) => t.id === rewardId)!;
    expect(txnToForm(incoming).rewardFor).toBe(id);
    expect(accountDelta(incoming, '點數')).toBe(20);
    expect(moneyDayTotals(snap, day)).toEqual({ expense: 1964, income: 20 });

    await store.saveTxn(formToTxn({ ...txnToForm(original), account: '刷卡', payments: [] }), original);
    snap = await store.load();
    expect(snap.issues).toEqual([]);
    expect(accountDelta(snap.txns.find((t) => t.id === id)!, '刷卡')).toBe(-1964);
    expect((await backend.read('moneyPayments')).every((r) => r.values.deletedAt != null)).toBe(true);
  });

  it('外幣欠款預設沿用交易匯率，還款可只改當次或更新原欠款', async () => {
    const { store } = await setup();
    await store.addPerson('小明');
    const id = await store.saveTxn(formToTxn(form({ account: '刷卡', origCurrency: 'USD',
      twdAmount: 3250, twdStatus: 'final', manualFxRate: 32.4,
      cats: [{ category: '食 / 三餐', amount: 50 }], shares: [{ person: '小明', amount: 50 }] })));
    let snap = await store.load();
    const [debt] = openRepaymentDebts(snap, '小明');
    expect(agreedDebtRate(debt, 'TWD')).toBe(32.5);
    expect(agreedDebtRate(debt, 'USD')).toBe(1);
    expect(agreedDebtRate(debt, 'JPY')).toBeNull();
    expect(agreedDebtRate({ ...debt, txn: { ...debt.txn, twdAmount: null } }, 'TWD')).toBe(32.4);
    expect(agreedDebtRate({ ...debt, txn: { ...debt.txn, twdAmount: null, manualFxRate: null } }, 'TWD')).toBeNull();
    expect(personRelatedMoney(snap, '小明')).toMatchObject({ net: 1625, missingRates: [],
      rows: [expect.objectContaining({ rate: 32.5, converted: 1625 })] });
    expect(repaymentQuote([debt], [{ line: debt.line.id, rate: null }], 'TWD').expected).toBe(1625);
    const pay = (amount: number, rate: number, updateRate: boolean) => form({ mode: '還款', sub: '他還我',
      account: '刷卡', person: '小明', amount, debtDraft: { selected: [{ line: debt.line.id, rate, updateRate }], difference: 'debt' } });
    const first = await store.saveDebtRepayment(pay(300, 30, false));
    snap = await store.load();
    expect(snap.txns.find((txn) => txn.id === first)?.debtRepayment?.allocations[0]).toMatchObject({ rate: 30, originalAmount: 10 });
    expect(personRelatedMoney(snap, '小明').net).toBe(1300);
    await store.saveDebtRepayment(pay(310, 31, true));
    snap = await store.load();
    expect(snap.txns.find((txn) => txn.id === id)?.debtRates).toEqual({ [debt.line.id]: { TWD: 31 } });
    expect(personRelatedMoney(snap, '小明').net).toBe(930);
    expect(snap.txns.find((txn) => txn.id === first)?.debtRepayment?.allocations[0].rate).toBe(30);
  });

  it('外幣實扣與手動匯率不同時可一起儲存，帳戶分攤與統計以實扣為準', async () => {
    const { backend, store } = await setup();
    const entry = form({ origCurrency: 'USD', twdAmount: 3250, twdStatus: 'final', manualFxRate: 32.4,
      cats: [{ category: '食 / 三餐', amount: 100 }], payments: [
        { account: '刷卡', amount: 3200 }, { account: '點數', amount: 50 },
      ] });
    const id = await store.saveTxn(formToTxn(entry));
    const snap = await store.load();
    const txn = snap.txns.find((t) => t.id === id)!;
    expect(snap.issues).toEqual([]);
    expect(txnToForm(txn)).toMatchObject({ twdAmount: 3250, twdStatus: 'final', manualFxRate: 32.4 });
    expect(twdRate(txn)).toBe(32.5);
    expect(accountDelta(txn, '刷卡')).toBe(-3200);
    expect(accountDelta(txn, '點數')).toBe(-50);
    expect(moneyDayTotals(snap, day).expense).toBe(3250);
    await store.saveTxn(formToTxn({ ...txnToForm(txn), manualFxRate: 32.45 }), txn);
    expect((await backend.read('moneyTransactions')).find((row) => row.values.id === id)?.values).toMatchObject({
      manualFxRate: 32.45, twdAmount: 3250, twdStatus: 'final',
    });
    const updated = (await store.load()).txns.find((t) => t.id === id)!;
    await store.saveTxn(formToTxn({ ...txnToForm(updated), manualFxRate: null }), updated);
    expect((await store.load()).txns.find((t) => t.id === id)).toMatchObject({ manualFxRate: null, twdAmount: 3250 });
  });

  it('立即折價列收入，付款明細與折價後的實付金額核對', async () => {
    const { store } = await setup();
    await store.saveTxn(formToTxn(form({
      cats: [{ category: '食 / 三餐', amount: 65 }],
      counterCats: [{ category: discount, amount: 5, note: '環保杯' }],
      payments: [{ account: '刷卡', amount: 50 }, { account: '點數', amount: 10 }],
    })));
    const snap = await store.load();
    expect(snap.txns[0]).toMatchObject({ amount: 60, lines: [{ kind: '支出', amount: 65 }, { kind: '收入', amount: 5, note: '環保杯' }] });
    expect(moneyDayTotals(snap, day)).toEqual({ expense: 65, income: 5 });
    expect(snap.issues).toEqual([]);
  });
});

describe('退款（負數）、國外交易手續費', () => {
  it('支出填負數 = 退款：交易變成「入」，統計扣掉；和消費同一筆時是折扣', () => {
    const refund = roundTrip(form({ account: '大戶信用卡', cats: [{ category: '食 / 三餐', amount: -17 }] }));
    expect(refund.t).toMatchObject({ direction: '入', amount: 17 });
    expect(refund.back).toMatchObject({ mode: '支出', cats: [{ amount: -17 }] });
    const discount = roundTrip(form({ account: '大戶信用卡', cats: [{ category: '食 / 三餐', amount: 1000 }, { category: '食 / 三餐', amount: -100 }] }));
    expect(discount.t).toMatchObject({ direction: '出', amount: 900 });
    const [s] = monthStats([refund.txn, discount.txn], [], refs.accounts, '2026-11');
    expect(s.expense).toBe(883);
    expect(checkTxn(formToTxn(form({ account: '大戶信用卡', cats: [{ category: '食 / 三餐', amount: 0 }] })), refs)).toEqual([]);
  });
  it('手續費另記一筆：分類跟著消費（依比例分）、店家記發卡銀行、標籤跟著', () => {
    const buy = formToTxn(
      form({ account: '大戶信用卡', store: 'LYSN', tagIds: ['Super Junior'], cats: [{ category: '食 / 三餐', amount: 600 }, { category: '住 / 日用品', amount: 120 }] }),
    );
    const fee = estimateFee(720, 1.5);
    expect(fee).toBe(11);
    const t = feeTxnFrom(buy, fee, '台新銀行');
    expect(t).toMatchObject({ direction: '出', amount: 11, store: '台新銀行', tagIds: ['Super Junior'], note: 'LYSN 國外交易服務費' });
    expect(t.lines.map((l) => [l.category, l.amount])).toEqual([
      ['食 / 三餐 / 國外交易手續費', 9],
      ['住 / 日用品 / 國外交易手續費', 2],
    ]);
    expect(feeCategoryOf('樂')).toBe('樂 / 國外交易手續費');
    expect(feeCategoryOf('樂 / 數位內容 / LYSN')).toBe('樂 / 數位內容 / 國外交易手續費');
    // 兩個第三層分類對到同一個手續費分類 → 合併
    const two = feeTxnFrom({ ...buy, lines: [{ kind: '支出', amount: 600, category: '樂 / 數位內容 / LYSN' }, { kind: '支出', amount: 120, category: '樂 / 數位內容 / Weverse' }] }, 11, null);
    expect(two.lines).toHaveLength(1);
    expect(two.lines[0]).toMatchObject({ category: '樂 / 數位內容 / 國外交易手續費', amount: 11 });
  });
  it('補記手續費：找得到已記過的（同時間、同帳戶、手續費分類），手續費本身不算消費', () => {
    const mk = (id: string, input: ReturnType<typeof formToTxn>) => ({ ...input, id, rowNumber: 2, date: '2026-11-10', createdVia: null, lines: input.lines.map((l, i) => ({ ...l, id: `${id}-${i}`, rowNumber: 2, transaction: id, sort: i, budget: null, note: null })) }) as unknown as Txn;
    const buy = mk('buy', formToTxn(form({ account: '大戶信用卡', store: 'LYSN', cats: [{ category: '食 / 三餐', amount: 720 }] })));
    const fee = mk('fee', feeTxnFrom(buy, 11, '台新銀行'));
    const other = mk('other', formToTxn(form({ account: '台幣現金', cats: [{ category: '食 / 三餐', amount: 50 }] })));
    expect(isFeeTxn(fee)).toBe(true);
    expect(isFeeTxn(buy)).toBe(false);
    expect(findFeeTxn([buy, other], buy)).toBeNull();
    expect(findFeeTxn([buy, other, fee], buy)?.id).toBe('fee');
    // 別張卡同時間的手續費不算
    expect(findFeeTxn([buy, { ...fee, account: '台幣現金' }], buy)).toBeNull();
  });
});

describe('統計：佔比、年統計、首頁時間軸', () => {
  it('分類佔比：主分類、展開子分類、直接記在上層的', () => {
    const by = new Map([
      ['食 / 三餐 / 午餐', 600],
      ['食 / 三餐', 100],
      ['食 / 飲料點心', 300],
      ['行', 1000],
    ]);
    const top = categoryBreakdown(by, null);
    expect(top.map((x) => [x.name, x.amount, Math.round(x.share * 100), x.hasChildren])).toEqual([
      ['食', 1000, 50, true],
      ['行', 1000, 50, false],
    ]);
    expect(categoryBreakdown(by, '食').map((x) => [x.name, x.amount, Math.round(x.share * 100)])).toEqual([
      ['三餐', 700, 70],
      ['飲料點心', 300, 30],
    ]);
    expect(categoryBreakdown(by, '食 / 三餐').map((x) => x.name)).toEqual(['午餐', '（三餐 本身）']);
  });
  it('年統計 12 個月；時間軸顯示這天的每一筆', async () => {
    const backend = new LocalBackend(memoryStorage());
    const store = new MoneyStore(backend);
    await store.load();
    await addTestCategories(store);
    const acc = { type: '現金' as const, currency: 'TWD', org: null, openingDate: null, openingBalance: null, closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: true, archived: false, note: null };
    await store.saveAccount({ ...acc, name: '錢包' });
    await store.saveTxn(formToTxn({ ...form({ account: '錢包', store: '八方雲集', cats: [{ category: '食 / 三餐', amount: 86 }] }), time: at('2026-03-05 12:30') }));
    await store.saveTxn(formToTxn({ ...form({ account: null, store: '市集', cats: [{ category: '住 / 日用品', amount: 0 }] }), time: at('2026-03-05 15:00') }));
    const snap = await store.load();
    const year = monthlyTotals(snap.txns, snap.categories, snap.accounts, '2026');
    expect(year).toHaveLength(12);
    expect(year[2]).toMatchObject({ month: '2026-03', expense: 86 });
    const entries = moneyEntries(snap, '2026-03-05');
    const e = entries.find((x) => x.name === '食 / 三餐')!;
    expect(e).toMatchObject({ icon: 'wallet', name: '食 / 三餐', value: '−NT$86', extra: '八方雲集・錢包', ref: { app: 'money', kind: 'money' } });
    expect(entries.find((x) => x.name === '住 / 日用品')).toMatchObject({ value: 'NT$0', extra: '僅記錄・市集' });
    expect(moneyDayTotals(snap, '2026-03-05')).toEqual({ expense: 86, income: 0 });
    expect(parseEditHash(`#edit/money/${e.ref.id}`)).toEqual({ kind: 'money', id: e.ref.id });
  });
});

describe('退款不出現「大於 0」', () => {
  it('朋友先付後退款：變成他欠我；空白只說請填金額', () => {
    const t = formToTxn(form({ paidBy: '小明', cats: [{ category: '食 / 三餐', amount: -200 }] }));
    expect(t.lines[1]).toMatchObject({ kind: '他欠我', amount: 200 });
    expect(checkTxn(t, refs)).toEqual([]);
    const empty = checkTxn(formToTxn(form({ account: '台幣現金', cats: [{ category: '食 / 三餐', amount: null }] })), refs).join();
    expect(empty).toContain('請填金額');
    expect(empty).not.toContain('大於 0');
  });
});

describe('試算表直接填負數', () => {
  it('出 −3065 = 退款（入 3065），明細的支出也是負的', async () => {
    const backend = new LocalBackend(memoryStorage());
    const store = new MoneyStore(backend);
    await store.load();
    await addTestCategories(store);
    const acc = { type: '信用卡' as const, currency: 'TWD', org: null, openingDate: null, openingBalance: null, closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: true, archived: false, note: null };
    await store.saveAccount({ ...acc, name: 'cube信用卡' });
    await backend.appendRaw('moneyTransactions', { time: at('2026-11-17 17:03'), direction: '出', account: 'cube信用卡', amount: -3065, store: 'Google', id: 'G1' });
    await backend.appendRaw('moneyLines', { transaction: 'G1', kind: '支出', amount: -3065, category: '樂 / 娛樂', id: 'GL1' });
    const snap = await store.load();
    expect(snap.issues).toEqual([]);
    expect(snap.txns[0]).toMatchObject({ direction: '入', amount: 3065 });
    expect(txnToForm(snap.txns[0])).toMatchObject({ mode: '支出', cats: [{ amount: -3065 }] });
  });
});

describe('試算表快速輸入、在 APP 裡補完', () => {
  const acc = { type: '信用卡' as const, currency: 'TWD', org: null, openingDate: null, openingBalance: null, closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: true, archived: false, note: null };
  it('交易填 category → 自動建立明細、清空 category；負數 = 退款', async () => {
    const backend = new LocalBackend(memoryStorage());
    const store = new MoneyStore(backend);
    await store.load();
    await addTestCategories(store);
    await store.saveAccount({ ...acc, name: 'cube信用卡' });
    await store.saveBudget({ name: '生活享樂', ideal: null, basic: null, monthly: true, goal: null, archived: false, note: null });
    await backend.appendRaw('moneyTransactions', { time: at('2026-11-17 17:03'), direction: '出', account: 'cube信用卡', amount: 3065, store: 'Google', category: '樂 / 娛樂', budget: '生活享樂' });
    await backend.appendRaw('moneyTransactions', { time: at('2026-11-18 10:00'), direction: '出', account: 'cube信用卡', amount: -500, store: 'Google', category: '樂 / 娛樂' });
    const snap = await store.load();
    expect(snap.issues).toEqual([]);
    const [refund, buy] = snap.txns;
    expect(buy.lines[0]).toMatchObject({ kind: '支出', amount: 3065, category: '樂 / 娛樂', budget: '生活享樂' });
    expect(refund).toMatchObject({ direction: '入', amount: 500 });
    expect(refund.lines[0]).toMatchObject({ kind: '支出', amount: -500 });
    const rows = await backend.read('moneyTransactions');
    expect(rows.every((r) => r.values.category == null)).toBe(true);
  });
  it('沒填分類：說明怎麼補，並準備好「在 APP 裡補完」的表單（負數照原樣）', async () => {
    const backend = new LocalBackend(memoryStorage());
    const store = new MoneyStore(backend);
    await store.load();
    await addTestCategories(store);
    await store.saveAccount({ ...acc, name: 'cube信用卡' });
    await backend.appendRaw('moneyTransactions', { time: at('2026-11-17 17:03'), direction: '出', account: 'cube信用卡', amount: -3065, store: 'Google', note: 'Google One AI 2T' });
    let snap = await store.load();
    const [i] = snap.issues;
    expect(i.problems.join()).toContain('category');
    expect(i.draft).toMatchObject({ mode: '支出', account: 'cube信用卡', store: 'Google', note: 'Google One AI 2T', cats: [{ amount: -3065 }] });
    // 補完：同一列寫回（不會多一筆）
    const f = { ...i.draft!, cats: [{ ...i.draft!.cats[0], category: '樂 / 娛樂' }] };
    await store.saveTxn(formToTxn(f), { rowNumber: i.rowNumber, id: i.id!, lines: [] } as unknown as Txn);
    snap = await store.load();
    expect(snap.issues).toEqual([]);
    expect(snap.txns).toHaveLength(1);
    expect(snap.txns[0]).toMatchObject({ direction: '入', amount: 3065, note: 'Google One AI 2T' });
  });
});

describe('分期', () => {
  async function setupConversion() {
    const backend = new LocalBackend(memoryStorage());
    const store = new MoneyStore(backend);
    await store.load();
    await addTestCategories(store);
    await store.saveAccount({ name: '大戶信用卡', type: '信用卡', currency: 'TWD', org: null, openingDate: null,
      openingBalance: null, closingDay: 15, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: true, archived: false, note: null });
    const input = formToTxn(form({ account: '大戶信用卡', time: at('2026-01-10 12:00'), note: '用品',
      cats: [{ category: '食 / 三餐', amount: 1000 }, { category: '住 / 日用品', amount: 500 }] }));
    const id = await store.saveTxn(input);
    const original = (await store.load()).txns.find((txn) => txn.id === id)!;
    return { backend, store, input: formToTxn(txnToForm(original)), original };
  }

  it('既有支出按修改後的第一期日期轉分期，原交易與原明細編號保留，總金額不重複', async () => {
    const { store, input, original } = await setupConversion();
    const firstDate = at('2026-01-31 12:00');
    expect(await store.convertToInstallments({ ...input, time: firstDate }, 3, original)).toBe(original.id);
    const rows = (await store.load()).txns.sort((a, b) => a.date.localeCompare(b.date));
    expect(rows.map((row) => [row.date, row.amount, row.note])).toEqual([
      ['2026-01-31', 502, '1/3 期：用品'], ['2026-02-28', 499, '2/3 期：用品'], ['2026-03-31', 499, '3/3 期：用品'],
    ]);
    expect(rows[0].id).toBe(original.id);
    expect(rows[0].lines.map((line) => line.id)).toEqual(original.lines.map((line) => line.id));
    expect(new Set(rows.flatMap((row) => row.lines.map((line) => line.id))).size).toBe(6);
    expect(rows.reduce((total, row) => total + (row.amount ?? 0), 0)).toBe(1500);
    await expect(store.convertToInstallments(input, 3, original)).rejects.toThrow('不能再次改為分期');
  });

  it('明細依編號修改、排序與刪除，新增及複製使用新編號', async () => {
    const { backend, store, original } = await setupConversion();
    const edit = txnToForm(original);
    const [first, second] = original.lines;
    await store.saveTxn(formToTxn({ ...edit, cats: [
      { ...edit.cats[1], amount: 450 }, { category: '食 / 三餐', amount: 25 }, edit.cats[0],
    ] }), original);
    let saved = (await store.load()).txns[0];
    expect(saved.lines.map((line) => line.amount)).toEqual([450, 25, 1000]);
    const added = saved.lines[1].id;
    expect(saved.lines.map((line) => line.id)).toEqual([second.id, added, first.id]);
    expect([first.id, second.id]).not.toContain(added);
    const reordered = txnToForm(saved);
    await store.saveTxn(formToTxn({ ...reordered, cats: reordered.cats.slice(1) }), saved);
    saved = (await store.load()).txns[0];
    expect(saved.lines.map((line) => line.id)).toEqual([added, first.id]);
    expect((await backend.read('moneyLines')).find((row) => row.values.id === second.id)?.values.deletedAt).toBeTruthy();
    const copied = copyTxnForm(saved, saved.time);
    expect(copied.cats.every((line) => !line.id)).toBe(true);
    const copyId = await store.saveTxn(formToTxn(copied));
    const copy = (await store.load()).txns.find((txn) => txn.id === copyId)!;
    expect(copy.lines.every((line) => ![added, first.id, second.id].includes(line.id))).toBe(true);
    const current = txnToForm(saved);
    await expect(store.saveTxn(formToTxn({ ...current, cats: [current.cats[0], current.cats[0]] }), saved)).rejects.toThrow('明細編號');
  });

  it('轉分期須先解除帳單配對，取消配對後清除原入帳日且保留原交易編號', async () => {
    const { store, input, original } = await setupConversion();
    await store.addStatementItems(original.account!, '2026-01-15', [{ date: original.date, postedDate: '2026-01-11',
      description: '用品', amount: original.amount!, origCurrency: null, origAmount: null }]);
    let snap = await store.load();
    await store.finishReconcile(snap.statements[0], [{ item: snap.statementItems[0], txnIds: [original.id] }]);
    snap = await store.load();
    expect(installmentConversionIssue(snap.txns[0], snap)).toContain('取消這筆配對');
    await expect(store.convertToInstallments(input, 3, snap.txns[0])).rejects.toThrow('取消這筆配對');
    await store.setItemMatch(snap.statementItems[0], [NO_MATCH]);
    snap = await store.load();
    expect(await store.convertToInstallments(input, 3, snap.txns[0])).toBe(original.id);
    expect((await store.load()).txns.find((row) => row.id === original.id)?.postedDate).toBeNull();
  });

  it('投資、欠款限制與批次失敗重試不造成部分分期或重複入帳', async () => {
    const { backend, store, input, original } = await setupConversion();
    let snap = await store.load();
    expect(installmentConversionIssue({ ...original, investmentId: 'invest-event' }, snap)).toContain('投資');
    expect(installmentConversionIssue({ ...original, lines: [...original.lines, { ...original.lines[0], kind: '他欠我', person: '小明' }] }, snap)).toContain('借還款');
    const write = backend.writeBatch.bind(backend);
    let failBefore = true;
    backend.writeBatch = async (writes) => {
      if (failBefore) throw new Error('網路中斷');
      await write(writes);
      throw new Error('回應中斷');
    };
    await expect(store.convertToInstallments(input, 3, original)).rejects.toThrow('網路中斷');
    snap = await store.load();
    expect(snap.txns).toHaveLength(1);
    expect(snap.txns[0].amount).toBe(original.amount);
    failBefore = false;
    await expect(store.convertToInstallments(input, 3, original)).rejects.toThrow('回應中斷');
    expect((await store.load()).txns).toHaveLength(3);
    await expect(store.convertToInstallments(input, 3, original)).rejects.toThrow('不能再次改為分期');
    expect((await store.load()).txns).toHaveLength(3);
  });

  it('6 期：每月同一天、零頭在第 1 期、每個明細各自平分、備註加期數', () => {
    const tx = formToTxn({
      ...form({ account: '大戶信用卡', store: '東南旅行社', note: '員旅', cats: [{ category: '食 / 三餐', amount: 31000 }, { category: '住 / 日用品', amount: 497 }] }),
      time: at('2026-01-31 10:00'),
    });
    const list = installmentTxns(tx, 6, refs.accounts);
    expect(list).toHaveLength(6);
    expect(list.map((t) => new Date(t.time).getDate())).toEqual([31, 28, 31, 30, 31, 30]);
    expect(list[0].lines.map((l) => l.amount)).toEqual([5170, 87]);
    expect(list[1].lines.map((l) => l.amount)).toEqual([5166, 82]);
    expect(list.reduce((a, t) => a + (t.amount ?? 0), 0)).toBe(31497);
    expect(list[0]).toMatchObject({ direction: '出', amount: 5257, note: '1/6 期：員旅', store: '東南旅行社' });
    expect(list.every((t) => checkTxn(t, refs).length === 0)).toBe(true);
    expect(() => installmentTxns(tx, 1, refs.accounts)).toThrow('2–60');
  });
});

describe('帳戶後幾碼', () => {
  it('存、顯示；只能填數字', async () => {
    const store = new MoneyStore(new LocalBackend(memoryStorage()));
    await store.load();
    await addTestCategories(store);
    const acc = { type: '信用卡' as const, currency: 'TWD', org: '永豐銀行', openingDate: null, openingBalance: null, closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: true, archived: false, note: null };
    await store.saveAccount({ ...acc, name: '大戶卡', last4: '5009' });
    const snap = await store.load();
    expect(snap.accounts[0].last4).toBe('5009');
    expect(accountLabel(snap.accounts[0])).toBe('大戶卡（5009）');
    await expect(store.saveAccount({ ...acc, name: 'X', last4: '50a9' })).rejects.toThrow('數字');
  });
});

describe('整批補齊（2026-11-19）', () => {
  const acc = { type: '信用卡' as const, currency: 'TWD', org: null, openingDate: null, openingBalance: null, closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: true, archived: false, note: null };
  async function setup() {
    const backend = new LocalBackend(memoryStorage());
    const store = new MoneyStore(backend);
    await store.load();
    await addTestCategories(store);
    await store.saveAccount({ ...acc, name: 'cube信用卡' });
    await store.addPerson('小明');
    return { backend, store };
  }

  it('沒有交易的明細：勾選後合成一筆交易，支出 / 金額由明細算', async () => {
    const { backend, store } = await setup();
    await backend.appendRaw('moneyLines', { kind: '支出', amount: 120, category: '食 / 三餐' });
    await backend.appendRaw('moneyLines', { kind: '支出', amount: 50, category: '食 / 三餐', note: '飲料' });
    await backend.appendRaw('moneyLines', { transaction: 'x1', kind: '他欠我', amount: 80, person: '小明' });
    let snap = await store.load();
    const orphans = snap.issues.filter((i) => i.orphan);
    expect(orphans).toHaveLength(3);
    expect(orphans.map((i) => i.orphan!.group)).toEqual([null, null, 'x1']);
    await store.attachLines(orphans, { time: at('2026-11-18 12:30'), account: 'cube信用卡', paidBy: null, store: '7-11', note: null });
    snap = await store.load();
    expect(snap.issues).toEqual([]);
    expect(snap.txns).toHaveLength(1);
    expect(snap.txns[0]).toMatchObject({ direction: '出', account: 'cube信用卡', amount: 250, store: '7-11' });
    expect(snap.txns[0].lines.map((l) => l.amount)).toEqual([120, 50, 80]);
  });

  it('朋友幫我付：沒有帳戶，補一行我欠他', async () => {
    const { backend, store } = await setup();
    await backend.appendRaw('moneyLines', { kind: '支出', amount: 300, category: '食 / 三餐' });
    let snap = await store.load();
    await store.attachLines(snap.issues, { time: at('2026-11-18 19:00'), account: null, paidBy: '小明', store: null, note: null });
    snap = await store.load();
    expect(snap.issues).toEqual([]);
    expect(snap.txns[0]).toMatchObject({ direction: null, account: null, paidBy: '小明' });
    expect(snap.txns[0].lines.map((l) => [l.kind, l.amount])).toEqual([['支出', 300], ['我欠他', 300]]);
  });

  it('明細沒選分類：整批補齊、在 APP 新增及修改都可先存，之後再補', async () => {
    const { backend, store } = await setup();
    await backend.appendRaw('moneyLines', { kind: '支出', amount: 90 });
    let snap = await store.load();
    await store.attachLines(snap.issues, { time: at('2026-11-18 12:30'), account: 'cube信用卡', paidBy: null, store: null, note: null });
    snap = await store.load();
    expect(snap.issues).toEqual([]);
    expect(snap.txns).toHaveLength(1);
    expect(txnMissingCategory(snap.txns[0])).toBe(true);
    const original = snap.txns[0];
    await store.saveTxn(formToTxn({ ...txnToForm(original), note: '稍後補分類' }), original);
    const incomeId = await store.saveTxn(formToTxn(form({ mode: '收入', account: 'cube信用卡', cats: [{ category: null, amount: 100 }] })));
    const expenseId = await store.saveTxn(formToTxn(form({ account: 'cube信用卡', cats: [{ category: '食 / 三餐', amount: 50 }, { category: null, amount: 20 }] })));
    snap = await store.load();
    expect(snap.issues).toEqual([]);
    expect(snap.txns).toHaveLength(3);
    expect(snap.txns.every(txnMissingCategory)).toBe(true);
    expect(snap.txns.find((txn) => txn.id === original.id)?.note).toBe('稍後補分類');
    expect(snap.txns.find((txn) => txn.id === incomeId)?.amount).toBe(100);
    const expense = snap.txns.find((txn) => txn.id === expenseId)!;
    expect(expense.amount).toBe(70);
    const edit = txnToForm(expense);
    await store.saveTxn(formToTxn({ ...edit, cats: edit.cats.map((line, i) => i === 1 ? { ...line, category: '住 / 日用品' } : line) }), expense);
    expect(txnMissingCategory((await store.load()).txns.find((txn) => txn.id === expenseId)!)).toBe(false);
  });

  it('明細有問題（分類不在清單）時不存，說明原因', async () => {
    const { backend, store } = await setup();
    await backend.appendRaw('moneyLines', { kind: '支出', amount: 100, category: '不存在' });
    const snap = await store.load();
    await expect(store.attachLines(snap.issues, { time: at('2026-11-18 12:30'), account: 'cube信用卡', paidBy: null, store: null, note: null })).rejects.toThrow('不在分類清單');
    expect((await store.load()).txns).toHaveLength(0);
  });

  it('只缺分類的交易：勾多筆、用同一個分類補完；其他問題的不能整批補', async () => {
    const { backend, store } = await setup();
    await backend.appendRaw('moneyTransactions', { time: at('2026-11-17 10:00'), direction: '出', account: 'cube信用卡', amount: 100 });
    await backend.appendRaw('moneyTransactions', { time: at('2026-11-17 11:00'), direction: '出', account: 'cube信用卡', amount: -40 });
    await backend.appendRaw('moneyTransactions', { time: at('2026-11-17 12:00'), direction: '出', account: '不存在', amount: 70 });
    let snap = await store.load();
    const need = snap.issues.filter((i) => i.needsCategory);
    expect(need).toHaveLength(2);
    expect(need.every((i) => i.needsCategory === '支出')).toBe(true);
    const failed = await store.fillCategories(need, '食 / 三餐', null);
    expect(failed).toEqual([]);
    snap = await store.load();
    expect(snap.issues).toHaveLength(1);
    expect(snap.txns.map((t) => [t.direction, t.amount, t.lines[0].amount])).toEqual(
      expect.arrayContaining([
        ['出', 100, 100],
        ['入', 40, -40],
      ]),
    );
  });
});

describe('分類的交易紀錄（#80）', () => {
  const txn = (id: string, date: string, time: number, lines: [string, string | null, number][], extra = {}) => ({ id, date, time, account: '現金', direction: '出',
    amount: lines.reduce((sum, line) => sum + line[2], 0), lines: lines.map(([kind, category, amount], i) => ({ id: `${id}${i}`, kind, category, amount })), ...extra });
  const snap = { accounts: [{ name: '現金', currency: 'TWD' }, { name: '日圓', currency: 'JPY' }], txns: [
    txn('old', '2025-12-31', 1, [['支出', '食', 50]]),
    txn('mixed', '2026-12-02', 20, [['支出', '食 / 三餐 / 早餐', 60], ['支出', '衣', 300]]),
    txn('late', '2026-12-05', 30, [['支出', '食 / 三餐', 100]]),
    txn('converted', '2026-12-05', 40, [['支出', '食', 1000]], { origCurrency: 'JPY', twdAmount: 210, twdStatus: 'final' }),
    txn('yen', '2026-12-01', 10, [['支出', '食', 800]], { account: '日圓' }),
    txn('prefix', '2026-12-05', 31, [['支出', '食品', 9]]), txn('income', '2026-12-05', 32, [['收入', '食', 9]]), txn('none', '2026-12-05', 33, [['支出', null, 9]]),
    txn('zero', '2026-11-05', 5, [['支出', '食', 0]]),
  ] } as unknown as Pick<MoneySnapshot, 'txns' | 'accounts'>;
  const view = (path: string, kind: '支出' | '收入' = '支出') => categoryMonths(snap, { path, kind }).map((g) => [g.month, g.rows.map((r) => `${r.txn.id}:${r.amount}`), g.totals.map((t) => `${t.currency}${t.amount}`)]);

  it('含所有子分類，月份與交易由近到遠；拆分類的交易只算符合的部分，未換算的外幣分開合計', () => {
    expect(view('食')).toEqual([
      ['2026-12', ['converted:1000', 'late:100', 'mixed:60', 'yen:800'], ['TWD370', 'JPY800']],
      ['2026-11', ['zero:0'], ['TWD0']],
      ['2025-12', ['old:50'], ['TWD50']],
    ]);
    expect(view('食 / 三餐')).toEqual([['2026-12', ['late:100', 'mixed:60'], ['TWD160']]]);
    expect(view('食', '收入')).toEqual([['2026-12', ['income:9'], ['TWD9']]]);
    expect(view('住')).toEqual([]);
  });

  it('台幣合計和統計頁的分類金額相同', () => {
    const [stats] = monthStats(snap.txns, [], snap.accounts, '2026-12');
    expect(stats.expenseByTop.find((item) => item.name === '食')?.amount).toBe(categoryMonths(snap, { path: '食', kind: '支出' })[0].totals[0].amount);
  });
});
