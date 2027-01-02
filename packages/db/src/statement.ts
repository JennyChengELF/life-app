/**
 * 記帳第 3 輪：帳單對帳、月底盤點（2026-11-18 確認，見 規劃.md 記帳段落）。
 * 這裡只放計算（不讀寫試算表）；讀寫在 MoneyStore。
 * - 一期帳單 = 帳戶＋結帳日；期間是「上一期結帳日的隔天 ~ 這期結帳日」
 * - 金額照帳單的正負：信用卡刷卡正、退款負；銀行存入正、支出負
 * - 自動配對：金額相同且日期相差 3 天內；帳單有、記帳沒有 → 補登；記帳有、帳單沒有 → 留到下一期
 * - 哪些交易已經對過帳，看帳單明細的 matched（不另外存在交易上）
 */
import type { Account, BalanceCheck, EntryForm, MoneySnapshot, Statement, StatementItem, Txn } from './money';
import { accountBalance, accountDelta, addMonthsToDate, dayOfMonth, emptyForm, isMonthlyReconcileAccount, lastCategoryOfStore, NO_MATCH, roundMoney } from './money';
import { addDays, startOfDay } from './time';
import { moneyReminderSettings, type MoneyReminderSettings } from './money-reminder-settings';
import { cardOriginal, sameOriginal, statementOriginal } from './statement-fx';

const same = (a: number, b: number) => Math.abs(a - b) < 0.005;
const dayDiff = (a: string, b: string) => Math.round(Math.abs(startOfDay(a) - startOfDay(b)) / 86400000);

/** 可以對帳的帳戶類型（現金、定存、禮券沒有帳單） */
export const RECONCILE_TYPES = ['銀行', '信用卡', '電子支付', '儲值卡'];
export const canReconcile = (acc: Pick<Account, 'type'>) => RECONCILE_TYPES.includes(acc.type);

/** 2026-12-30 使用者決定：帳戶帳單依新到舊，同月多期才在選項顯示日期，完整結帳日保留作為選取依據。 */
export function statementPeriodOptions(statements: Statement[], account: string) {
  const rows = statements.filter((statement) => statement.account === account).sort((a, b) => b.closeDate.localeCompare(a.closeDate));
  const counts = new Map<string, number>();
  for (const statement of rows) {
    const month = statement.closeDate.slice(0, 7);
    counts.set(month, (counts.get(month) ?? 0) + 1);
  }
  return rows.map((statement) => {
    const month = statement.closeDate.slice(0, 7);
    const label = ((counts.get(month) ?? 0) > 1 ? statement.closeDate : month).replaceAll('-', '/');
    return { statement, label };
  });
}

export type MonthlyReconcileStatus = '未對帳' | '已對帳' | '本期無記帳';
export interface MonthlyReconcileRow {
  account: Account;
  statement: Statement | null;
  closeDate: string;
  status: MonthlyReconcileStatus;
}

/** 所選月份的預計結帳日；信用卡沒有設定結帳日時先以月底判斷。 */
export function monthlyCloseDate(account: Pick<Account, 'type' | 'closingDay'>, month: string): string {
  const [year, number] = month.split('-').map(Number);
  return dayOfMonth(year, number, account.type === '信用卡' && account.closingDay ? account.closingDay : 31);
}

/** （2026-12-17 使用者確認：先依對帳狀態、再依帳戶類型排序；當期無異動也無帳單明細另列。） */
export function monthlyReconcileRows({ accounts, statements, statementItems, txns }: Pick<MoneySnapshot, 'accounts' | 'statements' | 'statementItems' | 'txns'>, month: string): MonthlyReconcileRow[] {
  const included = accounts.filter((account) => !account.archived && isMonthlyReconcileAccount(account) && account.monthlyReconcile);
  const byName = new Map(included.map((account) => [account.name, account]));
  const byAccount = new Map<string, Statement[]>();
  for (const statement of statements) {
    const list = byAccount.get(statement.account);
    if (list) list.push(statement);
    else byAccount.set(statement.account, [statement]);
  }
  const itemPeriods = new Map<string, Set<string>>();
  const matchedPeriods = new Map<string, Map<string, string>>();
  for (const item of statementItems) {
    const account = byName.get(item.account);
    if (!account) continue;
    let periods = itemPeriods.get(item.account);
    if (!periods) itemPeriods.set(item.account, periods = new Set());
    periods.add(item.closeDate);
    if (account.type !== '信用卡' || item.matched.includes(NO_MATCH)) continue;
    let matched = matchedPeriods.get(item.account);
    if (!matched) matchedPeriods.set(item.account, matched = new Map());
    for (const id of item.matched) matched.set(id, item.closeDate);
  }
  // 一次掃描交易，索引實際涉及的帳戶；不為每個帳戶重複掃整份記帳，也不讀試算表。
  const dates = new Map<string, Set<string>>();
  for (const txn of txns) {
    const names = new Set([txn.account, txn.toAccount, ...(txn.payments ?? []).map((p) => p.account), ...txn.cardPayments.map((p) => p.account)]);
    for (const name of names) {
      const account = name && byName.get(name);
      if (!account) continue;
      const pendingFx = txn.account === account.name && !txn.payments?.length && txn.origCurrency && account.currency === 'TWD' && txn.twdAmount == null && !!txn.amount;
      if (stmtAmount(txn, account) === 0 && !pendingFx) continue;
      const date = account.type === '信用卡' ? matchedPeriods.get(account.name)?.get(txn.id) ?? txn.postedDate ?? txn.date : txn.date;
      let activity = dates.get(account.name);
      if (!activity) dates.set(account.name, activity = new Set());
      activity.add(date);
    }
  }
  const previousMonth = addMonthsToDate(`${month}-01`, -1).slice(0, 7);
  const rows = included.flatMap<MonthlyReconcileRow>((account) => {
    const bills = byAccount.get(account.name) ?? [];
    const activity = [...(dates.get(account.name) ?? [])];
    const periods = itemPeriods.get(account.name);
    const closeDates = bills.filter((bill) => bill.closeDate.startsWith(month));
    const selected: (Statement | null)[] = closeDates.length ? closeDates : [null];
    return selected.map((statement) => {
      const closeDate = statement?.closeDate ?? monthlyCloseDate(account, month);
      let hasActivity: boolean;
      if (account.type === '銀行') {
        hasActivity = activity.some((date) => date.startsWith(month));
      } else {
        // 有實際前一期結帳日就用它；跨過沒有帳單的月份時依固定結帳日推估當期起日。
        const previous = bills.filter((bill) => bill.closeDate < closeDate && bill.closeDate >= `${previousMonth}-01`)
          .map((bill) => bill.closeDate).sort().at(-1);
        const start = previous ?? (account.closingDay || !statement ? monthlyCloseDate(account, previousMonth) : addMonthsToDate(closeDate, -1));
        hasActivity = activity.some((date) => date > start && date <= closeDate);
      }
      const hasItems = statement ? periods?.has(closeDate) : [...(periods ?? [])].some((date) => date.startsWith(month));
      const status = statement?.doneAt != null ? '已對帳' : hasActivity || hasItems ? '未對帳' : '本期無記帳';
      return { account, statement, closeDate, status };
    });
  });
  const order: MonthlyReconcileStatus[] = ['未對帳', '已對帳', '本期無記帳'];
  return rows.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || Number(a.account.type === '信用卡') - Number(b.account.type === '信用卡'));
}

/** 這筆交易在帳單上的金額（照帳單的正負）；和這個帳戶無關 → 0 */
export function stmtAmount(t: Txn, acc: Pick<Account, 'name' | 'type' | 'currency'>): number {
  const d = accountDelta(t, acc.name, acc.currency);
  return roundMoney(acc.type === '信用卡' ? -d : d, acc.currency);
}

/** 帳單明細比對用的日期：消費日，沒有就用入帳日 */
export const itemDate = (i: Pick<StatementItem, 'date' | 'postedDate'>) => i.date ?? i.postedDate;

/** 這一期從哪天之後開始（不含這天）：上一期的結帳日；第一期 = 結帳日往前一個月 */
export function periodStart(statements: Statement[], account: string, closeDate: string): string {
  const prev = statements.filter((s) => s.account === account && s.closeDate < closeDate).map((s) => s.closeDate);
  return prev.length ? prev.sort().at(-1)! : addMonthsToDate(closeDate, -1);
}

export interface ReconcilePair {
  item: StatementItem;
  txns: Txn[];
  /** APP 自動配對的（還沒寫進試算表） */
  auto: boolean;
}

export interface ReconcileResult {
  /** 這一期的期間（start 不含） */
  start: string;
  pairs: ReconcilePair[];
  /** 帳單有、記帳沒有（含手動取消配對的） */
  itemsOnly: StatementItem[];
  /** 記帳有、帳單沒有（留到下一期） */
  txnsOnly: Txn[];
  /** 還沒配對、可以手動選的交易（含結帳日後 3 天內的） */
  pool: Txn[];
  /** 帳單的一行 → 建議一起配對的幾筆（同一天、加總剛好等於帳單金額） */
  suggestions: Map<string, Txn[][]>;
}

/**
 * 對帳：帳單明細和這個帳戶的交易配對。
 * 交易範圍：這個帳戶第一期開始之後、到結帳日 3 天後，還沒在別期配對過的
 * （「記帳有、帳單沒有」會一直留到之後的期別，直到配對為止）
 */
export function reconcile(snap: Pick<MoneySnapshot, 'txns' | 'statements' | 'statementItems'>, acc: Account, stmt: Pick<Statement, 'id' | 'closeDate'>): ReconcileResult {
  const mine = snap.statements.filter((s) => s.account === acc.name);
  const closeDate = stmt.closeDate;
  const start = periodStart(snap.statements, acc.name, closeDate);
  const floor = [start, ...mine.map((s) => periodStart(snap.statements, acc.name, s.closeDate))].sort()[0];
  const items = snap.statementItems.filter((i) => i.account === acc.name && i.closeDate === closeDate);
  const elsewhere = new Set(snap.statementItems.filter((i) => i.account === acc.name && i.closeDate !== closeDate).flatMap((i) => i.matched));
  const limit = addDays(closeDate, 3);
  const byId = new Map<string, Txn>();
  for (const t of snap.txns) {
    if (t.date <= floor || t.date > limit || elsewhere.has(t.id) || (stmtAmount(t, acc) === 0 && cardOriginal(t, acc) == null)) continue;
    byId.set(t.id, t);
  }
  const used = new Set<string>();
  const pairs: ReconcilePair[] = [];
  const itemsOnly: StatementItem[] = [];
  const waiting: StatementItem[] = [];
  // 已經寫進試算表的配對
  for (const it of items) {
    if (it.matched.includes(NO_MATCH)) {
      itemsOnly.push(it);
      continue;
    }
    const ts = it.matched.map((id) => byId.get(id)).filter((t): t is Txn => !!t && !used.has(t.id));
    if (!ts.length) {
      waiting.push(it);
      continue;
    }
    ts.forEach((t) => used.add(t.id));
    pairs.push({ item: it, txns: ts, auto: false });
  }
  // （2026-12-28 使用者決定：台幣信用卡原幣相符優先配對；仍有歧義由使用者確認。）
  const sorted = [...waiting].sort((a, b) => (itemDate(a) ?? '').localeCompare(itemDate(b) ?? ''));
  const originalCandidates = new Map<string, { txn: Txn; score: number }[]>();
  if (acc.type === '信用卡' && acc.currency === 'TWD') {
    for (const it of sorted) {
      const d = itemDate(it), original = statementOriginal(it);
      if (!d || original == null) continue;
      const candidates = [...byId.values()].flatMap((txn) => {
        const amount = cardOriginal(txn, acc), diff = dayDiff(d, txn.date);
        if (used.has(txn.id) || txn.origCurrency !== it.origCurrency || amount == null || !sameOriginal(amount, original) || diff > 3) return [];
        const nameMatch = !!it.description && !!txn.statementText && normText(it.description) === normText(txn.statementText);
        return [{ txn, score: diff - (nameMatch ? 4 : 0) }];
      }).sort((a, b) => a.score - b.score);
      if (candidates.length) originalCandidates.set(it.id, candidates.filter((candidate) => candidate.score === candidates[0].score));
    }
  }
  const originalMatched = new Set<string>();
  for (const it of sorted) {
    const candidates = originalCandidates.get(it.id);
    if (candidates?.length !== 1) continue;
    const { txn, score } = candidates[0];
    if ([...originalCandidates].some(([id, others]) => id !== it.id && others.some((other) => other.txn.id === txn.id && other.score <= score))) continue;
    used.add(txn.id);
    originalMatched.add(it.id);
    pairs.push({ item: it, txns: [txn], auto: true });
  }
  const reserved = new Set([...originalCandidates].filter(([id]) => !originalMatched.has(id)).flatMap(([, candidates]) => candidates.map(({ txn }) => txn.id)));
  const originalGroups = (it: StatementItem, list: Txn[]) => {
    const original = statementOriginal(it), date = itemDate(it);
    if (acc.type !== '信用卡' || acc.currency !== 'TWD' || original == null || !date) return [];
    const sameDay = list.filter((t) => t.date === date && t.origCurrency === it.origCurrency && Math.sign(cardOriginal(t, acc) ?? 0) === Math.sign(original)).slice(0, 12);
    return subsetsSumming(sameDay, (t) => cardOriginal(t, acc)!, original, 4, 3, sameOriginal);
  };
  // 原幣資料缺少或舊交易只有台幣時，沿用原本的台幣配對。
  for (const it of sorted) {
    if (originalMatched.has(it.id)) continue;
    if (originalCandidates.has(it.id) || originalGroups(it, [...byId.values()].filter((t) => !used.has(t.id))).length) {
      itemsOnly.push(it);
      continue;
    }
    const d = itemDate(it);
    let best: Txn | null = null;
    let bestScore = Infinity;
    let tied = false;
    for (const t of byId.values()) {
      if (used.has(t.id) || reserved.has(t.id) || !same(stmtAmount(t, acc), it.amount)) continue;
      if (!d && (it.origCurrency || t.origCurrency)) continue;
      if (acc.type === '信用卡' && acc.currency === 'TWD' && t.origCurrency &&
        (statementOriginal(it) != null || (it.origCurrency && !['TWD', 'NTD'].includes(it.origCurrency) && it.origCurrency !== t.origCurrency))) continue;
      const diff = d ? dayDiff(d, t.date) : 0;
      if (diff > 3) continue;
      const score = diff - (it.description && t.statementText === it.description ? 0.5 : 0);
      if (score < bestScore) {
        best = t;
        bestScore = score;
        tied = false;
      } else if (score === bestScore && (it.origCurrency || t.origCurrency || best?.origCurrency)) tied = true;
    }
    if (best && !tied) {
      used.add(best.id);
      pairs.push({ item: it, txns: [best], auto: true });
    } else itemsOnly.push(it);
  }
  const pool = [...byId.values()].filter((t) => !used.has(t.id)).sort((a, b) => a.time - b.time);
  // 沒合成一筆交易的舊紀錄：同一天、加總剛好等於帳單金額的幾筆（2–4 筆）
  const suggestions = new Map<string, Txn[][]>();
  for (const it of itemsOnly) {
    if (it.matched.includes(NO_MATCH)) continue;
    const d = itemDate(it);
    if (!d) continue;
    const day = pool.filter((t) => t.date === d).slice(0, 12);
    const original = originalGroups(it, pool);
    const nativeOnly = acc.type === '信用卡' && acc.currency === 'TWD' && statementOriginal(it) != null;
    const found = original.length ? original : subsetsSumming(day.filter((t) => !nativeOnly || !t.origCurrency), (t) => stmtAmount(t, acc), it.amount, 4, 3);
    if (found.length) suggestions.set(it.id, found);
  }
  pairs.sort((a, b) => (itemDate(a.item) ?? '').localeCompare(itemDate(b.item) ?? '') || a.item.rowNumber - b.item.rowNumber);
  itemsOnly.sort((a, b) => (itemDate(a) ?? '').localeCompare(itemDate(b) ?? '') || a.rowNumber - b.rowNumber);
  return { start, pairs, itemsOnly, txnsOnly: pool.filter((t) => t.date <= closeDate), pool, suggestions };
}

/** 找加總剛好等於 target 的組合（2 ~ maxSize 筆，最多 maxFound 組） */
function subsetsSumming<T>(list: T[], val: (x: T) => number, target: number, maxSize: number, maxFound: number, matches = same): T[][] {
  const out: T[][] = [];
  const pick: T[] = [];
  const walk = (from: number, total: number) => {
    if (out.length >= maxFound) return;
    if (pick.length >= 2 && matches(total, target)) {
      out.push([...pick]);
      return;
    }
    if (pick.length >= maxSize) return;
    for (let i = from; i < list.length; i++) {
      pick.push(list[i]);
      walk(i + 1, total + val(list[i]));
      pick.pop();
    }
  };
  walk(0, 0);
  return out;
}

// ───────────── 繳卡費 ─────────────

/** 這期繳了多少：包含舊的單卡轉帳，以及銀行一筆扣款拆給多卡／多期的分配。 */
export function statementPaid(stmt: Pick<Statement, 'id' | 'account'>, txns: Txn[]): number {
  return txns.reduce((paid, t) => {
    if (t.direction !== '轉帳') return paid;
    if (t.statement === stmt.id && t.toAccount === stmt.account) paid += t.toAmount ?? t.amount ?? 0;
    paid += t.cardPayments.filter((x) => x.statement === stmt.id && x.account === stmt.account).reduce((n, x) => n + x.amount, 0);
    return paid;
  }, 0);
}

/** 2026-12-29 使用者決定：負數帳單可抵扣同機構帳單，已抵扣的金額不能再次使用。 */
export function statementPaymentRemaining(stmt: Statement, txns: Txn[]): number | null {
  if (stmt.amountDue == null) return null;
  const remaining = stmt.amountDue - statementPaid(stmt, txns);
  if (same(remaining, 0)) return 0;
  return stmt.amountDue < 0 ? Math.min(0, remaining) : Math.max(0, remaining);
}

/** 這期繳清了沒（沒填應繳金額時：有繳就算） */
export function isStatementPaid(stmt: Statement, txns: Txn[]): boolean {
  const paid = statementPaid(stmt, txns);
  if (stmt.amountDue == null) return paid > 0;
  return stmt.amountDue <= 0 || paid >= stmt.amountDue - 0.005;
}

/** 還沒繳清的帳單（舊 → 新）；繳卡費時預設選第一個（2026-11-18 確認：最早沒繳的） */
export function unpaidStatements(snap: Pick<MoneySnapshot, 'statements' | 'txns'>, account: string): Statement[] {
  return snap.statements.filter((s) => s.account === account && !isStatementPaid(s, snap.txns));
}

export type CardStatus = '未出帳' | '已出帳未繳' | '已繳';

/** 用已載入的帳單資料，按交易索引完成對帳的帳戶。 */
export function reconciledAccountsByTxn({ statements, statementItems }: Pick<MoneySnapshot, 'statements' | 'statementItems'>): Map<string, Set<string>> {
  // （2026-12-15 使用者決定：交易須已配對帳單明細，且該期已完成，才算已對帳。）
  const completed = new Set(statements.filter((s) => s.doneAt != null).map((s) => `${s.closeDate}:${s.account}`));
  const byTxn = new Map<string, Set<string>>();
  for (const item of statementItems) {
    if (!completed.has(`${item.closeDate}:${item.account}`) || item.matched.includes(NO_MATCH)) continue;
    for (const txnId of item.matched) {
      let accounts = byTxn.get(txnId);
      if (!accounts) byTxn.set(txnId, accounts = new Set());
      accounts.add(item.account);
    }
  }
  return byTxn;
}

export function txnReconcileStatus(t: Txn, accounts: Account[], reconciled: ReadonlySet<string> | undefined): '已對帳' | '部分已對帳' | null {
  if (!reconciled?.size) return null;
  const involved = accounts.filter((account) => canReconcile(account) && (stmtAmount(t, account) !== 0 || cardOriginal(t, account) != null));
  const done = involved.filter((account) => reconciled.has(account.name)).length;
  // （2026-12-15 使用者決定：只完成部分需對帳帳戶時顯示「部分已對帳」。）
  if (!done) return null;
  return done === involved.length ? '已對帳' : '部分已對帳';
}

/** 信用卡每一筆的狀態：還沒在帳單上 → 未出帳；在帳單上 → 看那期繳了沒 */
export function cardTxnStatus(snap: Pick<MoneySnapshot, 'statements' | 'statementItems' | 'txns'>, t: Txn, account: string): CardStatus {
  const it = snap.statementItems.find((i) => i.account === account && i.matched.includes(t.id));
  const stmt = it && snap.statements.find((s) => s.account === account && s.closeDate === it.closeDate);
  if (!stmt) return '未出帳';
  return isStatementPaid(stmt, snap.txns) ? '已繳' : '已出帳未繳';
}

// ───────────── 補登 ─────────────

const normText = (s: string) => s.replace(/\s+/g, ' ').trim().toUpperCase();

/** 帳單名稱 → 店家（2026-11-18 確認：配對過一次就記住；用最近一筆同樣帳單名稱的交易） */
export function storeForStatementText(txns: Txn[], text: string | null): string | null {
  if (!text) return null;
  const key = normText(text);
  return txns.find((t) => t.store && t.statementText && normText(t.statementText) === key)?.store ?? null;
}

/** 帳單有、記帳沒有 → 補登的表單（日期、金額、帳單名稱帶好；認得的帳單名稱帶入店家和上次的分類） */
export function itemToForm(snap: Pick<MoneySnapshot, 'txns'>, acc: Pick<Account, 'name' | 'type'> & Partial<Pick<Account, 'currency'>>, item: StatementItem): EntryForm {
  const d = itemDate(item);
  // 信用卡：正 = 刷卡（支出）、負 = 退款（負的支出）；其他：負 = 支出、正 = 收入
  const income = acc.type !== '信用卡' && item.amount > 0;
  const amount = acc.type === '信用卡' ? item.amount : Math.abs(item.amount);
  const store = storeForStatementText(snap.txns, item.description);
  const kind = income ? '收入' : '支出';
  const category = store ? lastCategoryOfStore(snap.txns, store, kind) : null;
  const original = acc.type === '信用卡' && acc.currency === 'TWD' && Number.isSafeInteger(item.amount) ? statementOriginal(item) : null;
  return {
    ...emptyForm(kind, d ? startOfDay(d) + 12 * 3600000 : Date.now()),
    account: acc.name,
    store,
    statementText: item.description,
    ...(original != null ? { origCurrency: item.origCurrency, twdAmount: Math.abs(item.amount), twdStatus: 'final' as const } : {}),
    cats: [{ category, amount: original ?? amount }],
  };
}

// ───────────── 貼上帳單明細 ─────────────

export interface ParsedItem {
  date: string | null;
  postedDate: string | null;
  description: string | null;
  amount: number;
  origCurrency: string | null;
  origAmount: number | null;
}

const CURRENCIES = ['USD', 'JPY', 'EUR', 'GBP', 'KRW', 'CNY', 'HKD', 'SGD', 'AUD', 'CAD', 'THB', 'VND', 'MYR', 'NZD', 'CHF', 'PHP', 'IDR', 'TWD', 'NTD'];

/** 「115/11/03」「2026/11/03」「11/03」→ 'YYYY-MM-DD'（沒有年：用結帳日的年，比結帳日晚太多就是去年） */
export function parseStmtDate(s: string, closeDate: string): string | null {
  const t = s.trim();
  let y: number;
  let m: number;
  let d: number;
  let mt = /^(\d{2,4})[/.\-年](\d{1,2})[/.\-月](\d{1,2})日?$/.exec(t);
  if (mt) {
    y = Number(mt[1]);
    if (mt[1].length === 3) y += 1911;
    else if (mt[1].length === 2) y += 2000;
    m = Number(mt[2]);
    d = Number(mt[3]);
  } else if ((mt = /^(\d{1,2})[/.\-月](\d{1,2})日?$/.exec(t))) {
    m = Number(mt[1]);
    d = Number(mt[2]);
    y = Number(closeDate.slice(0, 4));
    const guess = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (guess > addDays(closeDate, 31)) y -= 1;
  } else return null;
  const date = new Date(y, m - 1, d);
  if (date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** 金額文字：「1,280」「-320」「320-」「(320)」「NT$1,280」「−320」 */
export function parseStmtNumber(s: string): number | null {
  let t = s
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[−－﹣‐]/g, '-')
    .replace(/^(NT\$|NTD|TWD|\$|＄)/i, '')
    .replace(/[,，\s]/g, '')
    .trim();
  let neg = false;
  if (/^\(.*\)$/.test(t)) {
    neg = true;
    t = t.slice(1, -1);
  }
  if (/^-?\d+(\.\d+)?-$/.test(t)) {
    neg = !neg;
    t = t.slice(0, -1);
  }
  if (!/^[-+]?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return neg ? -n : n;
}

type Col = 'date' | 'posted' | 'desc' | 'amount' | 'out' | 'in' | 'skip' | 'origCur' | 'origAmt';

/** 從 Excel / 網頁複製的表格：看標題列決定每一欄是什麼 */
function headerColumns(cells: string[]): Col[] | null {
  const cols = cells.map((c): Col | null => {
    const h = c.replace(/\s/g, '');
    if (!h) return null;
    if (/入帳|記帳日/.test(h)) return 'posted';
    if (/餘額|結餘/.test(h)) return 'skip';
    if (/外幣|原幣/.test(h)) return /幣別/.test(h) ? 'origCur' : 'origAmt';
    if (/幣別/.test(h)) return 'origCur';
    if (/支出|提款|提出|扣款|轉出|付款金額/.test(h)) return 'out';
    if (/存入|存款|轉入|收入/.test(h)) return 'in';
    if (/金額|臺幣|台幣|NT/.test(h)) return 'amount';
    if (/日期|交易日|消費日|日$/.test(h)) return 'date';
    if (/摘要|說明|明細|商店|內容|名稱|備註|交易|特店/.test(h)) return 'desc';
    return null;
  });
  const known = cols.filter(Boolean);
  if (!known.includes('date') || !(known.includes('amount') || known.includes('out') || known.includes('in'))) return null;
  return cols.map((c) => c ?? 'skip');
}

/**
 * 解析貼上的帳單明細（2026-11-18 確認：在 APP 直接貼，從 Excel / 網頁 / PDF 複製幾列）。
 * - 有標題列（Excel / 網頁表格）：照標題決定欄位，支出 / 存入分兩欄也可以
 * - 沒有標題（PDF 複製）：前兩個日期 = 消費日、入帳日；說明後面的第一個數字 = 金額；幣別後面的數字 = 外幣金額
 * 沒有日期或金額的列（標題、小計）略過。
 */
export function parseStatementText(text: string, closeDate: string): { rows: ParsedItem[]; skipped: number } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const rows: ParsedItem[] = [];
  let skipped = 0;
  let cols: Col[] | null = null;
  for (const line of lines) {
    const tabbed = line.includes('\t');
    const cells = tabbed ? line.split('\t').map((c) => c.trim()) : line.trim().split(/\s+/);
    if (tabbed) {
      const h = headerColumns(cells);
      if (h) {
        cols = h;
        continue;
      }
    }
    const row = tabbed && cols ? byColumns(cells, cols, closeDate) : byTokens(cells, closeDate);
    if (row) rows.push(row);
    else skipped++;
  }
  return { rows, skipped };
}

function byColumns(cells: string[], cols: Col[], closeDate: string): ParsedItem | null {
  let date: string | null = null;
  let posted: string | null = null;
  const desc: string[] = [];
  let amount: number | null = null;
  let origCur: string | null = null;
  let origAmt: number | null = null;
  cols.forEach((c, i) => {
    const v = (cells[i] ?? '').trim();
    if (!v) return;
    const n = parseStmtNumber(v);
    if (c === 'date') date ??= parseStmtDate(v, closeDate);
    else if (c === 'posted') posted ??= parseStmtDate(v, closeDate);
    else if (c === 'desc') desc.push(v);
    else if (c === 'amount' && n != null) amount = (amount ?? 0) + n;
    else if (c === 'out' && n != null) amount = (amount ?? 0) - Math.abs(n);
    else if (c === 'in' && n != null) amount = (amount ?? 0) + Math.abs(n);
    else if (c === 'origCur') origCur = v.toUpperCase();
    else if (c === 'origAmt' && n != null) origAmt = n;
  });
  if (!(date || posted) || amount == null || amount === 0) return null;
  return { date: date ?? posted, postedDate: posted, description: desc.join(' ') || null, amount, origCurrency: origCur, origAmount: origAmt };
}

function byTokens(tokens: string[], closeDate: string): ParsedItem | null {
  const dates: string[] = [];
  const desc: string[] = [];
  let amount: number | null = null;
  let origCur: string | null = null;
  let origAmt: number | null = null;
  let afterCur = false;
  for (const tok of tokens) {
    const t = tok.trim();
    if (!t) continue;
    const d = parseStmtDate(t, closeDate);
    if (d) {
      // 外幣折算日之類的第三個日期不要
      if (dates.length < 2 && amount == null) dates.push(d);
      continue;
    }
    if (CURRENCIES.includes(t.toUpperCase()) && t.toUpperCase() !== 'TWD' && t.toUpperCase() !== 'NTD') {
      origCur = t.toUpperCase();
      afterCur = true;
      continue;
    }
    const n = parseStmtNumber(t);
    if (n != null) {
      if (afterCur && origAmt == null) {
        origAmt = n;
        afterCur = false;
      } else if (amount == null && (desc.length || dates.length)) amount = n;
      continue;
    }
    // 兩個英文字母的消費地（TW、JP）放在金額後面的不算說明
    if (amount != null && /^[A-Z]{2}$/.test(t)) continue;
    if (amount == null) desc.push(t);
  }
  if (!dates.length || amount == null || amount === 0) return null;
  return { date: dates[0], postedDate: dates[1] ?? null, description: desc.join(' ') || null, amount, origCurrency: origCur, origAmount: origAmt };
}

// ───────────── 月底盤點 ─────────────

/**
 * 盤點提醒的期間（2026-11-18 確認）：每月最後一天開始，到盤點完或下個月 10 號。
 * 回傳那個月、期間（from = 月底，to = 下個月 10 號）；不在期間 → null
 */
export function stocktakeWindow(today: string, settings = moneyReminderSettings()): { month: string; from: string; to: string } | null {
  const window = stocktakePeriods(today, settings).find((period) => today <= period.to);
  return window ?? null;
}

function stocktakePeriods(today: string, settings: MoneyReminderSettings) {
  const period = (date: string) => {
    const [y, m] = date.split('-').map(Number);
    return { month: date.slice(0, 7), from: dayOfMonth(y, m, settings.stocktakeStartDay), to: dayOfMonth(y, m + 1, settings.stocktakeEndDay) };
  };
  const previous = period(addDays(`${today.slice(0, 7)}-01`, -1));
  const current = period(today);
  const active = [previous, current].filter((p) => p.from <= today && today <= p.to);
  return active.length ? active : [today < current.from ? previous : current];
}

/** 每月要盤點的帳戶（沒停用、設定要盤點） */
export const stocktakeAccounts = (accounts: Account[]) => accounts.filter((a) => !a.archived && a.monthlyCheck);

/** 這個月的盤點狀態；不在提醒期間 → null */
export function stocktakeTracking(snap: Pick<MoneySnapshot, 'accounts' | 'balanceChecks'> & Partial<Pick<MoneySnapshot, 'settings'>>, today: string) {
  const settings = moneyReminderSettings(snap.settings);
  const list = stocktakeAccounts(snap.accounts);
  return stocktakePeriods(today, settings).map((w) => {
    const [y, m] = w.month.split('-').map(Number);
    const nextStart = dayOfMonth(y, m + 1, settings.stocktakeStartDay);
    const done = (a: Account) => snap.balanceChecks.some((c) => c.account === a.name && c.date >= w.from && c.date <= w.to && c.date < nextStart);
    return { ...w, active: today <= w.to, pending: list.filter((a) => !done(a)), done: list.filter(done) };
  });
}

export function stocktakeStatus(snap: Pick<MoneySnapshot, 'accounts' | 'balanceChecks'> & Partial<Pick<MoneySnapshot, 'settings'>>, today: string) {
  const item = stocktakeTracking(snap, today).find((period) => period.active);
  if (!item) return null;
  const { active, ...status } = item;
  return status;
}

/** 顯示用的帳上餘額：信用卡是未繳金額（正數 = 欠款） */
export function bookBalance(acc: Account, txns: Txn[], date: string): number | null {
  const bal = accountBalance(acc, txns, date);
  if (bal == null) return null;
  return acc.type === '信用卡' ? roundMoney(-bal, acc.currency) : bal;
}

/** 盤點的差額：原本差多少（盤點當時）、現在差多少（補登之後重算） */
export function checkDiff(acc: Account, c: BalanceCheck, txns: Txn[]): { original: number | null; now: number | null } {
  const book = bookBalance(acc, txns, c.date);
  return {
    original: c.bookSnapshot == null ? null : roundMoney(c.actual - c.bookSnapshot, acc.currency),
    now: book == null ? null : roundMoney(c.actual - book, acc.currency),
  };
}
