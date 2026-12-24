import { describe, expect, it } from 'vitest';
import { autoPayCheck, autoPayShortages, cardDueReminders, LocalBackend, memoryStorage, MoneyStore, voucherExpiryReminders, type Account, type Statement, type StatementItem, type Txn } from '../src';

const acc = (patch: Partial<Account> = {}) => ({ rowNumber: 2, id: 'card', name: '大戶卡', type: '信用卡', currency: 'TWD', org: null, last4: null,
  openingDate: null, openingBalance: null, closingDay: 25, dueDay: 10, fxFeeRate: null, expiryDate: null, monthlyCheck: false, archived: false, sort: null, note: null, ...patch }) as Account;
const txn = (date: string, patch: Partial<Txn> = {}) => ({ id: date, date, direction: '出', account: '大戶卡', amount: 500, toAccount: null, toAmount: null,
  origCurrency: null, twdAmount: null, postedDate: null, statement: null, cardPayments: [], payments: [], lines: [], ...patch }) as unknown as Txn;
const pay = (date: string, amount: number, statement: string | null = null) => txn(date, { direction: '轉帳', account: '銀行', toAccount: '大戶卡', amount, statement });
const bill = (patch: Partial<Statement> = {}) => ({ rowNumber: 2, id: 's12', account: '大戶卡', closeDate: '2026-12-25', dueDate: '2027-01-10', amountDue: 12350, doneAt: null, note: null, ...patch }) as Statement;
const cards = (today: string, { accounts = [acc()], statements = [] as Statement[], statementItems = [] as StatementItem[], txns = [] as Txn[] }) =>
  cardDueReminders({ accounts, statements, statementItems, txns }, today).map((r) => [r.closeDate, r.dueDate, r.amount, r.hasStatement, r.overdue]);

describe('信用卡繳款提醒（2026-12-23 使用者決定）', () => {
  it('期限 3 天前開始、過期改為逾期並保留 30 天', () => {
    const statements = [bill()];
    expect(cards('2027-01-06', { statements })).toEqual([]);
    expect(cards('2027-01-07', { statements })).toEqual([['2026-12-25', '2027-01-10', 12350, true, false]]);
    expect(cards('2027-01-10', { statements })[0][4]).toBe(false);
    expect(cards('2027-01-11', { statements })[0][4]).toBe(true);
    expect(cards('2027-02-09', { statements })).toHaveLength(1);
    expect(cards('2027-02-10', { statements })).toEqual([]);
  });

  it('部分繳款顯示剩餘，繳清、停用或應繳 0 不提醒', () => {
    expect(cards('2027-01-08', { statements: [bill()], txns: [pay('2027-01-05', 2350, 's12')] })[0][2]).toBe(10000);
    expect(cards('2027-01-08', { statements: [bill()], txns: [pay('2027-01-05', 12350, 's12')] })).toEqual([]);
    expect(cards('2027-01-08', { statements: [bill({ amountDue: 0 })] })).toEqual([]);
    expect(cards('2027-01-08', { statements: [bill()], accounts: [acc({ archived: true })] })).toEqual([]);
  });

  it('帳單沒有期限時依帳戶繳款日算，兩者都沒有就不提醒', () => {
    expect(cards('2027-01-08', { statements: [bill({ dueDate: null })] })[0][1]).toBe('2027-01-10');
    expect(cards('2027-01-08', { statements: [bill({ dueDate: null })], accounts: [acc({ dueDay: null })] })).toEqual([]);
  });

  it('還沒建立帳單：有刷卡才提醒，結帳後記過繳款就不提醒', () => {
    expect(cards('2027-01-07', { txns: [txn('2026-12-10')] })).toEqual([['2026-12-25', '2027-01-10', null, false, false]]);
    expect(cards('2027-01-07', {})).toEqual([]);
    expect(cards('2027-01-07', { txns: [txn('2026-12-26')] })).toEqual([]);
    expect(cards('2027-01-07', { txns: [txn('2026-12-24', { postedDate: '2026-12-27' })] })).toEqual([]);
    expect(cards('2027-01-07', { txns: [txn('2026-12-10'), pay('2027-01-03', 500)] })).toEqual([]);
    // 結帳前繳的是上一期；指定繳其他帳單的也不算這期
    expect(cards('2027-01-07', { txns: [txn('2026-12-10'), pay('2026-12-09', 500)] })).toHaveLength(1);
    expect(cards('2027-01-07', { txns: [txn('2026-12-10'), pay('2027-01-03', 500, 's11')] })).toHaveLength(1);
    // 外幣刷卡還沒補台幣金額
    expect(cards('2027-01-07', { txns: [txn('2026-12-10', { origCurrency: 'JPY' })] })).toHaveLength(1);
  });

  it('實際結帳日差幾天仍是同一期，不重複提醒；沒填應繳金額也提醒', () => {
    const txns = [txn('2026-12-10')];
    expect(cards('2027-01-08', { txns, statements: [bill({ closeDate: '2026-12-28', amountDue: null })] })).toEqual([['2026-12-28', '2027-01-10', null, true, false]]);
    expect(cards('2027-01-08', { statements: [bill({ amountDue: null })] })).toEqual([]);
  });

  it('月底結帳、同月或隔月繳款都算得到', () => {
    expect(cards('2027-03-13', { accounts: [acc({ closingDay: 31, dueDay: 15 })], txns: [txn('2027-02-20')] })).toEqual([['2027-02-28', '2027-03-15', null, false, false]]);
    expect(cards('2027-01-28', { accounts: [acc({ closingDay: 5, dueDay: 30 })], txns: [txn('2027-01-02')] })).toEqual([['2027-01-05', '2027-01-30', null, false, false]]);
  });
});

describe('禮券／儲值卡到期提醒（2026-12-23 使用者決定）', () => {
  const gift = (patch: Partial<Account> = {}) => acc({ id: 'gift', name: '百貨禮券', type: '禮券', expiryDate: '2027-01-31', openingDate: '2026-12-01', openingBalance: 2000, ...patch });
  const vouchers = (today: string, account: Account, txns: Txn[] = []) => voucherExpiryReminders({ accounts: [account], txns }, today).map((r) => [r.balance, r.expired]);
  it('到期 30 天前開始，過期後保留 30 天', () => {
    expect(vouchers('2026-12-31', gift())).toEqual([]);
    expect(vouchers('2027-01-01', gift())).toEqual([[2000, false]]);
    expect(vouchers('2027-01-31', gift())).toEqual([[2000, false]]);
    expect(vouchers('2027-02-01', gift())).toEqual([[2000, true]]);
    expect(vouchers('2027-03-02', gift())).toEqual([[2000, true]]);
    expect(vouchers('2027-03-03', gift())).toEqual([]);
  });
  it('用完、停用、其他帳戶類型不提醒；算不出餘額仍提醒', () => {
    expect(vouchers('2027-01-10', gift(), [txn('2026-12-20', { account: '百貨禮券', amount: 2000 })])).toEqual([]);
    expect(vouchers('2027-01-10', gift({ archived: true }))).toEqual([]);
    expect(vouchers('2027-01-10', gift({ type: '現金' }))).toEqual([]);
    expect(vouchers('2027-01-10', gift({ type: '儲值卡', openingBalance: null }))).toEqual([[null, false]]);
  });
});

describe('信用卡自動扣款餘額檢查（2026-12-24 使用者決定）', () => {
  const bank = (patch: Partial<Account> = {}) => acc({ id: 'bank', name: '銀行', type: '銀行', openingDate: '2026-11-30', openingBalance: 20000, closingDay: null, dueDay: null, ...patch });
  const card = (patch: Partial<Account> = {}) => acc({ autoPayAccount: '銀行', ...patch });
  const second = card({ id: 'card2', name: '第二張', closingDay: 20, dueDay: 5 });
  const bills = [bill(), bill({ id: 't12', account: '第二張', closeDate: '2026-12-20', dueDate: null, amountDue: 9000 })];
  const check = (patch: { accounts?: Account[]; statements?: Statement[]; txns?: Txn[]; statementItems?: StatementItem[] } = {}, today = '2026-12-28') => {
    const snap = { accounts: [bank(), card(), second], statements: bills, statementItems: [] as StatementItem[], txns: [] as Txn[], ...patch };
    return { result: autoPayCheck(snap, snap.accounts[0], today), shortages: autoPayShortages(snap, today) };
  };

  it('多張卡合計，餘額不足算出需補金額與最早繳款日', () => {
    const { result, shortages } = check();
    expect(result).toMatchObject({ balance: 20000, total: 21350, after: -1350, shortage: 1350, unknown: 0, nextDue: '2027-01-05' });
    expect(result!.cards.map((c) => c.billed)).toEqual([12350, 9000]);
    expect(shortages).toHaveLength(1);
  });

  it('剛好夠扣不提醒；部分繳款後餘額與待扣一起減少', () => {
    expect(check({ accounts: [bank({ openingBalance: 21350 }), card(), second] })).toMatchObject({ result: { after: 0, shortage: 0 }, shortages: [] });
    expect(check({ txns: [pay('2026-12-27', 2350, 's12')] }).result).toMatchObject({ balance: 17650, total: 19000, shortage: 1350 });
    expect(check({ txns: [pay('2026-12-27', 12350, 's12')] }).result).toMatchObject({ balance: 7650, total: 9000, shortage: 1350 });
  });

  it('未出帳消費另列：不含已結帳、繳款轉帳、未來分期與已在帳單上的', () => {
    const txns = [txn('2026-12-10'), txn('2026-12-26', { amount: 300 }), txn('2026-12-27', { direction: '入', amount: 100 }), txn('2027-01-26', { amount: 999 }),
      txn('2026-12-28', { id: 'matched', amount: 70 }), txn('2026-12-27', { id: 'fx', origCurrency: 'JPY' }), pay('2026-12-27', 50)];
    const statementItems = [{ account: '大戶卡', closeDate: '2026-12-25', matched: ['matched'] }] as unknown as StatementItem[];
    const { result } = check({ txns, statementItems });
    expect(result!.cards[0]).toMatchObject({ unbilled: 200, unbilledPending: 1, billed: 12350 });
    expect(result!.total).toBe(21350);
    expect(check({ accounts: [bank(), card({ closingDay: null })], statements: [] }).result!.cards[0].unbilled).toBeNull();
  });

  it('已結帳但不知道應繳金額：標示未知，不算進合計', () => {
    const { result, shortages } = check({ accounts: [bank(), card()], statements: [], txns: [txn('2026-12-10')] });
    expect(result).toMatchObject({ total: 0, unknown: 1, shortage: 0 });
    expect(result!.cards[0].periods).toEqual([{ closeDate: '2026-12-25', dueDate: '2027-01-10', amount: null }]);
    expect(shortages).toEqual([]);
  });

  it('不知道餘額、停用、沒有待扣時不提醒；沒有對應的卡不顯示', () => {
    expect(check({ accounts: [bank({ openingDate: null, openingBalance: null }), card()] })).toMatchObject({ result: { after: null, shortage: 0 }, shortages: [] });
    expect(check({ accounts: [bank({ archived: true }), card()] }).shortages).toEqual([]);
    expect(check({ accounts: [bank({ openingBalance: -100 }), card()], statements: [] }).shortages).toEqual([]);
    expect(check({ accounts: [bank(), card({ archived: true })] }).result).toBeNull();
    expect(check({ accounts: [bank(), card({ autoPayAccount: null })] }).result).toBeNull();
  });

  it('儲存設定、銀行改名一起改、擋下不同幣別與不是銀行的帳戶', async () => {
    const store = new MoneyStore(new LocalBackend(memoryStorage()));
    const input = { currency: 'TWD', org: null, openingDate: null, openingBalance: null, closingDay: null, dueDay: null, fxFeeRate: null, expiryDate: null, monthlyCheck: true, archived: false, note: null };
    await store.load();
    await store.saveAccount({ ...input, name: '活存', type: '銀行' });
    await store.saveAccount({ ...input, name: '美金', type: '銀行', currency: 'USD' });
    await store.saveAccount({ ...input, name: '錢包', type: '現金' });
    for (const name of ['卡一', '卡二']) await store.saveAccount({ ...input, name, type: '信用卡', autoPayAccount: '活存' });
    await expect(store.saveAccount({ ...input, name: '卡三', type: '信用卡', autoPayAccount: '美金' })).rejects.toThrow('幣別');
    await expect(store.saveAccount({ ...input, name: '卡三', type: '信用卡', autoPayAccount: '錢包' })).rejects.toThrow('不是銀行帳戶');
    const find = async (name: string) => (await store.load()).accounts.find((a) => a.name === name)!;
    const old = await find('活存');
    await expect(store.saveAccount({ ...old, currency: 'USD' }, old)).rejects.toThrow('自動扣款帳戶');
    await store.saveAccount({ ...old, name: '大戶活存' }, old);
    expect((await find('卡一')).autoPayAccount).toBe('大戶活存');
    expect((await find('卡二')).autoPayAccount).toBe('大戶活存');
    const cardOne = await find('卡一');
    await store.saveAccount({ ...cardOne, autoPayAccount: null }, cardOne);
    expect((await find('卡一')).autoPayAccount).toBeNull();
  });
});
