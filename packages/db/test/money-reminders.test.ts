import { describe, expect, it } from 'vitest';
import { cardDueReminders, voucherExpiryReminders, type Account, type Statement, type StatementItem, type Txn } from '../src';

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
