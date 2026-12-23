/**
 * 綜合首頁的記帳提醒：信用卡繳款（#9）、禮券／儲值卡到期（#10）。只用已載入的快照計算，不讀寫試算表。
 * （2026-12-23 使用者決定：繳款期限 3 天前、到期 30 天前開始提醒；過期後最多再顯示 30 天。）
 */
import type { Account, MoneySnapshot, Statement, Txn } from './money';
import { accountBalance, dueDateFor, roundMoney } from './money';
import { isStatementPaid, monthlyCloseDate, periodStart, statementPaid, stmtAmount } from './statement';
import { addDays } from './time';

export const CARD_DUE_LEAD_DAYS = 3;
export const VOUCHER_EXPIRY_LEAD_DAYS = 30;
export const OVERDUE_KEEP_DAYS = 30;
/** 實際結帳日可能因假日前後移動；推估的結帳日和已建立帳單相差這幾天內，視為同一期 */
const SAME_PERIOD_DAYS = 15;

export interface CardDueReminder {
  account: Account;
  closeDate: string;
  dueDate: string;
  /** 還要繳多少；還沒建立帳單、或帳單沒填應繳金額 → null */
  amount: number | null;
  hasStatement: boolean;
  overdue: boolean;
}

export interface VoucherExpiryReminder {
  account: Account;
  expiryDate: string;
  /** 沒填期初餘額 → null（仍然提醒） */
  balance: number | null;
  expired: boolean;
}

const inWindow = (date: string, today: string, lead: number) => date <= addDays(today, lead) && date >= addDays(today, -OVERDUE_KEEP_DAYS);

/** 結帳日後有沒有記過繳這張卡的轉帳；已指定繳其他期帳單的不算 */
const paidAfterClose = (txns: Txn[], account: string, closeDate: string) => txns.some((t) => t.direction === '轉帳' && t.date > closeDate &&
  ((t.toAccount === account && !t.statement) || t.cardPayments.some((x) => x.account === account && !x.statement)));

/** 這期有沒有刷卡（start 不含）；外幣刷卡還沒補台幣金額的也算 */
const hasSpending = (txns: Txn[], account: Account, start: string, closeDate: string) => txns.some((t) => {
  const date = t.postedDate ?? t.date;
  if (date <= start || date > closeDate) return false;
  return stmtAmount(t, account) > 0 || (t.direction === '出' && t.account === account.name && !t.payments?.length && !!t.origCurrency && t.twdAmount == null && !!t.amount);
});

/** 快到繳款期限（或已過期限）還沒繳清的信用卡，期限早的在前 */
export function cardDueReminders({ accounts, statements, statementItems, txns }: Pick<MoneySnapshot, 'accounts' | 'statements' | 'statementItems' | 'txns'>, today: string): CardDueReminder[] {
  const out: CardDueReminder[] = [];
  for (const account of accounts) {
    if (account.type !== '信用卡' || account.archived) continue;
    const bills = statements.filter((s) => s.account === account.name);
    const add = (closeDate: string, dueDate: string, bill: Statement | null) => out.push({
      account, closeDate, dueDate, hasStatement: !!bill, overdue: dueDate < today,
      amount: bill?.amountDue == null ? null : roundMoney(bill.amountDue - statementPaid(bill, txns), account.currency),
    });
    for (const bill of bills) {
      const due = bill.dueDate ?? dueDateFor(account, bill.closeDate);
      if (!due || !inWindow(due, today, CARD_DUE_LEAD_DAYS) || isStatementPaid(bill, txns)) continue;
      if (bill.amountDue == null) {
        // 沒填應繳金額的帳單，比照還沒建立帳單判斷
        const used = statementItems.some((i) => i.account === account.name && i.closeDate === bill.closeDate) ||
          hasSpending(txns, account, periodStart(statements, account.name, bill.closeDate), bill.closeDate);
        if (!used || paidAfterClose(txns, account.name, bill.closeDate)) continue;
      }
      add(bill.closeDate, due, bill);
    }
    // （2026-12-23 使用者決定：還沒建立帳單也提醒；那期沒有刷卡，或結帳後已記繳款就不提醒。）
    if (!account.closingDay || !account.dueDay) continue;
    const [year, month] = today.split('-').map(Number);
    // 繳款期限最晚在結帳日後一個月，加上過期後保留 30 天，往前看 3 個月就夠
    const monthKey = (back: number) => {
      const n = year * 12 + month - 1 - back;
      return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
    };
    for (let back = 0; back <= 3; back++) {
      const closeDate = monthlyCloseDate(account, monthKey(back));
      if (closeDate >= today) continue;
      const due = dueDateFor(account, closeDate)!;
      if (!inWindow(due, today, CARD_DUE_LEAD_DAYS)) continue;
      if (bills.some((s) => s.closeDate >= addDays(closeDate, -SAME_PERIOD_DAYS) && s.closeDate <= addDays(closeDate, SAME_PERIOD_DAYS))) continue;
      // 上一期有實際帳單就從它的結帳日算起，沒有就用推估的上期結帳日
      const estimated = monthlyCloseDate(account, monthKey(back + 1));
      const previous = bills.map((s) => s.closeDate).filter((d) => d < closeDate && d >= addDays(estimated, -SAME_PERIOD_DAYS)).sort().at(-1);
      if (!hasSpending(txns, account, previous ?? estimated, closeDate) || paidAfterClose(txns, account.name, closeDate)) continue;
      add(closeDate, due, null);
    }
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

/** 快到期（或剛過期）還有餘額的禮券、儲值卡，到期早的在前 */
export function voucherExpiryReminders({ accounts, txns }: Pick<MoneySnapshot, 'accounts' | 'txns'>, today: string): VoucherExpiryReminder[] {
  return accounts.flatMap((account) => {
    const expiryDate = account.expiryDate;
    if (account.archived || (account.type !== '禮券' && account.type !== '儲值卡') || !expiryDate || !inWindow(expiryDate, today, VOUCHER_EXPIRY_LEAD_DAYS)) return [];
    const balance = accountBalance(account, txns);
    return balance != null && balance <= 0 ? [] : [{ account, expiryDate, balance, expired: expiryDate < today }];
  }).sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
}
