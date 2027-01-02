/**
 * 記帳 APP 的資料存取與規則。資料存在「生活APP-記帳」，人物、機構在「生活APP-綜合」。
 * 規則見 規劃.md 記帳段落、docs/資料庫.md（2026-11-18 確認）：
 * - 交易＝一次付款 / 收款 / 轉帳；明細＝支出、收入、他欠我⋯⋯（統計看明細，對帳看交易）
 * - 金額一律正數，出 / 入另一欄；參照其他表存名稱（改名時一起改）
 * - 選項直接存中文（和排便 APP 一樣，試算表上看得懂）
 */
import type { RecurrenceShift } from './calendar';
import { shiftExpenseKey } from './event-expenses';
import { DEFAULT_LOTTERY_SETTINGS, type LotteryDefaults } from './invest-lottery';
import type { Backend, RowUpdate, RowValues, TableRow, TableWrite } from './backend';
import { newId } from './ids';
import { TABLES, type TableName } from './schema';
import { startOfDay, todayKey, toDateKey } from './time';
import { addSharedTag, loadSharedTags, readTagIds, writeTagIds, type SharedTag } from './shared-tags';
import { addSharedPerson } from './shared-people';
import { addSharedOrganization } from './shared-organizations';
import { OrganizationDirectoryStore } from './organization-directory';
import { debtAllocatedAmounts, openRepaymentDebts, parseDebtDetails, repaymentInput,
  type DebtRates, type DebtRepayment, type DebtRepaymentDraft } from './debt-repayment';
import { expiryTrackingFrom, expiryTrackingValues, type ExpiryTracking } from './expiry-link';
import { markExpiryPending, pendingExpiryRows, expiryEligible, planMoneyExpiry, retryMoneyExpiry, syncChangedExpirySources, syncExpiryCategorySettings, type ExpiryMoneyPlan } from './expiry-money';
import { latestRecurringRules, readRecurringPeriod, readRecurringRule, recurringItems, validateRecurring, type RecurringInput, type RecurringItem, type RecurringPeriod, type RecurringRule } from './money-recurring';
import { canRestoreStatementFx, cardOriginal, readStatementFxHistory, readStatementFxKept, statementFxPlan, type StatementFxChoice, type StatementFxHistory } from './statement-fx';
import { MAX_WRITE_ITEMS, MAX_WRITE_BODY_CHARS, WRITE_BATCH_DELAY_MS } from './sheets-backend';
import { statementPaymentRemaining } from './statement';
import { checkVoucherHistory, isVoucherAccount, readVoucherDetails, validateVouchers, voucherGeneratedEntries, vouchersOf, type VoucherDetails } from './money-vouchers';
import { readMoneyReminderSettings, validReminderDays, type MoneyReminderSettings } from './money-reminder-settings';

// ───────────── 選項 ─────────────

export const ACCOUNT_TYPES = ['現金', '銀行', '定存', '信用卡', '電子支付', '儲值卡', '禮券', '回饋點數'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export function isMonthlyReconcileAccount(account: { type: AccountType }): boolean {
  return account.type === '銀行' || account.type === '信用卡';
}
export const DIRECTIONS = ['出', '入', '轉帳'] as const;
export type Direction = (typeof DIRECTIONS)[number];
export const LINE_KINDS = ['支出', '收入', '他欠我', '我欠他', '他還我', '我還他', '調整'] as const;
export type LineKind = (typeof LINE_KINDS)[number];
export const CATEGORY_KINDS = ['支出', '收入'] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];
/** 和人物有關的明細 */
export const PERSON_KINDS: LineKind[] = ['他欠我', '我欠他', '他還我', '我還他'];
/** 機構類別（2026-11-18 確認；2026-12-23 使用者決定：新增交通至美容美髮 9 種，「其他」維持最後） */
export const ORG_KINDS = [
  '商店', '餐飲', '銀行', '證券', '保險', '電子支付', '醫療', '公司', '政府',
  '交通', '藝文場館', '運動場館', '教育機構', '宗教團體', '旅遊服務', '售票平台', '數位服務', '美容美髮',
  // （2026-12-30 使用者決定：公園、老街、公司、朋友家等用「地點」。）
  '地點', '其他',
] as const;

/**
 * 第一次使用時放的預設分類（2026-11-18 使用者決定：支出只放 食、衣、住、行、育、樂、投資；收入保留 4 個）。
 * 只在第一次打開時放；之後可匯入舊試算表的分類、自己改。
 */
export const DEFAULT_CATEGORIES: { path: string; kind: CategoryKind; isInvest?: boolean }[] = [
  { path: '食', kind: '支出' },
  { path: '衣', kind: '支出' },
  { path: '住', kind: '支出' },
  { path: '行', kind: '支出' },
  { path: '育', kind: '支出' },
  { path: '樂', kind: '支出' },
  { path: '投資', kind: '支出', isInvest: true },
  { path: '薪資', kind: '收入' },
  { path: '獎金', kind: '收入' },
  { path: '利息', kind: '收入' },
  { path: '其他收入', kind: '收入' },
];

// ───────────── 型別 ─────────────

interface RowRef {
  rowNumber: number;
  id: string;
}

export interface Account extends RowRef {
  name: string;
  type: AccountType;
  currency: string;
  org: string | null;
  /** 卡號 / 帳號後幾碼（2026-11-18 使用者要求） */
  last4: string | null;
  openingDate: string | null;
  openingBalance: number | null;
  closingDay: number | null;
  dueDay: number | null;
  /** 信用卡國外交易手續費率 %（例 1.5；空白 = 預設 1.5） */
  fxFeeRate: number | null;
  expiryDate: string | null;
  monthlyCheck: boolean;
  monthlyReconcile?: boolean;
  /** 信用卡自動扣款的銀行帳戶名稱；同一帳戶可對應多張卡（2026-12-24 使用者決定） */
  autoPayAccount?: string | null;
  archived: boolean;
  sort: number | null;
  note: string | null;
}

export interface Category extends RowRef {
  path: string;
  kind: CategoryKind;
  isInvest: boolean;
  defaultBudget: string | null;
  systemKey: string | null;
  archived: boolean;
  sort: number | null;
}

export interface Person extends RowRef {
  name: string;
  fullName: string | null;
  isSelf: boolean;
  archived: boolean;
  sort: number | null;
  note: string | null;
}

export interface Org extends RowRef {
  name: string;
  kind: string | null;
  /** 國外的店家 / 機構 */
  foreign: boolean;
  archived: boolean;
  sort: number | null;
  note: string | null;
}

export interface LineInput {
  id?: string;
  kind: LineKind;
  amount: number;
  category?: string | null;
  person?: string | null;
  budget?: string | null;
  note?: string | null;
  expiry?: ExpiryTracking | null;
  /** 使用追蹤的物品編號；分期各期用同一個。undefined = 不更動 */
  usageItemId?: string | null;
}

export interface Line extends RowRef, Required<Omit<LineInput, 'id' | 'expiry' | 'usageItemId'>> {
  usageItemId?: string | null;
  expiry?: ExpiryTracking | null;
  transaction: string;
  sort: number | null;
}

/** 一筆銀行扣款分配到哪張信用卡、哪一期帳單。 */
export interface CardPaymentInput {
  account: string | null;
  statement: string | null;
  amount: number | null;
}

export interface CardPayment extends RowRef {
  transaction: string;
  account: string;
  statement: string;
  amount: number;
  sort: number | null;
}

export type TwdStatus = 'pending' | 'estimated' | 'final';

export interface PaymentInput {
  account: string | null;
  amount: number | null;
}

export interface Payment extends RowRef {
  account: string;
  amount: number;
  sort: number | null;
}

export interface AdvanceSettlement {
  transaction: string;
  rate: number | null;
}

export interface TxnInput {
  /** 2027-01-02 使用者決定：分期各期共用群組，進度依各期記帳日期判定。 */
  installment?: { groupId: string; index: number; count: number; originalAmount?: number; currency?: string };
  time: number;
  /** 只記日期時，time 僅供程式內排序／計算日期，試算表保留空白。 */
  dateOnly?: boolean;
  direction: Direction | null;
  account: string | null;
  amount: number | null;
  paidBy: string | null;
  /** 只有沒帳戶時才用（有帳戶時看帳戶的幣別） */
  currency: string | null;
  toAccount: string | null;
  toAmount: number | null;
  /** 店家 / 對象（機構名稱） */
  store: string | null;
  branch: string | null;
  /** 帳單上印的文字（對帳用） */
  statementText: string | null;
  note: string | null;
  tagIds: string[];
  lines: LineInput[];
  origCurrency?: string | null;
  twdAmount?: number | null;
  twdStatus?: TwdStatus | null;
  manualFxRate?: number | null;
  rewardFor?: string | null;
  feeFor?: string | null;
  investmentId?: string | null;
  investmentGenerated?: boolean;
  investmentDeferred?: boolean;
  /** 固定收支的原訂期別；編輯一般交易時未提供表示保留。 */
  recurringPeriodId?: string | null;
  /** 關聯的行程（重複行程為那一次的編號）；undefined = 不更動。 */
  calendarEventId?: string | null;
  vouchers?: VoucherDetails;
  voucherGenerated?: string | null;
  /** 約定 1 單位原幣值多少台幣，只用於朋友先付。 */
  agreedRate?: number | null;
  settles?: AdvanceSettlement[];
  debtRepayment?: DebtRepayment;
  debtRates?: DebtRates;
  payments?: PaymentInput[];
  /** 同一家發卡機構的多卡／多期繳款分配；有值時不用 toAccount。 */
  cardPayments?: CardPaymentInput[];
  /** 繳卡費的轉帳：繳哪一期帳單（帳單 id）；undefined = 不改 */
  statement?: string | null;
}

export interface Txn extends RowRef, Omit<TxnInput, 'lines' | 'statement' | 'cardPayments' | 'payments'> {
  createdAt?: number;
  date: string;
  /** 還款時確認的匯率，載入時從還款紀錄帶入。 */
  settledRate?: number | null;
  /** 入帳日（對帳時填） */
  postedDate: string | null;
  /** 繳卡費的轉帳：繳哪一期帳單（帳單 id） */
  statement: string | null;
  createdVia: string | null;
  lines: Line[];
  cardPayments: CardPayment[];
  payments?: Payment[];
}

export interface MoneyIssue {
  table: TableName;
  rowNumber: number;
  id: string | null;
  raw: Record<string, unknown>;
  problems: string[];
  /** 交易沒有明細時：「在 APP 裡補完」用的表單（金額、帳戶、店家都帶好） */
  draft?: EntryForm;
  /**
   * 整批補齊（2026-11-19 使用者決定）：沒有交易的明細（金額看得懂才有）。
   * group = 明細上填的交易代號（找不到那筆交易）；null = 沒填
   */
  orphan?: { group: string | null; line: LineInput };
  /** 整批補齊：只缺分類的交易（勾多筆、選同一個分類一次補完） */
  needsCategory?: '支出' | '收入';
}

/** 整批補齊時填的交易資料 */
export interface OrphanHead {
  time: number;
  dateOnly?: boolean;
  /** 帳戶；朋友幫我付時是 null */
  account: string | null;
  paidBy: string | null;
  store: string | null;
  branch?: string | null;
  note: string | null;
}

/**
 * 勾選的明細合成一筆交易（2026-11-19 使用者決定：合成一筆）。
 * 支出或收入、金額都由明細算；朋友幫我付時補一行和他之間的欠款，讓明細平衡。
 */
export function orphanTxn(lines: LineInput[], head: OrphanHead): TxnInput {
  const base = {
    time: head.time,
    dateOnly: head.dateOnly,
    store: head.store?.trim() || null,
    branch: head.store?.trim() ? head.branch?.trim() || null : null,
    statementText: null,
    note: head.note?.trim() || null,
    tagIds: [],
    toAccount: null,
    toAmount: null,
    currency: null,
  };
  const { out, adjust } = lineBalance(lines);
  if (head.paidBy) {
    const extra: LineInput[] = same(out, 0) ? [] : [{ kind: out > 0 ? '我欠他' : '他欠我', amount: Math.abs(out), person: head.paidBy }];
    return { ...base, direction: null, account: null, amount: null, paidBy: head.paidBy, lines: [...lines, ...extra] };
  }
  const dir: Direction = out + adjust >= 0 ? '出' : '入';
  return { ...base, direction: dir, account: head.account, amount: dir === '出' ? out + adjust : -out + adjust, paidBy: null, lines };
}

export interface Budget extends RowRef {
  name: string;
  ideal: number | null;
  basic: number | null;
  /** 每月預算（false = 不是每月都放，例：年度保險費） */
  monthly: boolean;
  goal: number | null;
  archived: boolean;
  sort: number | null;
  note: string | null;
}

/** 預算分配的種類：期初 = 「重新整理預算」那天開始時的金額 */
export const ALLOC_KINDS = ['每月', '追加', '年終', '期初'] as const;
export type AllocKind = (typeof ALLOC_KINDS)[number];

export interface Allocation extends RowRef {
  month: string;
  budget: string;
  kind: AllocKind;
  amount: number;
  /** 期初：從哪一天開始算 */
  date: string | null;
  /** 每月：當時的理想金額 */
  ideal: number | null;
  note: string | null;
}

export interface Deposit extends RowRef {
  account: string;
  principal: number;
  rate: number | null;
  startDate: string;
  maturityDate: string;
  termMonths: number | null;
  fromAccount: string | null;
  endedDate: string | null;
  note: string | null;
}

/** 帳單（2026-11-18 確認：帳戶＋結帳日 = 一期） */
export interface Statement extends RowRef {
  account: string;
  closeDate: string;
  dueDate: string | null;
  amountDue: number | null;
  doneAt: number | null;
  note: string | null;
}

/** 手動取消配對（不讓 APP 自動配對）的記號 */
export const NO_MATCH = '不配對';

/** 帳單明細：帳單上的一行（金額照帳單的正負） */
export interface StatementItem extends RowRef {
  account: string;
  closeDate: string;
  date: string | null;
  postedDate: string | null;
  description: string | null;
  amount: number;
  origCurrency: string | null;
  origAmount: number | null;
  /** 配對到的交易 id；[NO_MATCH] = 使用者取消配對 */
  matched: string[];
  fxHistory?: StatementFxHistory[];
  fxKept?: Record<string, StatementFxChoice>;
}

/** 盤點：某帳戶某一天結束時的實際餘額（信用卡是未繳金額，正數 = 欠款） */
export interface BalanceCheck extends RowRef {
  account: string;
  date: string;
  actual: number;
  bookSnapshot: number | null;
  note: string | null;
}

export interface DividendCategoryDefaults {
  dividendIncomeCategoryId: string;
  dividendFeeCategoryId: string;
}

// （2026-12-18 使用者決定：投資記帳用途各自設定，沿用原系統預設。）
export const INVESTMENT_CATEGORY_FIELDS = [
  { key: 'stockSaleCategoryId', label: '股票賣出', kind: '收入', fallback: '投資收入 / 投資贖回' },
  { key: 'redemptionCategoryId', label: '基金／保單贖回', kind: '收入', fallback: '投資收入 / 投資贖回' },
  { key: 'dividendIncomeCategoryId', label: '現金股利／配息', kind: '收入', fallback: '投資收入 / 投資配息' },
  // （2026-12-29 使用者決定：股票手續費折讓可另設收入分類。）
  { key: 'stockRebateCategoryId', label: '股票手續費折讓', kind: '收入', fallback: '投資收入 / 投資手續費折抵' },
  { key: 'stockBuyCategoryId', label: '股票買進', kind: '支出', fallback: '投資 / 股票' },
  { key: 'fundBuyCategoryId', label: '基金買進', kind: '支出', fallback: '投資 / 基金' },
  { key: 'policyPremiumCategoryId', label: '投資型保單保費（含續期保費）', kind: '支出', fallback: '投資 / 投資型保單' },
  { key: 'tradeFeeCategoryId', label: '交易／贖回手續費', kind: '支出', fallback: '投資 / 投資手續費' },
  // （2026-12-29 使用者決定：抽籤的兩種費用可各自設定，申購價款沿用股票買進。）
  { key: 'lotteryApplyFeeCategoryId', label: '抽籤申購手續費', kind: '支出', fallback: '投資 / 投資手續費' },
  { key: 'lotteryNoticeFeeCategoryId', label: '抽籤中籤通知費', kind: '支出', fallback: '投資 / 投資手續費' },
  { key: 'switchFeeCategoryId', label: '基金換購手續費', kind: '支出', fallback: '投資 / 投資手續費' },
  { key: 'securitiesTaxCategoryId', label: '證券交易稅', kind: '支出', fallback: '投資 / 證券交易稅' },
  { key: 'dividendFeeCategoryId', label: '股利匯費', kind: '支出', fallback: '投資 / 投資手續費' },
] as const;
export type InvestmentCategoryKey = (typeof INVESTMENT_CATEGORY_FIELDS)[number]['key'];
export type InvestmentCategoryDefaults = Record<InvestmentCategoryKey, string>;

export interface MoneySettings extends Partial<InvestmentCategoryDefaults> {
  reminders?: MoneyReminderSettings;
  voucherLossCategoryId?: string;
  giftIncomeCategoryId?: string;
  giftExpenseCategoryId?: string;
  /** 「超過收入」和哪個月的收入比（2026-11-18 確認是設定值） */
  incomeCompare: '上個月' | '本月';
  /** 借出超過幾天沒還，首頁提醒 */
  loanRemindDays: number;
  /** 股票抽籤的預設股數、費用與券商 */
  lottery?: LotteryDefaults;
}
export const DEFAULT_MONEY_SETTINGS: MoneySettings = { incomeCompare: '上個月', loanRemindDays: 30 };

export interface MoneySnapshot {
  loadedAt: number;
  accounts: Account[];
  categories: Category[];
  people: Person[];
  orgs: Org[];
  sharedTags: SharedTag[];
  /** 新 → 舊 */
  txns: Txn[];
  budgets: Budget[];
  /** 定存單（依到期日排，進行中的在前） */
  deposits: Deposit[];
  allocations: Allocation[];
  /** 帳單（依結帳日，舊 → 新） */
  statements: Statement[];
  statementItems: StatementItem[];
  /** 盤點（舊 → 新） */
  balanceChecks: BalanceCheck[];
  settings: MoneySettings;
  issues: MoneyIssue[];
  expirySyncIssues?: string[];
  recurringRules?: RecurringRule[];
  recurringPeriods?: RecurringPeriod[];
}

// ───────────── 金額、幣別 ─────────────

/** 沒有小數的幣別 */
const NO_DECIMAL = ['TWD', 'JPY', 'KRW', 'VND', 'IDR'];
export const currencyDigits = (c: string) => (NO_DECIMAL.includes(c.toUpperCase()) ? 0 : 2);
export const roundMoney = (n: number, currency = 'TWD') => {
  const f = 10 ** currencyDigits(currency);
  return Math.round(n * f) / f;
};
const SYMBOL: Record<string, string> = { TWD: 'NT$', USD: 'US$', JPY: '¥', KRW: '₩', EUR: '€', CNY: 'CN¥', HKD: 'HK$', GBP: '£' };

/** （2026-12-04 使用者決定：台幣總額顯示整元，投資平均單位成本可顯示 5 位小數。） */
export function fmtMoney(n: number | null | undefined, currency = 'TWD', withSymbol = true, digits = currencyDigits(currency)): string {
  if (n == null) return '—';
  const code = currency.toUpperCase();
  const s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const sign = n < 0 ? '−' : '';
  if (!withSymbol) return sign + s;
  return code === 'TWD' ? `${sign}NT$${s}` : `${sign}${SYMBOL[code] ?? code} ${s}`;
}

/** 金額相等（容許小數誤差） */
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;

/**
 * 平分（2026-11-18 確認）：每份取到幣別的最小單位，除不盡的零頭由付錢的人負擔。
 * n：人數（含付錢的人）；payer：付錢的人在第幾個
 */
export function splitEven(total: number, n: number, payer: number, currency = 'TWD'): number[] {
  if (n <= 0) return [];
  const f = 10 ** currencyDigits(currency);
  const units = Math.round(total * f);
  const base = Math.floor(units / n);
  const shares = Array.from({ length: n }, () => base);
  shares[Math.min(Math.max(payer, 0), n - 1)] += units - base * n;
  return shares.map((s) => s / f);
}

// ───────────── 讀取時的整理 ─────────────

const str = (v: unknown) => {
  if (v == null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
};
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const isLive = (r: TableRow) => !r.empty && r.values.deletedAt == null;
const has = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

/** 分類：統一成「a / b / c」 */
export function normPath(s: string): string {
  return s
    .split('/')
    .map((x) => x.trim())
    .filter(Boolean)
    .join(' / ');
}
export const topCategory = (path: string) => path.split(' / ')[0];

/**
 * 分類最多幾層（2026-11-18 確認三層）。程式都照「任意層數」寫，要第四層只要改這個數字。
 */
export const MAX_CATEGORY_DEPTH = 3;
export const pathDepth = (path: string) => path.split(' / ').length;
/** 上一層（主分類 → null） */
export const parentPath = (path: string): string | null => {
  const i = path.lastIndexOf(' / ');
  return i < 0 ? null : path.slice(0, i);
};
export const lastName = (path: string) => path.split(' / ').pop()!;
/** 「食 / 三餐 / 早餐」→ [食, 食 / 三餐] */
export function ancestorPaths(path: string): string[] {
  const parts = path.split(' / ');
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join(' / '));
}

export function checkCategoryName(name: string): string {
  const n = name.trim();
  if (!n) throw new Error('請填分類名稱');
  if (n.includes('/')) throw new Error('分類名稱不能有「/」（要加下一層請用「＋子分類」）');
  return n;
}

export interface CategoryNode {
  cat: Category;
  name: string;
  depth: number;
  children: CategoryNode[];
  /** 自己或上層停用 */
  hidden: boolean;
}

/** 依支出 / 收入排成樹（同一層照排序） */
export function categoryTree(categories: Category[], kind: CategoryKind): CategoryNode[] {
  const list = categories.filter((c) => c.kind === kind).sort(bySort);
  const build = (parent: string | null, parentHidden: boolean): CategoryNode[] =>
    list
      .filter((c) => parentPath(c.path) === parent)
      .map((c) => {
        const hidden = parentHidden || c.archived;
        return { cat: c, name: lastName(c.path), depth: pathDepth(c.path), hidden, children: build(c.path, hidden) };
      });
  return build(null, false);
}

/** 預估定存利息：本金 × 年利率 × 天數 / 365（四捨五入到幣別單位） */
export function estimateInterest(dep: Pick<Deposit, 'principal' | 'rate' | 'startDate' | 'maturityDate'>, currency = 'TWD'): number {
  if (!dep.rate) return 0;
  const days = Math.round((startOfDay(dep.maturityDate) - startOfDay(dep.startDate)) / 86400000);
  return roundMoney((dep.principal * dep.rate * days) / 36500, currency);
}

/** 'YYYY-MM-DD' 加幾個月（月底對不到時用那個月最後一天） */
export function addMonthsToDate(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(y, m - 1 + months + 1, 0).getDate();
  return toDateKey(new Date(y, m - 1 + months, Math.min(d, last)).getTime());
}

/** 某年某月的第幾天（月底對不到時用那個月最後一天）→ 'YYYY-MM-DD'；month 是 1–12，可超出（自動跨年） */
export function dayOfMonth(year: number, month: number, day: number): string {
  const last = new Date(year, month, 0).getDate();
  return toDateKey(new Date(year, month - 1, Math.min(day, last)).getTime());
}

/** 那個月的最後一天 */
export const monthEnd = (date: string) => {
  const [y, m] = date.split('-').map(Number);
  return dayOfMonth(y, m, 31);
};

/**
 * 預設對帳哪一期（2026-11-18 確認）：信用卡 = 最近一次已經過的結帳日；其他帳戶 = 上個月最後一天
 */
export function defaultCloseDate(acc: Pick<Account, 'type' | 'closingDay'>, today: string): string {
  const [y, m] = today.split('-').map(Number);
  if (acc.type === '信用卡' && acc.closingDay) {
    const thisMonth = dayOfMonth(y, m, acc.closingDay);
    return thisMonth <= today ? thisMonth : dayOfMonth(y, m - 1, acc.closingDay);
  }
  return dayOfMonth(y, m - 1, 31);
}

/** 繳款期限（2026-11-18 確認：依繳款日算）：結帳日之後第一個繳款日；沒設繳款日 → null */
export function dueDateFor(acc: Pick<Account, 'type' | 'dueDay'>, closeDate: string): string | null {
  if (acc.type !== '信用卡' || !acc.dueDay) return null;
  const [y, m] = closeDate.split('-').map(Number);
  const same = dayOfMonth(y, m, acc.dueDay);
  return same > closeDate ? same : dayOfMonth(y, m + 1, acc.dueDay);
}

/** 快到期（N 天內）或已到期還沒處理的定存單 */
export function depositsDue(deposits: Deposit[], today: string, days = 7): Deposit[] {
  const limit = toDateKey(startOfDay(today) + days * 86400000);
  return deposits.filter((d) => !d.endedDate && d.maturityDate <= limit);
}

/** 最近用過的店家（新 → 舊，不重複） */
export function recentStores(txns: Txn[], n = 8): string[] {
  const out: string[] = [];
  for (const t of txns) {
    if (t.store && !out.includes(t.store)) out.push(t.store);
    if (out.length >= n) break;
  }
  return out;
}

/** 這家店上次用的分類（2026-11-18 確認：選店家後自動帶入，可改） */
export function lastCategoryOfStore(txns: Txn[], store: string, kind: CategoryKind): string | null {
  for (const t of txns) {
    if (t.store !== store) continue;
    const l = t.lines.find((x) => x.kind === kind && x.category);
    if (l) return l.category;
  }
  return null;
}

/**
 * 常用分類：最近 90 天使用次數最多的完整分類路徑；支出、收入分開。
 * 次數相同時最近使用的排前面，只計次數、不看金額。（2026-11-21 使用者決定）
 */
export function frequentCategories(txns: Txn[], kind: CategoryKind, n = 5, now = Date.now(), days = 90): string[] {
  const since = now - days * 86400000;
  const stats = new Map<string, { count: number; last: number }>();
  for (const txn of txns) {
    if (txn.time < since || txn.time > now) continue;
    for (const line of txn.lines) {
      if (line.kind !== kind || !line.category) continue;
      const current = stats.get(line.category) ?? { count: 0, last: -Infinity };
      current.count += 1;
      current.last = Math.max(current.last, txn.time);
      stats.set(line.category, current);
    }
  }
  return [...stats]
    .sort(([pathA, a], [pathB, b]) => b.count - a.count || b.last - a.last || pathA.localeCompare(pathB, 'zh-Hant'))
    .slice(0, n)
    .map(([path]) => path);
}

/** APP 自動產生的備註（分期、手續費、定存、盤點）不算常用文字 */
const AUTO_NOTE = /國外交易服務費|^開定存|^定存|^盤點調整/;

/**
 * 分類的常用備註（2026-11-18 使用者要求，自動學）：以前在這個分類寫過的備註（整筆的備註＋這個分類那一行明細的備註），用最多次的在前面（一樣多次的，最近用的在前）。
 * 備註用「、」分開的各算一個（點常用文字時是用「、」接在後面）；分期的「1/6 期：」去掉。
 * 這個分類不到 min 個時，補上一層分類（含底下其他子分類）的。
 */
export function noteSuggestions(txns: Txn[], categories: string[], n = 8, min = 5): string[] {
  const collect = (match: (path: string) => boolean) => {
    const m = new Map<string, { count: number; last: number }>();
    for (const t of txns) {
      const hit = t.lines.filter((l) => l.category && match(l.category));
      if (!hit.length) continue;
      // 這一行明細自己的備註排在整筆備註前面（次數一樣時比較相關）
      const notes = [...hit.map((l) => l.note), t.note].filter((x): x is string => !!x);
      const parts = new Set(notes.flatMap((n) => n.replace(/^\d+\/\d+ 期：?/, '').split('、').map((x) => x.trim())));
      for (const part of parts) {
        if (!part || AUTO_NOTE.test(part)) continue;
        const x = m.get(part) ?? { count: 0, last: 0 };
        x.count++;
        x.last = Math.max(x.last, t.time);
        m.set(part, x);
      }
    }
    return [...m].sort((a, b) => b[1].count - a[1].count || b[1].last - a[1].last).map(([k]) => k);
  };
  const cats = [...new Set(categories.filter(Boolean).map(normPath))];
  if (!cats.length) return [];
  const out = collect((p) => cats.includes(p));
  if (out.length < min) {
    const ups = cats.map(parentPath).filter((p): p is string => !!p);
    if (ups.length) for (const x of collect((p) => ups.some((u) => p === u || p.startsWith(`${u} / `)))) if (!out.includes(x)) out.push(x);
  }
  return out.slice(0, n);
}

const bySort = <T extends { sort: number | null; rowNumber: number }>(a: T, b: T) =>
  (a.sort ?? 1e9) - (b.sort ?? 1e9) || a.rowNumber - b.rowNumber;

function toAccount(r: TableRow): Account {
  const v = r.values;
  return {
    rowNumber: r.rowNumber,
    id: String(v.id ?? ''),
    name: str(v.name)!,
    type: str(v.type) as AccountType,
    currency: (str(v.currency) ?? 'TWD').toUpperCase(),
    org: str(v.org),
    last4: str(v.last4),
    openingDate: str(v.openingDate),
    openingBalance: num(v.openingBalance),
    closingDay: num(v.closingDay),
    dueDay: num(v.dueDay),
    fxFeeRate: num(v.fxFeeRate),
    expiryDate: str(v.expiryDate),
    monthlyCheck: v.monthlyCheck !== false,
    monthlyReconcile: v.monthlyReconcile === true,
    autoPayAccount: str(v.autoPayAccount),
    archived: v.archived === true,
    sort: num(v.sort),
    note: str(v.note),
  };
}

function toCategory(r: TableRow): Category {
  const v = r.values;
  return {
    rowNumber: r.rowNumber,
    id: String(v.id ?? ''),
    path: normPath(String(v.path)),
    kind: str(v.kind) as CategoryKind,
    isInvest: v.isInvest === true,
    defaultBudget: str(v.defaultBudget),
    systemKey: str(v.systemKey),
    archived: v.archived === true,
    sort: num(v.sort),
  };
}

function toPerson(r: TableRow): Person {
  const v = r.values;
  return {
    rowNumber: r.rowNumber,
    id: String(v.id ?? ''),
    name: str(v.name)!,
    fullName: str(v.fullName),
    isSelf: v.isSelf === true,
    archived: v.archived === true,
    sort: num(v.sort),
    note: str(v.note),
  };
}

function toOrg(r: TableRow): Org {
  const v = r.values;
  return {
    rowNumber: r.rowNumber,
    id: String(v.id ?? ''),
    name: str(v.name)!,
    kind: str(v.kind),
    foreign: v.foreign === true,
    archived: v.archived === true,
    sort: num(v.sort),
    note: str(v.note),
  };
}

function toBudget(r: TableRow): Budget {
  const v = r.values;
  return {
    rowNumber: r.rowNumber,
    id: String(v.id ?? ''),
    name: str(v.name)!,
    ideal: num(v.ideal),
    basic: num(v.basic),
    monthly: v.monthly !== false,
    goal: num(v.goal),
    archived: v.archived === true,
    sort: num(v.sort),
    note: str(v.note),
  };
}

function toAllocation(r: TableRow): Allocation {
  const v = r.values;
  return {
    rowNumber: r.rowNumber,
    id: String(v.id ?? ''),
    month: str(v.month)!,
    budget: str(v.budget)!,
    kind: str(v.kind) as AllocKind,
    amount: num(v.amount)!,
    date: str(v.date),
    ideal: num(v.ideal),
    note: str(v.note),
  };
}

function parseMoneySettings(rows: TableRow[]): MoneySettings {
  const kv = new Map<string, unknown>();
  for (const r of rows) {
    const k = str(r.values.key);
    if (k && !kv.has(k)) kv.set(k, r.values.value);
  }
  const cmp = str(kv.get('money.incomeCompare'));
  const days = Number(kv.get('money.loanRemindDays'));
  const setting = (key: string, fallback: number) => {
    const value = kv.get(key);
    return value == null || value === '' || !Number.isFinite(Number(value)) || Number(value) < 0 ? fallback : Number(value);
  };
  return {
    incomeCompare: cmp === '本月' ? '本月' : DEFAULT_MONEY_SETTINGS.incomeCompare,
    loanRemindDays: Number.isInteger(days) && days >= 1 && days <= 365 ? days : DEFAULT_MONEY_SETTINGS.loanRemindDays,
    reminders: readMoneyReminderSettings(kv.get('money.reminders')),
    ...Object.fromEntries(INVESTMENT_CATEGORY_FIELDS.map(({ key }) => [key, str(kv.get(`invest.${key}`)) ?? ''])),
    giftIncomeCategoryId: str(kv.get('money.giftIncomeCategoryId')) ?? '',
    giftExpenseCategoryId: str(kv.get('money.giftExpenseCategoryId')) ?? '',
    voucherLossCategoryId: str(kv.get('money.voucherLossCategoryId')) ?? '',
    lottery: {
      shares: setting('invest.lotteryShares', DEFAULT_LOTTERY_SETTINGS.shares), applyFee: setting('invest.lotteryApplyFee', DEFAULT_LOTTERY_SETTINGS.applyFee),
      noticeFee: setting('invest.lotteryNoticeFee', DEFAULT_LOTTERY_SETTINGS.noticeFee), broker: str(kv.get('invest.lotteryBroker')) ?? '',
    },
  };
}

function toLine(r: TableRow): Line {
  const v = r.values;
  const cat = str(v.category);
  return {
    rowNumber: r.rowNumber,
    id: String(v.id ?? ''),
    transaction: str(v.transaction)!,
    kind: str(v.kind) as LineKind,
    amount: num(v.amount)!,
    category: cat ? normPath(cat) : null,
    person: str(v.person),
    budget: str(v.budget),
    note: str(v.note),
    sort: num(v.sort),
    ...(expiryTrackingFrom(v) ? { expiry: expiryTrackingFrom(v) } : {}),
    ...(str(v.usageItemId) ? { usageItemId: str(v.usageItemId) } : {}),
  };
}

function toCardPayment(r: TableRow): CardPayment {
  const v = r.values;
  return {
    rowNumber: r.rowNumber,
    id: String(v.id ?? ''),
    transaction: str(v.transaction)!,
    account: str(v.account)!,
    statement: str(v.statement)!,
    amount: num(v.amount)!,
    sort: num(v.sort),
  };
}

function parseAdvanceSettlements(raw: unknown): AdvanceSettlement[] | null {
  if (raw == null || raw === '') return [];
  if (typeof raw !== 'string') return null;
  try {
    const rows: unknown = JSON.parse(raw);
    if (!Array.isArray(rows) || !rows.every((x) => x && typeof x.transaction === 'string' && x.transaction && (x.rate === null || validAgreedRate(x.rate)))) return null;
    return rows.map((x) => ({ transaction: x.transaction, rate: x.rate }));
  } catch {
    return null;
  }
}

function toTxn(r: TableRow, date: string, lines: Line[], cardPayments: CardPayment[], payments: Payment[]): Txn {
  const v = r.values;
  const time = num(v.time);
  return {
    rowNumber: r.rowNumber,
    id: String(v.id),
    createdAt: num(v.createdAt) ?? undefined,
    time: time ?? startOfDay(date),
    date,
    dateOnly: time == null,
    direction: (str(v.direction) as Direction | null) ?? null,
    account: str(v.account),
    amount: num(v.amount),
    paidBy: str(v.paidBy),
    currency: str(v.currency)?.toUpperCase() ?? null,
    toAccount: str(v.toAccount),
    toAmount: num(v.toAmount),
    store: str(v.store),
    branch: str(v.branch),
    statementText: str(v.statementText),
    note: str(v.note),
    tagIds: readTagIds(v.tagIds),
    createdVia: str(v.createdVia),
    postedDate: str(v.postedDate),
    statement: str(v.statement),
    origCurrency: str(v.origCurrency)?.toUpperCase() ?? null,
    twdAmount: num(v.twdAmount),
    twdStatus: str(v.twdStatus) as TwdStatus | null,
    manualFxRate: num(v.manualFxRate),
    rewardFor: str(v.rewardFor),
    feeFor: str(v.feeFor),
    investmentId: str(v.investmentId),
    investmentGenerated: v.investmentGenerated === true,
    investmentDeferred: v.investmentDeferred === true,
    recurringPeriodId: str(v.recurringPeriodId),
    calendarEventId: str(v.calendarEventId),
    ...(v.vouchers ? { vouchers: readVoucherDetails(v.vouchers) } : {}),
    ...(v.voucherGenerated ? { voucherGenerated: str(v.voucherGenerated) } : {}),
    ...(str(v.installmentGroupId) && Number.isInteger(num(v.installmentIndex)) && Number.isInteger(num(v.installmentCount)) &&
      num(v.installmentIndex)! >= 1 && num(v.installmentCount)! >= 2 && num(v.installmentCount)! <= 60 && num(v.installmentIndex)! <= num(v.installmentCount)!
      ? { installment: { groupId: str(v.installmentGroupId)!, index: num(v.installmentIndex)!, count: num(v.installmentCount)!, originalAmount: num(v.installmentOriginalAmount) ?? undefined, currency: str(v.installmentCurrency) ?? undefined } } : {}),
    agreedRate: num(v.agreedRate),
    settles: parseAdvanceSettlements(v.settles) ?? [],
    debtRepayment: parseDebtDetails(v.settles)?.repayment,
    debtRates: parseDebtDetails(v.settles)?.rates,
    lines,
    cardPayments,
    payments,
  };
}

/** 檢查用的參照資料 */
export interface MoneyRefs {
  accounts: (Pick<Account, 'name' | 'currency'> & Partial<Pick<Account, 'type' | 'org'>>)[];
  categories: Pick<Category, 'path' | 'kind'>[];
  people: Pick<Person, 'name'>[];
  statements?: (Pick<Statement, 'id' | 'account'> & Partial<Pick<Statement, 'amountDue'>>)[];
}

/** 帳戶顯示名稱：有後幾碼就加在後面（例：大戶卡（5009）） */
export const accountLabel = (a: Pick<Account, 'name' | 'last4'>) => (a.last4 ? `${a.name}（${a.last4}）` : a.name);
/**
 * 依關鍵字找帳戶：空白分開的每個字都要對到名稱、機構、卡號後幾碼或幣別其中之一，不分大小寫。
 * （2026-12-19 使用者決定：選帳戶時比對名稱、機構、後四碼、幣別，打部分文字即可。）
 */
export function accountMatches(a: Pick<Account, 'name' | 'org' | 'last4' | 'currency'>, query: string) {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const fields = [a.name, a.org, a.last4, a.currency].filter(Boolean).map((x) => String(x).toLocaleLowerCase());
  return words.every((word) => fields.some((field) => field.includes(word)));
}

/** 這筆交易的幣別：有帳戶看帳戶，沒帳戶看交易自己填的（空白 = TWD） */
export function txnCurrency(t: Pick<TxnInput, 'account' | 'currency' | 'origCurrency'>, accounts: Pick<Account, 'name' | 'currency'>[]): string {
  const a = t.account ? accounts.find((x) => x.name === t.account) : null;
  return t.origCurrency ?? a?.currency ?? t.currency ?? 'TWD';
}

/** 由實際或預估台幣金額反算，供帳務統計使用；手動匯率另存。 */
export function twdRate(t: Pick<TxnInput, 'origCurrency' | 'amount' | 'twdAmount'>): number | null {
  return t.origCurrency && t.amount && t.twdAmount != null && Number.isFinite(t.twdAmount) ? t.twdAmount / t.amount : null;
}

export function txnReportCurrency(t: Txn, accounts: Pick<Account, 'name' | 'currency'>[]): string {
  return reportRate(t) != null ? 'TWD' : txnCurrency(t, accounts);
}

const reportRate = (t: Txn) => t.paidBy ? t.settledRate ?? t.agreedRate ?? null : twdRate(t);

/** 換算後的明細以交易順序分配四捨五入差額，保留原幣明細。 */
export function txnReportLines(t: Txn): Line[] {
  const rate = reportRate(t);
  if (rate == null) return t.lines;
  const round = t.paidBy ? roundAdvanceTwd : roundMoney;
  let total = 0;
  return t.lines.map((line) => {
    const sign = ['收入', '我欠他', '他還我'].includes(line.kind) ? -1 : 1;
    const before = round(total * rate);
    total += line.amount * sign;
    return { ...line, amount: sign * (round(total * rate) - before) };
  });
}

/**
 * 明細加總要對得上交易金額（金額都是正數）：
 * 淨出＝支出＋他欠我＋我還他 −（收入＋我欠他＋他還我）
 * 出：淨出＋調整＝金額；入：−淨出＋調整＝金額；沒帳戶：淨出＝0
 */
export function lineBalance(lines: Pick<LineInput, 'kind' | 'amount'>[]) {
  let out = 0;
  let adjust = 0;
  for (const l of lines) {
    if (l.kind === '支出' || l.kind === '他欠我' || l.kind === '我還他') out += l.amount;
    else if (l.kind === '收入' || l.kind === '我欠他' || l.kind === '他還我') out -= l.amount;
    else adjust += l.amount;
  }
  return { out, adjust };
}

/**
 * 檢查一筆交易（含明細）；回傳問題（中文），空陣列 = 沒問題。
 * allowNoCategory：2026-12-17 使用者決定，新增、修改記帳與整批補齊都可先不選分類，之後再補。
 * 專門補分類或建立有指定分類的明細時仍可使用嚴格檢查。
 */
export function checkTxn(t: Omit<TxnInput, 'tagIds'> & { tagIds?: string[] }, refs: MoneyRefs, opts: { allowNoCategory?: boolean } = {}): string[] {
  const p: string[] = [];
  if (!Number.isFinite(t.time)) p.push('沒有填有效的記帳日期');
  if (t.agreedRate != null && (!t.paidBy || !t.currency || t.currency === 'TWD' || !validAgreedRate(t.agreedRate))) p.push('約定匯率只用於朋友先付的外幣支出，請填大於 0 的數字');
  if (t.settles?.length && (t.direction !== '出' || !t.account || t.lines.length !== 1 || t.lines[0].kind !== '我還他' || new Set(t.settles.map((x) => x.transaction)).size !== t.settles.length)) p.push('結清明細只能用於「我還他」，同一筆代付只能勾選一次');
  const accName = (n: string | null) => n != null && refs.accounts.some((a) => a.name === n);
  const cur = txnCurrency(t, refs.accounts);
  const intOk = (n: number) => currencyDigits(cur) > 0 || Number.isInteger(n);
  const accCur = refs.accounts.find((a) => a.name === t.account)?.currency ?? cur;
  const payments = t.payments ?? [];

  if (t.origCurrency) {
    if (!/^[A-Z]{3}$/.test(t.origCurrency) || t.origCurrency === 'TWD') p.push('原始幣別請填三個英文字母（例：JPY、USD）');
    if (t.direction !== '出' && t.direction !== '入') p.push('原幣金額適用於支出與收入');
    if (accCur !== 'TWD' && accCur !== cur) p.push('請選新台幣或與原始幣別相同的帳戶');
    if (t.twdAmount != null && (!Number.isInteger(t.twdAmount) || t.twdAmount <= 0 || !t.amount)) p.push('換算台幣金額請填正整數，原幣淨額須大於 0');
    if (t.twdAmount == null ? t.twdStatus != null && t.twdStatus !== 'pending' : t.twdStatus !== 'estimated' && t.twdStatus !== 'final') {
      p.push('請確認台幣金額是尚未換算、預估或實際金額');
    }
  } else if (t.twdAmount != null || t.twdStatus || t.manualFxRate != null) p.push('請先填原始幣別');
  if (t.manualFxRate != null && (!Number.isFinite(t.manualFxRate) || t.manualFxRate <= 0)) p.push('手動匯率請填大於 0 的數字');

  if (t.rewardFor && (t.direction !== '入' || !t.lines.length || t.lines.some((l) => l.kind !== '收入' || l.amount <= 0))) p.push('回饋請記為一筆正金額的收入');

  // （2026-11-25 使用者決定：付款與消費明細平行，付款加總需等於帳戶實際增減。）
  if (payments.length) {
    if (t.direction !== '出' && t.direction !== '入') p.push('付款明細適用於支出與收入');
    if (payments[0].account !== t.account) p.push('第一筆付款明細須與交易帳戶相同');
    const seen = new Set<string>();
    let total = 0;
    for (const x of payments) {
      const account = refs.accounts.find((a) => a.name === x.account);
      if (!account) p.push('每筆付款明細都要選帳戶');
      else if (account.currency !== accCur) p.push(`付款明細的帳戶幣別應為 ${accCur}`);
      if (x.account && seen.has(x.account)) p.push('相同帳戶的付款金額請合併');
      if (x.account) seen.add(x.account);
      if (x.amount == null || !Number.isFinite(x.amount) || x.amount <= 0 || roundMoney(x.amount, accCur) !== x.amount) p.push(`付款明細請填有效的 ${accCur} 正數金額`);
      else total += x.amount;
    }
    const expected = t.origCurrency && accCur === 'TWD' ? t.twdAmount : t.amount;
    if (expected == null || !same(total, expected)) p.push('付款明細加總須等於實際付款或收款金額');
  }

  // 2026-11-21 使用者決定：一般支出／收入可以明確記 0；淨額為 0 時帳戶可留空。
  // 空白金額會在 formToTxn 轉成 NaN，因此仍和「輸入 0」分得出來。
  const zeroRecord =
    t.amount === 0 &&
    (t.direction === '出' || t.direction === '入') &&
    t.lines.length > 0 &&
    t.lines.every((l) => l.kind === '支出' || l.kind === '收入');

  if (t.direction) {
    if (!t.account) {
      if (!zeroRecord) p.push('沒有填帳戶');
    } else if (!accName(t.account)) p.push(`帳戶「${t.account}」不在帳戶清單裡`);
    // 退款用負數記（2026-11-18）：支出 / 收入的交易金額已經轉成正數，這裡只會是沒填、0、或借還款轉帳填了負數
    const zeroCardPayment = t.direction === '轉帳' && (t.cardPayments ?? []).some((x) => (x.amount ?? 0) < 0) && (t.cardPayments ?? []).some((x) => (x.amount ?? 0) > 0);
    if (t.amount == null || Number.isNaN(t.amount) || (t.amount === 0 && !zeroRecord && !zeroCardPayment)) p.push('請填金額');
    else if (t.amount < 0) p.push('轉帳、借款、還款的金額請填正數');
    else if (!intOk(t.amount)) p.push(`${cur} 金額請填整數`);
    if (t.paidBy) p.push('朋友先幫我付（paidBy）時不能有帳戶和出 / 入');
  } else {
    if (t.account) p.push('有帳戶時請填 direction（出、入、轉帳）');
    if (t.amount != null) p.push('沒帳戶時金額請空白（金額看明細）');
  }
  if (t.paidBy && !refs.people.some((x) => x.name === t.paidBy)) p.push(`人物「${t.paidBy}」不在人物清單裡`);

  if (t.direction === '轉帳') {
    const from = refs.accounts.find((a) => a.name === t.account);
    const payments = t.cardPayments ?? [];
    if (payments.length) {
      // 2026-11-21 使用者決定：同一筆銀行扣款可分到同一機構的多張卡／多期帳單，也可分次繳。
      if (t.toAccount || t.toAmount != null || t.statement) p.push('多卡繳費不能再填單一轉入帳戶或單一期別');
      const seen = new Set<string>();
      const orgs = new Set<string>();
      let total = 0;
      payments.forEach((x, i) => {
        const at = payments.length > 1 ? `第 ${i + 1} 筆分配：` : '繳款分配：';
        const card = refs.accounts.find((a) => a.name === x.account);
        if (!x.account) p.push(`${at}請選信用卡`);
        else if (!card) p.push(`${at}帳戶「${x.account}」不在帳戶清單裡`);
        else {
          if (card.type && card.type !== '信用卡') p.push(`${at}「${x.account}」不是信用卡帳戶`);
          if (!card.org) p.push(`${at}信用卡「${x.account}」尚未設定發卡機構`);
          else orgs.add(card.org);
          if (from && from.currency !== card.currency) p.push(`${at}多卡繳費目前只支援相同幣別（${from.currency} → ${card.currency}）`);
        }
        if (!x.statement) p.push(`${at}請選帳單期別`);
        else {
          if (seen.has(x.statement)) p.push(`${at}同一期帳單重複選了`);
          seen.add(x.statement);
          const stmt = refs.statements?.find((s) => s.id === x.statement);
          if (stmt && stmt.account !== x.account) p.push(`${at}帳單期別不屬於「${x.account}」`);
          else if (refs.statements && !stmt) p.push(`${at}找不到這一期帳單`);
        }
        // 2026-12-29 使用者決定：負數帳單分配可抵扣其他卡費，既有試算表負數資料也要能載入。
        const stmt = refs.statements?.find((s) => s.id === x.statement);
        if (x.amount == null || !Number.isFinite(x.amount) || x.amount === 0) p.push(`${at}金額請填非零數字`);
        else if (stmt?.amountDue !== undefined && ((stmt.amountDue ?? 0) < 0) !== (x.amount < 0)) p.push(`${at}負數帳單請填負數抵扣金額，一般帳單請填正數`);
        else if (card && (currencyDigits(card.currency) > 0 || Number.isInteger(x.amount))) total += x.amount;
        else p.push(`${at}${card?.currency ?? cur} 金額請填整數`);
      });
      if (orgs.size > 1) p.push('一筆扣款只能繳同一家發卡機構的信用卡');
      if (t.amount != null && !same(total, t.amount)) p.push(`分配加總 ${fmtMoney(total, cur, false)} 和銀行扣款 ${fmtMoney(t.amount, cur, false)} 對不上`);
    } else {
      if (!t.toAccount) p.push('轉帳請填轉入的帳戶（toAccount）');
      else if (!accName(t.toAccount)) p.push(`帳戶「${t.toAccount}」不在帳戶清單裡`);
      else if (t.toAccount === t.account) p.push('轉出和轉入不能是同一個帳戶');
      if (t.toAmount != null && !(t.toAmount > 0)) p.push('轉入金額請填大於 0 的數字');
      const to = refs.accounts.find((a) => a.name === t.toAccount);
      if (from && to && from.currency !== to.currency && t.toAmount == null) p.push(`不同幣別（${from.currency} → ${to.currency}）請填轉入金額`);
    }
    if (t.lines.length) p.push('轉帳不能有明細');
    return p;
  }
  if (t.toAccount || t.toAmount != null) p.push('只有轉帳才填轉入帳戶 / 轉入金額');

  if (!t.lines.length) {
    p.push('沒有分類：請在這一列的 category 欄填分類（例：樂 / 數位內容），或按「在 APP 裡補完」');
    return p;
  }
  t.lines.forEach((l, i) => {
    const at = t.lines.length > 1 ? `第 ${i + 1} 筆明細：` : '明細：';
    if (!has(LINE_KINDS, l.kind)) {
      p.push(`${at}種類「${l.kind ?? ''}」看不懂（請填：${LINE_KINDS.join('、')}）`);
      return;
    }
    // 支出、收入可以是負數（退款、折扣，2026-11-18 使用者決定）；其他明細一律正數
    const signed = l.kind === '支出' || l.kind === '收入';
    if (!Number.isFinite(l.amount) || (!signed && !(l.amount > 0))) p.push(`${at}${signed ? '請填金額（負數 = 退款、折扣）' : '分帳、借款、還款的金額請填正數'}`);
    else if (!intOk(l.amount)) p.push(`${at}${cur} 金額請填整數`);
    if (l.kind === '支出' || l.kind === '收入') {
      const c = l.category ? refs.categories.find((x) => x.path === normPath(l.category!)) : null;
      if (!l.category) {
        if (!opts.allowNoCategory) p.push(`${at}請選分類`);
      }
      else if (!c) p.push(`${at}分類「${l.category}」不在分類清單裡`);
      else if (c.kind !== l.kind) p.push(`${at}分類「${l.category}」是${c.kind}分類`);
    }
    if (PERSON_KINDS.includes(l.kind)) {
      if (!l.person) p.push(`${at}請選人物`);
      else if (!refs.people.some((x) => x.name === l.person)) p.push(`${at}人物「${l.person}」不在人物清單裡`);
    }
    if (l.kind === '調整' && !t.direction) p.push(`${at}調整一定要有帳戶`);
  });
  if (p.length) return p;

  const { out, adjust } = lineBalance(t.lines);
  const amt = t.amount ?? 0;
  if (t.direction === '出' && !same(out + adjust, amt)) p.push(`明細加總 ${fmtMoney(out + adjust, cur, false)} 和交易金額 ${fmtMoney(amt, cur, false)} 對不上`);
  if (t.direction === '入' && !same(-out + adjust, amt)) p.push(`明細加總 ${fmtMoney(-out + adjust, cur, false)} 和交易金額 ${fmtMoney(amt, cur, false)} 對不上`);
  if (!t.direction && !same(out, 0)) p.push('沒帳戶的交易：支出＋他欠我＋我還他 要等於 收入＋我欠他＋他還我');
  return p;
}

function checkSimple(r: TableRow, need: string, label: string, names: Set<string>, extra?: (r: TableRow) => string[]): string[] {
  const p: string[] = [];
  const name = str(r.values[need]);
  if (!name) p.push(`沒有填${label}`);
  else if (names.has(need === 'path' ? normPath(name) : name)) p.push(`${label}「${name}」重複了`);
  if (extra) p.push(...extra(r));
  return p;
}

// ───────────── 計算 ─────────────

/** 錢的方向：帳戶的錢 +多 / −少 */
export function accountDelta(t: Pick<Txn, 'account' | 'amount' | 'direction' | 'toAccount' | 'toAmount' | 'cardPayments' | 'payments' | 'origCurrency' | 'twdAmount'>, name: string, currency = 'TWD'): number {
  const sign = t.direction === '入' ? 1 : -1;
  if (t.payments?.length) return sign * t.payments.filter((x) => x.account === name).reduce((n, x) => n + x.amount, 0);
  let d = 0;
  if (t.account === name) d += sign * ((t.origCurrency && currency === 'TWD' ? t.twdAmount : t.amount) ?? 0);
  if (t.direction === '轉帳') {
    if (t.cardPayments.length) d += t.cardPayments.filter((x) => x.account === name).reduce((n, x) => n + x.amount, 0);
    else if (t.toAccount === name) d += t.toAmount ?? t.amount ?? 0;
  }
  return d;
}

/**
 * 帳戶餘額（2026-11-18 確認：沒填期初餘額就不顯示）。
 * 回傳帳戶的錢（信用卡是負數 = 欠款）；期初餘額是那天結束時的餘額，之後的交易才算進去。
 */
export function accountBalance(acc: Account, txns: Txn[], upTo?: string): number | null {
  if (isVoucherAccount(acc)) {
    const vouchers = vouchersOf(txns, [acc], upTo ?? todayKey()).filter((v) => v.accountId === acc.id);
    if (vouchers.length) {
      const legacy = acc.openingDate && acc.openingBalance != null ? acc.openingBalance + txns.filter((t) => !t.vouchers && !t.voucherGenerated && t.date > acc.openingDate! && (!upTo || t.date <= upTo)).reduce((n, t) => n + accountDelta(t, acc.name, acc.currency), 0) : 0;
      return roundMoney(legacy + vouchers.reduce((n, v) => n + (v.expiryDate && v.expiryDate < (upTo ?? todayKey()) ? 0 : v.balance), 0), acc.currency);
    }
    if (!acc.openingDate && !acc.expiryDate && !txns.some((t) => !t.voucherGenerated && accountDelta(t, acc.name, acc.currency) !== 0)) return 0;
  }
  if (!acc.openingDate || acc.openingBalance == null) return null;
  let bal = acc.type === '信用卡' ? -acc.openingBalance : acc.openingBalance;
  for (const t of txns) {
    if (t.date <= acc.openingDate) continue;
    // （2026-11-27 使用者決定：提前產生的現金股利至發放日才入帳。）
    if (t.investmentDeferred && t.date > todayKey()) continue;
    if (upTo && t.date > upTo) continue;
    bal += accountDelta(t, acc.name, acc.currency);
  }
  return roundMoney(bal, acc.currency);
}

export interface PersonBalance {
  person: string;
  currency: string;
  /** 正 = 他欠我；負 = 我欠他 */
  net: number;
}

export const validAgreedRate = (rate: unknown): rate is number => typeof rate === 'number' && Number.isFinite(rate) && rate > 0;

const roundAdvanceTwd = (value: number) => Math.sign(value) * Math.round(Math.abs(value) * (1 + Number.EPSILON));

function advanceDebt(t: Txn) {
  return t.paidBy ? t.lines.find((line) => line.kind === '我欠他' && line.person === t.paidBy) : undefined;
}

export function settlementsByAdvance(txns: Txn[], exceptPayment?: string) {
  const result = new Map<string, { payment: Txn; settlement: AdvanceSettlement }>();
  for (const payment of txns) {
    if (payment.id === exceptPayment) continue;
    for (const settlement of payment.settles ?? []) {
      if (!result.has(settlement.transaction)) result.set(settlement.transaction, { payment, settlement });
    }
  }
  return result;
}

export function pendingAdvances(txns: Txn[], person: string, exceptPayment?: string) {
  const linked = settlementsByAdvance(txns, exceptPayment);
  const allocated = debtAllocatedAmounts(txns, exceptPayment);
  return txns.flatMap((txn) => {
    const debt = advanceDebt(txn);
    return debt && txn.paidBy === person && !linked.has(txn.id) && !allocated.has(debt.id)
      ? [{ txn, amount: debt.amount, currency: txn.currency ?? 'TWD', rate: txn.agreedRate ?? null }]
      : [];
  });
}

export function advancePaymentAmount(amount: number, originalCurrency: string, paymentCurrency: string, rate: number | null): number | null {
  if (originalCurrency === paymentCurrency) return amount;
  if (paymentCurrency !== 'TWD' || !validAgreedRate(rate)) return null;
  // （2026-11-26 使用者決定：每筆先四捨五入到新台幣整元，再加總。）
  const converted = roundAdvanceTwd(amount * rate);
  return Number.isFinite(converted) ? converted : null;
}

function settlementProblem(settles: AdvanceSettlement[], person: string | null | undefined, currency: string, advances: ReadonlyMap<string, Txn>, claimed: ReadonlySet<string>): string | null {
  for (const { transaction, rate } of settles) {
    const advance = advances.get(transaction);
    const debt = advance && advanceDebt(advance);
    if (!advance || !debt || advance.paidBy !== person) return '找不到選取的代付紀錄，或代付人不同';
    if (claimed.has(transaction)) return '選取的代付已有還款紀錄，請重新確認';
    const original = advance.currency ?? 'TWD';
    if (rate != null && (!validAgreedRate(rate) || original === 'TWD')) return '請填有效的約定匯率';
    if (advancePaymentAmount(debt.amount, original, currency, rate) == null) return '請選同幣別帳戶，或用台幣還款並填齊約定匯率';
  }
  return null;
}

/**
 * 每個人的淨額（依幣別分開；2026-11-19 起借款和代墊不分）。
 * 淨額＝他欠我＋我還他 − 我欠他 − 他還我
 */
export function personBalances(txns: Txn[], accounts: Pick<Account, 'name' | 'currency'>[]): PersonBalance[] {
  const map = new Map<string, PersonBalance>();
  for (const contribution of personBalanceContributions(txns, accounts)) {
    const key = `${contribution.person}\u0000${contribution.currency}`;
    const b = map.get(key) ?? { person: contribution.person, currency: contribution.currency, net: 0 };
    b.net += contribution.amount;
    map.set(key, b);
  }
  return [...map.values()].map((b) => ({ ...b, net: roundMoney(b.net, b.currency) }));
}

/** 欠款餘額及提醒共用已結清、部分還款與約定匯率的計算。 */
export function personBalanceContributions(txns: Txn[], accounts: Pick<Account, 'name' | 'currency'>[]) {
  const contributions: { person: string; currency: string; date: string; amount: number }[] = [];
  const linked = settlementsByAdvance(txns);
  const allocated = debtAllocatedAmounts(txns);
  for (const t of txns) {
    if (t.settles?.length) continue;
    const original = txnCurrency(t, accounts);
    const debt = advanceDebt(t);
    for (const l of t.lines) {
      if (!l.person || !PERSON_KINDS.includes(l.kind)) continue;
      if (t.debtRepayment && (l.kind === '我還他' || l.kind === '他還我')) continue;
      if (l === debt && linked.has(t.id)) continue;
      const remaining = Math.max(0, l.amount - (allocated.get(l.id) ?? 0));
      if (!remaining) continue;
      const converted = l === debt && !allocated.has(l.id) ? advancePaymentAmount(remaining, original, 'TWD', t.agreedRate ?? null) : null;
      const cur = converted != null ? 'TWD' : original;
      const sign = l.kind === '他欠我' || l.kind === '我還他' ? 1 : -1;
      contributions.push({ person: l.person, currency: cur, date: t.date, amount: sign * (converted ?? remaining) });
    }
  }
  return contributions;
}

export interface MonthStats {
  currency: string;
  income: number;
  expense: number;
  /** 實際＝扣掉投資類（2026-11-18 確認：兩組都顯示） */
  realIncome: number;
  realExpense: number;
  /** 第一層分類的支出（大 → 小） */
  expenseByTop: { name: string; amount: number }[];
  incomeByTop: { name: string; amount: number }[];
  /** 每個分類（完整路徑）的金額，展開子分類用（categoryBreakdown） */
  expenseByPath: Map<string, number>;
  incomeByPath: Map<string, number>;
}

export interface BreakdownItem {
  name: string;
  path: string;
  amount: number;
  /** 佔上一層（或總額）的比例 0–1 */
  share: number;
  /** 底下還有分類 */
  hasChildren: boolean;
}

/**
 * 分類佔比（2026-11-18）：某一層（parent = null 是主分類）底下每個分類的金額和佔比。
 * 直接記在上層的（例：只選到「食」）顯示成「（食 本身）」。
 */
export function categoryBreakdown(byPath: Map<string, number>, parent: string | null): BreakdownItem[] {
  const depth = parent ? pathDepth(parent) : 0;
  const m = new Map<string, { amount: number; deeper: boolean }>();
  let own = 0;
  let hasOwn = false;
  for (const [path, amount] of byPath) {
    if (parent && path !== parent && !path.startsWith(`${parent} / `)) continue;
    if (parent && path === parent) {
      own += amount;
      hasOwn = true;
      continue;
    }
    const parts = path.split(' / ');
    const key = parts.slice(0, depth + 1).join(' / ');
    const x = m.get(key) ?? { amount: 0, deeper: false };
    x.amount += amount;
    if (parts.length > depth + 1) x.deeper = true;
    m.set(key, x);
  }
  const total = [...m.values()].reduce((a, x) => a + x.amount, own);
  const items: BreakdownItem[] = [...m].map(([path, x]) => ({ name: lastName(path), path, amount: x.amount, share: total ? x.amount / total : 0, hasChildren: x.deeper }));
  if (hasOwn) items.push({ name: `（${lastName(parent!)} 本身）`, path: parent!, amount: own, share: total ? own / total : 0, hasChildren: false });
  return items.sort((a, b) => b.amount - a.amount);
}

export interface CategoryMonth {
  month: string;
  /** 依幣別分開的合計，已有台幣換算的併入 TWD */
  totals: { currency: string; amount: number }[];
  /** amount 是這筆交易裡屬於這個分類的原幣金額 */
  rows: { txn: Txn; amount: number }[];
}

/**
 * 分類與所有子分類的全部交易，依年月分組，由近到遠。
 * （2026-12-29 使用者決定：月份顯示筆數與合計。合計只算屬於這個分類的明細，規則與統計頁相同。）
 */
export function categoryMonths({ txns, accounts }: Pick<MoneySnapshot, 'txns' | 'accounts'>, category: Pick<Category, 'path' | 'kind'>): CategoryMonth[] {
  const matches = (line: Line) => line.kind === category.kind && !!line.category && (line.category === category.path || line.category.startsWith(`${category.path} / `));
  const total = (lines: Line[]) => lines.filter(matches).reduce((value, line) => value + line.amount, 0);
  const months = new Map<string, { rows: CategoryMonth['rows']; sums: Map<string, number> }>();
  for (const txn of [...txns].sort((a, b) => b.date.localeCompare(a.date) || b.time - a.time)) {
    if (!txn.lines.some(matches)) continue;
    const month = txn.date.slice(0, 7);
    const group = months.get(month) ?? { rows: [], sums: new Map<string, number>() };
    group.rows.push({ txn, amount: roundMoney(total(txn.lines), txnCurrency(txn, accounts)) });
    if (!isRecordOnlyTxn(txn)) {
      const currency = txnReportCurrency(txn, accounts);
      group.sums.set(currency, (group.sums.get(currency) ?? 0) + total(txnReportLines(txn)));
    }
    months.set(month, group);
  }
  return [...months].map(([month, { rows, sums }]) => ({ month, rows,
    totals: (sums.size ? [...sums] : [['TWD', 0] as const]).map(([currency, amount]) => ({ currency, amount: roundMoney(amount, currency) }))
      .sort((a, b) => (a.currency === 'TWD' ? -1 : b.currency === 'TWD' ? 1 : a.currency.localeCompare(b.currency))) }));
}

/** 一年 12 個月的收支（新台幣；外幣還沒換算不算進來） */
export function monthlyTotals(txns: Txn[], categories: Pick<Category, 'path' | 'isInvest'>[], accounts: Pick<Account, 'name' | 'currency'>[], year: string) {
  return Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, '0')}`;
    const s = monthStats(txns, categories, accounts, month).find((x) => x.currency === 'TWD');
    return { month, expense: s?.expense ?? 0, income: s?.income ?? 0, realExpense: s?.realExpense ?? 0, realIncome: s?.realIncome ?? 0 };
  });
}

/** 某個月（'YYYY-MM'）或某一年（'YYYY'）、某一天（'YYYY-MM-DD'）的收支，依幣別分開（外幣換算新台幣之後再做） */
export function monthStats(txns: Txn[], categories: Pick<Category, 'path' | 'isInvest'>[], accounts: Pick<Account, 'name' | 'currency'>[], month: string, currencyMode: 'report' | 'original' = 'report'): MonthStats[] {
  const invest = new Set(categories.filter((c) => c.isInvest).map((c) => c.path));
  const by = new Map<string, MonthStats & { _e: Map<string, number>; _i: Map<string, number> }>();
  for (const t of txns) {
    if (!t.date.startsWith(month) || isRecordOnlyTxn(t)) continue;
    const cur = currencyMode === 'original' ? txnCurrency(t, accounts) : txnReportCurrency(t, accounts);
    for (const l of currencyMode === 'original' ? t.lines : txnReportLines(t)) {
      if (l.kind !== '支出' && l.kind !== '收入') continue;
      const s = by.get(cur) ?? { currency: cur, income: 0, expense: 0, realIncome: 0, realExpense: 0, expenseByTop: [], incomeByTop: [], expenseByPath: new Map(), incomeByPath: new Map(), _e: new Map(), _i: new Map() };
      const real = t.investmentGenerated ? t.investmentDeferred && l.kind === '收入' : !invest.has(l.category ?? '');
      const top = topCategory(l.category ?? '（沒有分類）');
      if (l.kind === '支出') {
        s.expense += l.amount;
        if (real) s.realExpense += l.amount;
        s._e.set(top, (s._e.get(top) ?? 0) + l.amount);
        const path = l.category ?? '（沒有分類）';
        s.expenseByPath.set(path, (s.expenseByPath.get(path) ?? 0) + l.amount);
      } else {
        s.income += l.amount;
        if (real) s.realIncome += l.amount;
        s._i.set(top, (s._i.get(top) ?? 0) + l.amount);
        const path = l.category ?? '（沒有分類）';
        s.incomeByPath.set(path, (s.incomeByPath.get(path) ?? 0) + l.amount);
      }
      by.set(cur, s);
    }
  }
  const list = (m: Map<string, number>) => [...m].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount);
  return [...by.values()]
    .map(({ _e, _i, ...s }) => ({ ...s, expenseByTop: list(_e), incomeByTop: list(_i) }))
    .sort((a, b) => (a.currency === 'TWD' ? -1 : b.currency === 'TWD' ? 1 : a.currency.localeCompare(b.currency)));
}

// ───────────── 畫面的表單 ↔ 交易 ─────────────

/** 記帳畫面的種類 */
/** 2026-11-19 拿掉「借款」：借錢改用支出 / 收入的人物明細記 */
export const ENTRY_MODES = ['支出', '收入', '轉帳', '還款'] as const;
export type EntryMode = (typeof ENTRY_MODES)[number] | '不用還了' | '調整' | '其他';

export interface EntryForm {
  vouchers?: VoucherDetails;
  mode: EntryMode;
  time: number;
  dateOnly?: boolean;
  agreedRate?: number | null;
  settles?: AdvanceSettlement[];
  debtDraft?: DebtRepaymentDraft;
  /** 支出 / 收入 / 還款的帳戶；轉帳的轉出帳戶 */
  account: string | null;
  /** 支出：朋友先幫我付（有值時沒有帳戶） */
  paidBy: string | null;
  /** 沒帳戶時的幣別 */
  currency: string | null;
  origCurrency?: string | null;
  twdAmount?: number | null;
  twdStatus?: TwdStatus | null;
  manualFxRate?: number | null;
  rewardFor?: string | null;
  payments?: PaymentInput[];
  /** 我的部分：分類＋金額（支出 / 收入可拆成好幾筆） */
  cats: { id?: string; category: string | null; amount: number | null; note?: string | null; budget?: string | null; expiry?: ExpiryTracking | null; usageItemId?: string | null }[];
  /**
   * 同一筆裡方向相反的分類明細：支出畫面是折抵／收入，收入畫面是扣除／支出。
   * （2026-11-21 使用者決定：不另設混合模式，帳戶只依收入與支出的淨額增減。）
   */
  counterCats: EntryForm['cats'];
  /**
   * 選人物的明細（2026-11-19）：支出 = 他欠我（代墊、借給他）；收入 = 我欠他（向他借）。
   * 不算收支、不扣預算、不選分類，可以填備註。
   */
  shares: { id?: string; person: string | null; amount: number | null; note?: string | null }[];
  /** 朋友代付、一般還款及免除欠款自動產生的人物明細。 */
  personLineId?: string;
  /** 還款、不用還了的對象 */
  person: string | null;
  /** 還款：他還我 / 我還他；不用還了：他欠我的不收了 / 我欠他的不用還了 */
  sub: '他還我' | '我還他' | null;
  /** 還款、轉帳的金額 */
  amount: number | null;
  toAccount: string | null;
  toAmount: number | null;
  /** 多張卡繳費時選的發卡機構（只供畫面使用，不另存交易欄位）。 */
  cardPaymentOrg: string | null;
  /** 多張卡／多期帳單的繳款分配。 */
  cardPayments: CardPaymentInput[];
  store: string | null;
  branch: string | null;
  statementText: string | null;
  note: string | null;
  tagIds: string[];
  /** 轉帳到信用卡：繳哪一期（帳單 id） */
  statement?: string | null;
  /** 關聯的行程，只用於支出與收入。 */
  calendarEventId?: string | null;
}

export const emptyForm = (mode: EntryForm['mode'] = '支出', time = Date.now()): EntryForm => ({
  mode,
  time,
  // （2026-11-26 使用者決定：新交易可只記日期，時間預設空白。）
  dateOnly: true,
  account: null,
  paidBy: null,
  currency: null,
  cats: [{ category: null, amount: null }],
  counterCats: [],
  shares: [],
  person: null,
  sub: mode === '還款' ? '他還我' : null,
  amount: null,
  toAccount: null,
  toAmount: null,
  cardPaymentOrg: null,
  cardPayments: [],
  store: null,
  branch: null,
  statementText: null,
  note: null,
  tagIds: [],
});

const sum = (xs: (number | null)[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);

/** 支出 / 收入畫面的帳戶實際增減＝主要分類＋人物部分−反向分類（朋友先付時只有我的部分） */
export const formTotal = (f: EntryForm) =>
  sum(f.cats.map((c) => c.amount)) + (f.paidBy ? 0 : sum(f.shares.map((s) => s.amount)) - sum(f.counterCats.map((c) => c.amount)));

/** 多卡繳費的銀行實際扣款＝所有勾選期別的分配加總。 */
export const cardPaymentTotal = (f: Pick<EntryForm, 'cardPayments'>) => sum(f.cardPayments.map((x) => x.amount));

/** 表單 → 要存的交易（不檢查；存之前用 checkTxn 檢查） */
export function formToTxn(f: EntryForm): TxnInput {
  const base = { time: f.dateOnly ? startOfDay(toDateKey(f.time)) : f.time, dateOnly: f.dateOnly, store: f.store?.trim() || null, branch: f.store?.trim() ? f.branch?.trim() || null : null, statementText: f.statementText?.trim() || null, note: f.note?.trim() || null, tagIds: f.tagIds, toAccount: null, toAmount: null, paidBy: null, currency: null };
  const origCurrency = f.origCurrency?.trim().toUpperCase();
  const exchange = origCurrency && origCurrency !== 'TWD'
    ? { origCurrency, twdAmount: f.twdAmount ?? null, twdStatus: f.twdAmount == null ? 'pending' as const : f.twdStatus ?? null, manualFxRate: f.manualFxRate ?? null }
    : {};
  const payments = f.payments?.filter((x) => x.account || x.amount != null) ?? [];
  const funding = { ...exchange, payments, account: payments.length ? payments[0].account : f.account };
  const cats = (items: EntryForm['cats'], kind: '支出' | '收入'): LineInput[] =>
    items
      .filter((c) => c.category || c.amount != null || c.expiry || c.usageItemId)
      .map((c) => ({ ...(c.id ? { id: c.id } : {}), kind, amount: c.amount ?? Number.NaN, category: c.category, note: c.note ?? null, budget: c.budget ?? null,
        ...(c.expiry !== undefined ? { expiry: c.expiry } : {}), ...(c.usageItemId !== undefined ? { usageItemId: c.usageItemId } : {}) }));
  const shareLines = (kind: '他欠我' | '我欠他'): LineInput[] =>
    f.shares.filter((s) => s.person || s.amount).map((s) => ({ ...(s.id ? { id: s.id } : {}), kind, amount: s.amount ?? 0, person: s.person, note: s.note?.trim() || null }));
  const personLine = f.personLineId ? { id: f.personLineId } : {};
  const event = f.calendarEventId !== undefined ? { calendarEventId: f.calendarEventId } : {};
  switch (f.mode) {
    case '支出': {
      if (f.paidBy) {
        const mine = cats(f.cats, '支出');
        return {
          ...base,
          ...event,
          direction: null,
          account: null,
          amount: null,
          paidBy: f.paidBy,
          currency: f.currency,
          agreedRate: f.currency && f.currency !== 'TWD' ? f.agreedRate : null,
          // 朋友先付的退款（我的部分是負的）→ 變成他欠我
          lines: [...mine, { ...personLine, kind: sum(mine.map((l) => l.amount)) < 0 ? '他欠我' : '我欠他', amount: Math.abs(sum(mine.map((l) => l.amount))), person: f.paidBy }],
        };
      }
      // 加總是負的（退款）→ 錢回到帳戶
      const total = formTotal(f);
      return {
        ...base,
        ...funding,
        ...event,
        direction: total < 0 ? '入' : '出',
        amount: Math.abs(total),
        lines: [...cats(f.cats, '支出'), ...cats(f.counterCats, '收入'), ...shareLines('他欠我')],
      };
    }
    case '收入': {
      const total = formTotal(f);
      return {
        ...base,
        ...funding,
        ...event,
        direction: total < 0 ? '出' : '入',
        rewardFor: f.rewardFor,
        amount: Math.abs(total),
        lines: [...cats(f.cats, '收入'), ...cats(f.counterCats, '支出'), ...shareLines('我欠他')],
      };
    }
    case '轉帳': {
      const payments = f.cardPayments.filter((x) => x.account || x.statement || x.amount != null);
      return payments.length
        ? { ...base, direction: '轉帳', account: f.account, amount: cardPaymentTotal({ cardPayments: payments }), cardPayments: payments, statement: null, lines: [] }
        : { ...base, direction: '轉帳', account: f.account, amount: f.amount, toAccount: f.toAccount, toAmount: f.toAmount, statement: f.statement ?? null, lines: [] };
    }
    case '還款': {
      const toMe = f.sub !== '我還他';
      return {
        ...base,
        direction: toMe ? '入' : '出',
        account: f.account,
        amount: f.amount,
        settles: toMe ? [] : f.settles,
        lines: [{ ...personLine, kind: toMe ? '他還我' : '我還他', amount: f.amount ?? 0, person: f.person }],
      };
    }
    case '不用還了': {
      // 他欠我的不收了 → 支出＋他還我；我欠他的不用還 → 收入＋我還他
      const heOwes = f.sub !== '我還他';
      const amount = f.amount ?? 0;
      return {
        ...base,
        direction: null,
        account: null,
        amount: null,
        currency: f.currency,
        lines: [
          { ...(f.cats[0]?.id ? { id: f.cats[0].id } : {}), kind: heOwes ? '支出' : '收入', amount, category: f.cats[0]?.category ?? null, budget: f.cats[0]?.budget ?? null },
          { ...personLine, kind: heOwes ? '他還我' : '我還他', amount, person: f.person },
        ],
      };
    }
    default:
      throw new Error('這種交易請到試算表修改');
  }
}

/**
 * 國外交易手續費（2026-11-18 確認）：另外記一筆交易，預算、標籤跟著消費，店家記發卡銀行。
 * 分類照使用者在 Notion 的記法：消費分類底下的「國外交易手續費」（見 feeCategoryOf）。
 * 金額依「我的部分」各分類比例分（四捨五入，零頭給最後一筆）；對到同一個手續費分類的合併。
 */
export function feeTxnFrom(purchase: TxnInput, fee: number, bank: string | null): TxnInput {
  const mine = purchase.lines.filter((l) => l.kind === '支出' && l.amount > 0);
  const total = sum(mine.map((l) => l.amount));
  let left = fee;
  const lines: LineInput[] = mine.map((l, i) => {
    const a = i === mine.length - 1 ? left : Math.round((fee * l.amount) / total);
    left -= a;
    return { kind: '支出' as const, amount: a, category: l.category ? feeCategoryOf(l.category) : null, budget: l.budget ?? null, note: null };
  });
  const merged: LineInput[] = [];
  for (const l of lines) {
    const m = merged.find((x) => x.category === l.category && x.budget === l.budget);
    if (m) m.amount += l.amount;
    else if (l.amount > 0) merged.push(l);
  }
  const final = merged.filter((l) => l.amount > 0);
  return {
    ...purchase,
    direction: '出',
    amount: fee,
    origCurrency: null,
    twdAmount: null,
    twdStatus: null,
    manualFxRate: null,
    payments: [],
    rewardFor: null,
    store: bank,
    branch: null,
    statementText: null,
    note: [purchase.store, '國外交易服務費'].filter(Boolean).join(' '),
    lines: final,
  };
}

export const FEE_CATEGORY_NAME = '國外交易手續費';

/** 這筆本身是不是手續費（每一行的分類都是「…／國外交易手續費」） */
export const isFeeTxn = (t: { lines: { category: string | null }[] }) =>
  t.lines.length > 0 && t.lines.every((l) => !!l.category && lastName(l.category) === FEE_CATEGORY_NAME);

/**
 * 找這筆消費已經記過的手續費（2026-11-18 確認：修改舊資料時可以補記，已記過的不再重複記）。
 * 新資料依原消費連結查找；沒有連結的舊資料沿用時間與帳戶比對。
 */
export function findFeeTxn(txns: Txn[], purchase: Txn): Txn | null {
  return txns.find((t) => t.feeFor === purchase.id) ?? txns.find((t) =>
    !t.feeFor && !t.dateOnly && !purchase.dateOnly && t.id !== purchase.id && t.time === purchase.time && t.account === purchase.account && isFeeTxn(t),
  ) ?? null;
}

/**
 * 手續費的分類（2026-11-18 使用者決定 B）：「樂 / 數位內容」→「樂 / 數位內容 / 國外交易手續費」；
 * 已經是最底層（例：樂 / 數位內容 / LYSN）→ 放在上一層底下「樂 / 數位內容 / 國外交易手續費」
 */
export function feeCategoryOf(path: string): string {
  if (lastName(path) === FEE_CATEGORY_NAME) return path;
  const base = pathDepth(path) < MAX_CATEGORY_DEPTH ? path : parentPath(path)!;
  return `${base} / ${FEE_CATEGORY_NAME}`;
}

/** 手續費估算：金額 × 費率，四捨五入到整數 */
export const estimateFee = (amount: number, ratePct: number | null) => Math.round((amount * (ratePct ?? 1.5)) / 100);

/**
 * 分期（2026-11-18 確認）：一筆拆成 N 筆，每個月同一天（月底對不到就用那個月最後一天），
 * 備註加「1/6 期」；每個明細各自平分，除不盡的零頭放在第 1 期。每一期算在那個月的預算。
 */
export function installmentTxns(tx: TxnInput, n: number, accounts: Pick<Account, 'name' | 'currency'>[], groupId = newId()): TxnInput[] {
  if (!Number.isInteger(n) || n < 2 || n > 60) throw new Error('分期期數請填 2–60');
  if (tx.installment) throw new Error('已分期的交易不能再次改為分期');
  if (tx.vouchers || tx.voucherGenerated) throw new Error('票券交易不能改為分期');
  if (tx.origCurrency || tx.payments?.length) throw new Error('分期請使用單一帳戶幣別與付款帳戶');
  const cur = txnCurrency(tx, accounts);
  const parts = tx.lines.map((l) => splitEven(l.amount, n, 0, cur));
  const tracking = tx.lines.map((line) => line.expiry ? { ...line.expiry, groupId: line.expiry.groupId || newId(), installment: true } : line.expiry);
  const date = toDateKey(tx.time);
  const timeOfDay = tx.time - startOfDay(date);
  return Array.from({ length: n }, (_, k) => {
    // （2026-12-22 使用者決定：原交易改分期時，第一期保留原明細編號，後續各期另建。）
    const lines = tx.lines.map(({ id, ...l }, i) => ({ ...l, ...(k === 0 && id ? { id } : {}), amount: parts[i][k],
      ...(tracking[i] ? { expiry: k === 0 ? tracking[i] : { groupId: tracking[i]!.groupId, primary: false, installment: true } } : {}) }));
    const total = lineBalance(lines).out;
    return {
      ...tx,
      time: startOfDay(addMonthsToDate(date, k)) + timeOfDay,
      direction: total < 0 ? '入' : '出',
      amount: Math.abs(total),
      note: `${k + 1}/${n} 期${tx.note ? `：${tx.note}` : ''}`,
      installment: { groupId, index: k + 1, count: n, originalAmount: (tx.direction === '入' ? -1 : 1) * (tx.amount ?? Math.abs(lineBalance(tx.lines).out)), currency: cur },
      lines,
    } as TxnInput;
  });
}

/** 交易 → 表單（看不出是哪一種的 → mode「其他」，畫面只能刪除或到試算表改） */
export function txnToForm(t: Txn): EntryForm {
  const f: EntryForm = { ...emptyForm('其他', t.time), store: t.store, branch: t.branch, statementText: t.statementText, note: t.note, tagIds: t.tagIds, account: t.account, currency: t.currency, cats: [] };
  f.dateOnly = t.dateOnly;
  f.agreedRate = t.agreedRate;
  f.settles = t.settles;
  f.origCurrency = t.origCurrency;
  f.twdAmount = t.twdAmount;
  f.twdStatus = t.twdStatus;
  f.manualFxRate = t.manualFxRate;
  f.rewardFor = t.rewardFor;
  f.vouchers = t.vouchers;
  if (t.calendarEventId) f.calendarEventId = t.calendarEventId;
  f.payments = t.payments?.map(({ account, amount }) => ({ account, amount }));
  if (t.debtRepayment) return { ...f, mode: '還款', sub: t.debtRepayment.side,
    person: t.lines.find((line) => line.person)?.person ?? null, amount: t.amount ?? 0,
    debtDraft: {
      selected: t.debtRepayment.allocations.map(({ line, rate }) => ({ line, rate })),
      currency: t.debtRepayment.currency, difference: t.debtRepayment.difference,
      differenceCategory: t.lines.find((line) => line.kind === '收入' || line.kind === '支出')?.category ?? null,
    },
  };
  const L = t.lines;
  const only = (...kinds: LineKind[]) => L.length > 0 && L.every((l) => kinds.includes(l.kind));
  const has = (kind: LineKind) => L.some((l) => l.kind === kind);
  const catsOf = (kind: LineKind) => L.filter((l) => l.kind === kind).map((l) => ({ id: l.id, category: l.category, amount: l.amount, note: l.note, budget: l.budget, ...(l.expiry ? { expiry: l.expiry } : {}), ...(l.usageItemId ? { usageItemId: l.usageItemId } : {}) }));
  if (t.direction === '轉帳') {
    return {
      ...f,
      mode: '轉帳',
      amount: t.amount,
      toAccount: t.toAccount,
      toAmount: t.toAmount,
      statement: t.statement,
      cardPayments: t.cardPayments.map((x) => ({ account: x.account, statement: x.statement, amount: x.amount })),
      cardPaymentOrg: null,
    };
  }
  const sharesOf = (kind: LineKind) => L.filter((l) => l.kind === kind).map((l) => ({ id: l.id, person: l.person, amount: l.amount, note: l.note }));
  // 支出＋選人物的明細（代墊、借給別人；只有人物也可以）
  if (t.direction === '出' && only('支出', '他欠我')) return { ...f, mode: '支出', cats: catsOf('支出'), shares: sharesOf('他欠我') };
  // 收入＋選人物的明細（向別人借）
  if (t.direction === '入' && only('收入', '我欠他')) return { ...f, mode: '收入', cats: catsOf('收入'), shares: sharesOf('我欠他') };
  // 同一筆同時有支出和收入：依帳戶實際方向回到原本的支出／收入畫面。
  if (has('支出') && has('收入') && has('他欠我') && only('支出', '收入', '他欠我')) {
    return { ...f, mode: '支出', cats: catsOf('支出'), counterCats: catsOf('收入'), shares: sharesOf('他欠我') };
  }
  if (has('收入') && has('支出') && has('我欠他') && only('收入', '支出', '我欠他')) {
    return { ...f, mode: '收入', cats: catsOf('收入'), counterCats: catsOf('支出'), shares: sharesOf('我欠他') };
  }
  if (t.direction === '出' && has('支出') && has('收入') && only('支出', '收入')) {
    return { ...f, mode: '支出', cats: catsOf('支出'), counterCats: catsOf('收入') };
  }
  if (t.direction === '入' && has('收入') && has('支出') && only('收入', '支出')) {
    return { ...f, mode: '收入', cats: catsOf('收入'), counterCats: catsOf('支出') };
  }
  if (!t.direction && t.paidBy && only('支出', '我欠他') && L.filter((l) => l.kind === '我欠他').length === 1) {
    const debt = L.find((l) => l.kind === '我欠他')!;
    const mine = catsOf('支出');
    if (debt.person === t.paidBy && same(debt.amount, sum(mine.map((c) => c.amount)))) return { ...f, mode: '支出', paidBy: t.paidBy, cats: mine, personLineId: debt.id };
  }
  // 退款（負的支出）、負的收入
  if (t.direction === '入' && only('支出')) return { ...f, mode: '支出', cats: catsOf('支出') };
  if (t.direction === '出' && only('收入')) return { ...f, mode: '收入', cats: catsOf('收入') };
  if (L.length === 1) {
    const l = L[0];
    if (t.direction === '入' && l.kind === '他還我') return { ...f, mode: '還款', sub: '他還我', person: l.person, amount: l.amount, personLineId: l.id };
    if (t.direction === '出' && l.kind === '我還他') return { ...f, mode: '還款', sub: '我還他', person: l.person, amount: l.amount, personLineId: l.id };
  }
  if (!t.direction && L.length === 2) {
    const exp = L.find((l) => l.kind === '支出');
    const inc = L.find((l) => l.kind === '收入');
    const back = L.find((l) => l.kind === '他還我');
    const pay = L.find((l) => l.kind === '我還他');
    if (exp && back && same(exp.amount, back.amount)) return { ...f, mode: '不用還了', sub: '他還我', person: back.person, amount: back.amount, personLineId: back.id, cats: [{ id: exp.id, category: exp.category, amount: exp.amount, budget: exp.budget }] };
    if (inc && pay && same(inc.amount, pay.amount)) return { ...f, mode: '不用還了', sub: '我還他', person: pay.person, amount: pay.amount, personLineId: pay.id, cats: [{ id: inc.id, category: inc.category, amount: inc.amount, budget: inc.budget }] };
  }
  if (only('調整')) return { ...f, mode: '調整', amount: t.amount };
  return f;
}

const SYSTEM_TXN_NOTE = /^(?:\d+\/\d+ 期|開定存|定存利息|定存到期解約|盤點調整)/;

/** 系統產生或 APP 無法完整重建的交易不提供複製。（2026-11-21 使用者決定） */
export function canCopyTxn(t: Txn): boolean {
  if (t.investmentGenerated || t.voucherGenerated || t.installment) return false;
  const form = txnToForm(t);
  const editable = ENTRY_MODES.includes(form.mode as (typeof ENTRY_MODES)[number]) || form.mode === '不用還了';
  if (!editable || isFeeTxn(t) || t.cardPayments.length) return false;
  if (t.lines.some((line) => line.kind === '調整')) return false;
  return !SYSTEM_TXN_NOTE.test(t.note?.trim() ?? '');
}

/** （2026-12-18 使用者決定：既有一般支出可改成分期，原帳成為第一期。） */
export function installmentConversionIssue(t: Txn, snap: Pick<MoneySnapshot, 'txns' | 'statementItems'>): string | null {
  if (t.vouchers || t.voucherGenerated) return '票券交易不能改為分期';
  if (t.recurringPeriodId) return '這筆已連結固定收支，不能改成分期';
  if (t.investmentId || t.investmentGenerated) return '已連結投資的交易暫時不能改為分期';
  if (txnDebtLines(t).length || txnRepaymentLines(t).length || t.debtRepayment || t.settles?.length || t.paidBy ||
    snap.txns.some((other) => other.settles?.some((item) => item.transaction === t.id) ||
      other.debtRepayment?.allocations.some((item) => item.transaction === t.id))) return '含借還款或欠款明細的交易暫時不能改為分期';
  if (snap.statementItems.some((item) => item.matched.includes(t.id) && !item.matched.includes(NO_MATCH))) {
    return '這筆已配對帳單，請先到帳單對帳取消這筆配對，再改為分期';
  }
  if (t.installment || SYSTEM_TXN_NOTE.test(t.note?.trim() ?? '') || isFeeTxn(t) || t.feeFor) return '已分期或系統產生的交易不能再次改為分期';
  if (t.direction !== '出' || !t.amount || !t.account || txnToForm(t).mode !== '支出') return '只有已付款的支出可以改為分期';
  if (t.origCurrency || t.payments?.length) return '分期請使用單一帳戶幣別與付款帳戶';
  return null;
}

/**
 * 既有交易 → 尚未儲存的新交易草稿。
 * 保留使用者輸入內容；清除交易編號（由新存檔產生）、帳單／對帳狀態、標籤及系統附屬關係。
 */
export function copyTxnForm(t: Txn, time: number): EntryForm {
  if (!canCopyTxn(t)) throw new Error('這筆是系統產生的交易，不能複製');
  const f = txnToForm(t);
  // 多筆外幣付款金額取自原入帳，複製時回到單一帳戶、等待新的台幣金額。
  // （2026-11-26 使用者決定：複製交易仍帶入現在時間。）
  return { ...f, time, dateOnly: false, settles: [], debtDraft: undefined, statement: null, statementText: null, tagIds: [], calendarEventId: undefined, rewardFor: null, vouchers: undefined,
    cats: f.cats.map(({ id, expiry, usageItemId, ...line }) => line), counterCats: f.counterCats.map(({ id, expiry, usageItemId, ...line }) => line),
    shares: f.shares.map(({ id, ...line }) => line), personLineId: undefined,
    ...(f.origCurrency ? { twdAmount: null, twdStatus: 'pending' as const, manualFxRate: null, payments: [] } : {}) };
}

/** 一筆交易的標題（例：食 / 三餐、轉帳 → 悠遊卡、借給 小明） */
/** 明細有沒選分類的（支出 / 收入）：記帳列表提醒補 */
export const txnMissingCategory = (t: Pick<TxnInput, 'lines'>) => t.lines.some((l) => (l.kind === '支出' || l.kind === '收入') && !l.category);

export function txnTitle(t: Txn): string {
  if (t.voucherGenerated) return t.voucherGenerated.startsWith('expiry:') ? '票券到期損失' : t.direction === '轉帳' ? '票券找零' : '票券使用損失';
  const f = txnToForm(t);
  switch (f.mode) {
    case '支出':
    case '收入': {
      // 只有人物（借給別人 / 向別人借）
      if (!f.cats.length && f.shares.length) {
        const names = [...new Set(f.shares.map((s) => s.person ?? ''))].join('、');
        return f.mode === '支出' ? `${names} 欠我` : `我欠 ${names}`;
      }
      const cats = [...new Set(f.cats.map((c) => c.category ?? ''))];
      return cats.length > 1 ? `${cats[0]} 等 ${cats.length} 類` : cats[0] || (t.note?.startsWith('盤點調整') ? '盤點調整' : f.mode);
    }
    case '轉帳':
      return t.cardPayments.length ? `繳卡費 → ${new Set(t.cardPayments.map((x) => x.account)).size} 張卡` : `轉帳 → ${t.toAccount ?? ''}`;
    case '還款':
      return f.sub === '我還他' ? `還給 ${f.person}` : `${f.person} 還我`;
    case '不用還了':
      return f.sub === '我還他' ? `欠 ${f.person} 的不用還了` : `${f.person} 欠的不收了`;
    case '調整':
      return '盤點調整';
    default:
      return '交易';
  }
}

/** 純記錄用的 0 元交易；包含收入／支出互抵為 0，不能含人物、借還款或轉帳。 */
export function isRecordOnlyTxn(t: Pick<Txn, 'amount' | 'lines'>): boolean {
  return t.amount === 0 && t.lines.length > 0 && t.lines.every((l) => l.kind === '支出' || l.kind === '收入');
}

/** 這筆交易「我」的收支（列表顯示用）：支出 − 收入（正 = 花錢） */
export function txnMyNet(t: Txn, converted = false): { expense: number; income: number } {
  if (isRecordOnlyTxn(t)) return { expense: 0, income: 0 };
  let expense = 0;
  let income = 0;
  for (const l of converted ? txnReportLines(t) : t.lines) {
    if (l.kind === '支出') expense += l.amount;
    if (l.kind === '收入') income += l.amount;
  }
  return { expense, income };
}

/** 這筆交易的新增欠款（各自保留原始記帳金額）。 */
export function txnDebtLines(t: Pick<Txn, 'lines'>) {
  return t.lines.filter((line) => line.person && (line.kind === '他欠我' || line.kind === '我欠他'));
}

/** 實際收付的還款明細。免還的沖帳也用還款明細，但沒有收付方向。 */
export function txnRepaymentLines(t: Pick<Txn, 'direction' | 'lines'>) {
  const kind = t.direction === '入' ? '他還我' : t.direction === '出' ? '我還他' : null;
  return kind ? t.lines.filter((line) => line.kind === kind && line.person) : [];
}

// ───────────── 資料存取 ─────────────

const SEEDED_KEY = 'money.seeded';

function transactionRowValues(input: TxnInput, snap: MoneySnapshot, now: number, existing?: Txn, savedRates: DebtRates = {}): RowValues {
  const cur = txnCurrency(input, snap.accounts);
  const r = (n: number | null) => (n == null ? null : roundMoney(n, cur));
  const multiCard = (input.cardPayments?.length ?? 0) > 0;
  const toCur = input.toAccount ? txnCurrency({ account: input.toAccount, currency: null }, snap.accounts) : cur;
  const txValues: RowValues = {
    time: input.dateOnly ? null : input.time,
    date: toDateKey(input.time),
    direction: input.direction,
    account: input.account,
    amount: r(input.amount),
    paidBy: input.paidBy,
    currency: input.account ? null : input.currency && input.currency !== 'TWD' ? input.currency : null,
    toAccount: multiCard ? null : input.toAccount,
    toAmount: multiCard || input.toAmount == null ? null : roundMoney(input.toAmount, toCur),
    store: input.store,
    branch: input.branch,
    statementText: input.statementText,
    note: input.note,
    tagIds: writeTagIds(input.tagIds),
    origCurrency: input.origCurrency ?? null,
    twdAmount: input.twdAmount ?? null,
    twdStatus: input.origCurrency ? input.twdStatus ?? 'pending' : null,
    manualFxRate: input.origCurrency && input.manualFxRate === undefined && input.origCurrency === existing?.origCurrency
      ? existing?.manualFxRate ?? null : input.manualFxRate ?? null,
    rewardFor: input.rewardFor ?? null,
    ...(input.feeFor !== undefined ? { feeFor: input.feeFor } : {}),
    ...(input.recurringPeriodId !== undefined ? { recurringPeriodId: input.recurringPeriodId } : {}),
    ...(input.calendarEventId !== undefined ? { calendarEventId: input.calendarEventId } : {}),
    ...(input.vouchers !== undefined ? { vouchers: JSON.stringify(input.vouchers) } : {}),
    ...(input.voucherGenerated !== undefined ? { voucherGenerated: input.voucherGenerated } : {}),
    ...(input.installment ? { installmentGroupId: input.installment.groupId, installmentIndex: input.installment.index, installmentCount: input.installment.count,
      installmentOriginalAmount: input.installment.originalAmount ?? null, installmentCurrency: input.installment.currency ?? null } : {}),
    ...(input.investmentId !== undefined ? {
      investmentId: input.investmentId,
      investmentGenerated: input.investmentGenerated === true,
      investmentDeferred: input.investmentDeferred === true,
    } : {}),
    agreedRate: input.agreedRate ?? null,
    settles: input.debtRepayment || Object.keys(savedRates).length ? JSON.stringify({ repayment: input.debtRepayment, rates: savedRates })
      : input.settles?.length ? JSON.stringify(input.settles) : null,
    paymentCount: input.payments?.length || null,
    updatedAt: now,
  };
  // 繳哪一期：只有轉到信用卡才留
  if (multiCard) txValues.statement = null;
  else if (input.statement !== undefined) {
    const ok = input.direction === '轉帳' && snap.statements.some((s) => s.id === input.statement && s.account === input.toAccount);
    txValues.statement = ok ? input.statement : null;
  }
  return txValues;
}

function transactionLineValues(l: LineInput, i: number, cur: string, now: number): RowValues {
  return {
    kind: l.kind,
    amount: roundMoney(l.amount, cur),
    category: l.category ? normPath(l.category) : null,
    person: l.person ?? null,
    budget: l.budget ?? null,
    note: l.note ?? null,
    sort: i + 1,
    updatedAt: now,
    ...(l.expiry !== undefined ? expiryTrackingValues(l.expiry) : {}),
    ...(l.usageItemId !== undefined ? { usageItemId: l.usageItemId || null } : {}),
  };
}

/** （2026-12-22 使用者決定：明細的修改、刪除、排序以固定編號為準。） */
function transactionLineChanges(lines: LineInput[], old: Line[], transaction: string, currency: string, now: number, assignedIds?: string[], fixedIds = false) {
  const remaining = new Map(old.map((line) => [line.id, line]));
  const update: RowUpdate[] = [];
  const append: RowValues[] = [];
  lines.forEach((line, index) => {
    const values = transactionLineValues(line, index, currency, now);
    if (!line.id) {
      append.push({ ...values, transaction, id: assignedIds?.[index] ?? newId(now), createdAt: now });
      return;
    }
    const row = remaining.get(line.id);
    // 投資產生的明細自帶固定編號，後來才補上的項目直接新增。
    if (!row && fixedIds) { append.push({ ...values, transaction, id: line.id, createdAt: now }); return; }
    if (!row) throw new Error('記帳明細編號已變更或重複，請重新整理後再試');
    remaining.delete(line.id);
    update.push({ rowNumber: row.rowNumber, expectId: row.id, values,
      ...(line.expiry !== undefined || row.expiry || line.usageItemId !== undefined ? { expectRaw: {
        ...(line.expiry !== undefined || row.expiry ? { expiryGroupId: row.expiry?.groupId ?? null, expiryCount: row.expiry?.primary ? row.expiry.count ?? null : null } : {}),
        ...(line.usageItemId !== undefined ? { usageItemId: row.usageItemId ?? null } : {}) } } : {}) });
  });
  for (const row of remaining.values()) {
    update.push({ rowNumber: row.rowNumber, expectId: row.id, values: { deletedAt: now, updatedAt: now } });
  }
  return { update, append };
}

export class MoneyStore {
  /** 讀取會順便寫入（補齊），一次只跑一個 */
  private loadQueue: Promise<unknown> = Promise.resolve();
  private last: MoneySnapshot | null = null;

  constructor(
    private b: Backend,
    private via = 'money',
  ) {}

  load(now = Date.now()): Promise<MoneySnapshot> {
    const p = this.loadQueue.then(() => {
      const locks = globalThis.navigator?.locks;
      return locks ? locks.request('life-money-load', () => this.loadNow(now)) : this.loadNow(now);
    });
    this.loadQueue = p.catch(() => undefined);
    return p;
  }

  private async loadNow(now: number): Promise<MoneySnapshot> {
    const [accRows, catRows, txRows, lineRows, cardPaymentRows, paymentRows, peopleRows, orgRows, setRows, budgetRows, allocRows, depRows, stmtRows, itemRows, checkRows, sharedTags, recurringRows, recurringPeriodRows] = await Promise.all([
      this.b.read('moneyAccounts'),
      this.b.read('moneyCategories'),
      this.b.read('moneyTransactions'),
      this.b.read('moneyLines'),
      this.b.read('moneyCardPayments'),
      this.b.read('moneyPayments'),
      this.b.read('hubPeople'),
      this.b.read('hubOrganizations'),
      this.b.read('moneySettings'),
      this.b.read('moneyBudgets'),
      this.b.read('moneyBudgetAllocations'),
      this.b.read('moneyDeposits'),
      this.b.read('moneyStatements'),
      this.b.read('moneyStatementItems'),
      this.b.read('moneyBalanceChecks'),
      loadSharedTags(this.b, now),
      this.b.read('moneyRecurring'),
      this.b.read('moneyRecurringPeriods'),
    ]);
    const issues: MoneyIssue[] = [];
    const fixes = new Map<TableName, RowUpdate[]>();
    const fix = (t: TableName, u: RowUpdate) => fixes.set(t, [...(fixes.get(t) ?? []), u]);
    const issue = (table: TableName, r: TableRow, problems: string[], draft?: EntryForm) =>
      issues.push({ table, rowNumber: r.rowNumber, id: str(r.values.id), raw: r.raw, problems, ...(draft ? { draft } : {}) });
    /** 使用者在試算表新增的列：補 id */
    const ensureId = (table: TableName, r: TableRow, extra: RowValues = {}) => {
      const id = str(r.values.id);
      if (id) return id;
      const fill: RowValues = { id: newId(now), createdAt: now, updatedAt: now, ...extra };
      fix(table, { rowNumber: r.rowNumber, values: fill, expectId: '' });
      Object.assign(r.values, fill);
      return String(fill.id);
    };

    // 名單類：名稱必填、不重複
    const loadList = <T>(table: TableName, rows: TableRow[], key: string, label: string, conv: (r: TableRow) => T, extra?: (r: TableRow) => string[]) => {
      const out: T[] = [];
      const names = new Set<string>();
      for (const r of rows) {
        if (!isLive(r)) continue;
        const p = checkSimple(r, key, label, names, extra);
        if (p.length) {
          issue(table, r, p);
          continue;
        }
        const name = str(r.values[key])!;
        names.add(key === 'path' ? normPath(name) : name);
        ensureId(table, r);
        out.push(conv(r));
      }
      return out;
    };

    const accounts = loadList('moneyAccounts', accRows, 'name', '帳戶名稱', toAccount, (r) => {
      const p: string[] = [];
      if (!has(ACCOUNT_TYPES, str(r.values.type))) p.push(`類型「${str(r.values.type) ?? ''}」看不懂（請填：${ACCOUNT_TYPES.join('、')}）`);
      for (const k of ['openingDate', 'openingBalance', 'closingDay', 'dueDay', 'expiryDate']) if (r.errors.includes(k)) p.push(`${k} 格式看不懂`);
      return p;
    }).sort(bySort);
    const categories = loadList('moneyCategories', catRows, 'path', '分類', toCategory, (r) =>
      has(CATEGORY_KINDS, str(r.values.kind)) ? [] : [`kind 請填 支出 或 收入`],
    ).sort(bySort);
    const people = loadList('hubPeople', peopleRows, 'name', '人物名稱', toPerson).sort(bySort);
    const budgets = loadList('moneyBudgets', budgetRows, 'name', '預算名稱', toBudget, (r) =>
      ['ideal', 'basic', 'goal'].filter((k) => r.errors.includes(k)).map((k) => `${k} 請填數字`),
    ).sort(bySort);
    const budgetNames = new Set(budgets.map((b) => b.name));
    const allocations: Allocation[] = [];
    for (const r of allocRows) {
      if (!isLive(r)) continue;
      const p: string[] = [];
      const month = str(r.values.month);
      const kind = str(r.values.kind);
      const budget = str(r.values.budget);
      if (!month || !/^\d{4}-\d{2}$/.test(month)) p.push('month 請填 YYYY-MM（例：2026-11）');
      if (!budget) p.push('沒有填預算');
      else if (!budgetNames.has(budget)) p.push(`預算「${budget}」不在預算清單裡`);
      if (!has(ALLOC_KINDS, kind)) p.push(`kind 請填：${ALLOC_KINDS.join('、')}`);
      if (num(r.values.amount) == null) p.push('金額請填數字');
      if (kind === '期初' && !str(r.values.date)) p.push('期初請填 date（從哪一天開始算）');
      if (p.length) {
        issue('moneyBudgetAllocations', r, p);
        continue;
      }
      ensureId('moneyBudgetAllocations', r);
      allocations.push(toAllocation(r));
    }
    const orgs = loadList('hubOrganizations', orgRows, 'name', '機構名稱', toOrg).sort(bySort);

    // 交易：先讀明細，再依交易分組
    const linesByTx = new Map<string, { row: TableRow; line: Line }[]>();
    for (const r of lineRows) {
      if (!isLive(r)) continue;
      const tx = str(r.values.transaction);
      if (r.errors.includes('amount')) {
        issue('moneyLines', r, [...(tx ? [] : ['沒有填 transaction（屬於哪筆交易）']), '金額格式看不懂']);
        continue;
      }
      if (!tx) {
        issue('moneyLines', r, ['沒有填 transaction（屬於哪筆交易）']);
        issues[issues.length - 1].orphan = { group: null, line: toLine(r) };
        continue;
      }
      ensureId('moneyLines', r);
      linesByTx.set(tx, [...(linesByTx.get(tx) ?? []), { row: r, line: toLine(r) }]);
    }
    const cardPaymentsByTx = new Map<string, { row: TableRow; payment: CardPayment }[]>();
    for (const r of cardPaymentRows) {
      if (!isLive(r)) continue;
      const v = r.values;
      const tx = str(v.transaction);
      const account = str(v.account);
      const statement = str(v.statement);
      const amount = num(v.amount);
      const p: string[] = [];
      if (!tx) p.push('沒有填 transaction（銀行扣款交易）');
      const card = account ? accounts.find((a) => a.name === account) : null;
      if (!account) p.push('沒有填信用卡帳戶');
      else if (!card) p.push(`帳戶「${account}」不在帳戶清單裡`);
      else if (card.type !== '信用卡') p.push(`帳戶「${account}」不是信用卡`);
      if (!statement) p.push('沒有填 statement（帳單期別）');
      if (amount == null || !Number.isFinite(amount) || amount === 0) p.push(r.errors.includes('amount') ? '金額格式看不懂' : '金額請填非零數字');
      if (p.length) {
        issue('moneyCardPayments', r, p);
        continue;
      }
      ensureId('moneyCardPayments', r);
      cardPaymentsByTx.set(tx!, [...(cardPaymentsByTx.get(tx!) ?? []), { row: r, payment: toCardPayment(r) }]);
    }
    const paymentsByTx = new Map<string, { row: TableRow; payment: Payment }[]>();
    for (const r of paymentRows) {
      if (!isLive(r)) continue;
      const transaction = str(r.values.transaction);
      const account = str(r.values.account);
      const amount = num(r.values.amount);
      if (!transaction || !account || amount == null || amount <= 0) {
        issue('moneyPayments', r, ['付款明細須填交易、帳戶與正數金額']);
      }
      if (!transaction) continue;
      const id = ensureId('moneyPayments', r);
      const payment = { id, rowNumber: r.rowNumber, account: account ?? '', amount: amount ?? NaN, sort: num(r.values.sort) };
      paymentsByTx.set(transaction, [...(paymentsByTx.get(transaction) ?? []), { row: r, payment }]);
    }
    const refs: MoneyRefs = { accounts, categories, people };
    const txns: Txn[] = [];
    const usedTx = new Set<string>();
    // 快速輸入（2026-11-18）：試算表的交易填了 category → 自動建立明細
    const quickLines: RowValues[] = [];
    const quickClear: RowUpdate[] = [];
    for (const r of txRows) {
      if (!isLive(r)) continue;
      const time = num(r.values.time);
      const date = time == null ? str(r.values.date) : toDateKey(time);
      if (r.errors.includes('time') || !date) {
        issue('moneyTransactions', r, [r.errors.includes('time') ? '時間格式看不懂（例：2026/11/18 12:30）' : r.errors.includes('date') ? '日期格式看不懂（例：2026/11/18）' : '請填記帳日期或時間']);
        continue;
      }
      const bad = ['amount', 'toAmount', 'postedDate', 'twdAmount', 'paymentCount', 'agreedRate', 'manualFxRate'].filter((k) => r.errors.includes(k));
      if (parseAdvanceSettlements(r.values.settles) == null && !parseDebtDetails(r.values.settles)) bad.push('settles');
      if (bad.length) {
        issue('moneyTransactions', r, bad.map((k) => `${k} 格式看不懂`));
        continue;
      }
      const id = ensureId('moneyTransactions', r, { date, createdVia: str(r.values.createdVia) ?? 'sheet' });
      if (str(r.values.date) !== date && !fixes.get('moneyTransactions')?.some((u) => u.rowNumber === r.rowNumber)) {
        fix('moneyTransactions', { rowNumber: r.rowNumber, values: { date }, expectId: id });
      }
      usedTx.add(id);
      const lines = (linesByTx.get(id) ?? []).map((x) => x.line).sort(bySort);
      const cardPayments = (cardPaymentsByTx.get(id) ?? []).map((x) => x.payment).sort(bySort);
      const payments = (paymentsByTx.get(id) ?? []).map((x) => x.payment).sort(bySort);
      const t = toTxn(r, date, lines, cardPayments, payments);
      // 試算表直接填負數 = 退款（2026-11-18 使用者要求）：出 −3065 就是入 3065
      if ((t.direction === '出' || t.direction === '入') && t.amount != null && t.amount < 0) {
        t.direction = t.direction === '出' ? '入' : '出';
        t.amount = -t.amount;
      }
      const dir = str(r.values.direction);
      const quickCat = str(r.values.category) ? normPath(str(r.values.category)!) : null;
      const quickBudget = str(r.values.budget);
      if (!lines.length && quickCat && (t.direction === '出' || t.direction === '入') && t.amount != null && has(DIRECTIONS, dir)) {
        const c = categories.find((x) => x.path === quickCat);
        if (c) {
          // 支出分類：出是正、入（退款）是負；收入分類相反
          const sign = (c.kind === '支出') === (t.direction === '出') ? 1 : -1;
          quickLines.push({
            transaction: id,
            kind: c.kind,
            amount: sign * t.amount,
            category: c.path,
            budget: quickBudget && budgets.some((b) => b.name === quickBudget) ? quickBudget : null,
            sort: 1,
            id: newId(now),
            createdAt: now,
            updatedAt: now,
          });
          quickClear.push({ rowNumber: r.rowNumber, values: { category: null, budget: null, updatedAt: now }, expectId: id });
          continue;
        }
      }
      const p = dir && !has(DIRECTIONS, dir) ? [`direction「${dir}」看不懂（請填：出、入、轉帳）`] : checkTxn(t, refs, { allowNoCategory: true });
      if (r.values.vouchers && !t.vouchers) p.push('票券明細格式看不懂');
      const paymentCount = num(r.values.paymentCount);
      if (paymentCount != null && paymentCount !== payments.length) p.unshift(`付款明細應有 ${paymentCount} 筆，目前有 ${payments.length} 筆`);
      if (quickCat && !categories.some((x) => x.path === quickCat)) p.unshift(`分類「${quickCat}」不在分類清單裡（請在「🏷️ 分類」新增，或改成清單裡的名稱）`);
      if (p.length) {
        // 沒有明細：準備「在 APP 裡補完」的表單（試算表填的負數照原樣 = 退款）
        let draft: EntryForm | undefined;
        if (!lines.length && dir !== '轉帳') {
          const rawAmt = num(r.values.amount);
          draft = {
            ...emptyForm(dir === '入' ? '收入' : '支出', t.time),
            dateOnly: t.dateOnly,
            account: t.account,
            origCurrency: t.origCurrency,
            twdAmount: t.twdAmount,
            twdStatus: t.twdStatus,
            manualFxRate: t.manualFxRate,
            rewardFor: t.rewardFor,
            payments: t.payments,
            store: t.store,
            branch: t.branch,
            statementText: t.statementText,
            note: t.note,
            tagIds: t.tagIds,
            cats: [{ category: quickCat && categories.some((x) => x.path === quickCat) ? quickCat : null, amount: rawAmt, budget: quickBudget }],
          };
        }
        issue('moneyTransactions', r, p, draft);
        // 只缺分類（沒有其他問題）→ 可以整批補分類
        if (draft && !t.origCurrency && !t.payments?.length && !t.rewardFor && p.every((m) => m.startsWith('沒有分類') || m.startsWith('分類「'))) issues[issues.length - 1].needsCategory = draft.mode === '收入' ? '收入' : '支出';
        continue;
      }
      // （2026-12-30 使用者決定：舊盤點調整依交易出／入納入收支。只轉換載入的明細，編輯儲存才寫回原編號。）
      if (t.direction === '出' || t.direction === '入') {
        const kind = t.direction === '出' ? '支出' : '收入';
        t.lines = t.lines.map((line) => line.kind === '調整' ? {
          ...line, kind,
          category: categories.some((category) => category.path === line.category && category.kind === kind) ? line.category : null,
        } : line);
      }
      txns.push(t);
    }
    // 找不到交易的明細
    for (const [tx, ls] of linesByTx) {
      if (usedTx.has(tx)) continue;
      for (const { row, line } of ls) {
        issue('moneyLines', row, [`找不到交易「${tx}」`]);
        issues[issues.length - 1].orphan = { group: tx, line };
      }
    }
    for (const [tx, xs] of cardPaymentsByTx) {
      if (usedTx.has(tx)) continue;
      for (const { row } of xs) issue('moneyCardPayments', row, [`找不到銀行扣款交易「${tx}」`]);
    }
    for (const [tx, xs] of paymentsByTx) {
      if (usedTx.has(tx)) continue;
      for (const { row } of xs) issue('moneyPayments', row, [`找不到交易「${tx}」`]);
    }

    if (this.b.writeBatch) {
      const files = new Map<string, { table: TableName; update: RowUpdate[] }[]>();
      for (const [table, update] of fixes) {
        const file = TABLES[table].file;
        files.set(file, [...(files.get(file) ?? []), { table, update }]);
      }
      for (const writes of files.values()) await this.b.writeBatch(writes);
    } else for (const [table, update] of fixes) await this.b.update(table, update);
    if (quickLines.length) {
      await this.b.append('moneyLines', quickLines);
      await this.b.update('moneyTransactions', quickClear);
      return this.loadNow(now);
    }
    // 依試算表列序確認關聯。同一筆代付重複結清時，後續重複列進「需要補齊」。
    const advances = new Map(txns.filter((t) => advanceDebt(t)).map((t) => [t.id, t]));
    const claimed = new Set<string>();
    const invalidPayments = new Set<string>();
    for (const payment of txns) {
      if (!payment.settles?.length) continue;
      const problem = settlementProblem(payment.settles, payment.lines[0]?.person, txnCurrency(payment, accounts), advances, claimed);
      if (problem) {
        const row = txRows.find((r) => r.rowNumber === payment.rowNumber);
        if (row) issue('moneyTransactions', row, [problem]);
        invalidPayments.add(payment.id);
        continue;
      }
      for (const settlement of payment.settles) {
        claimed.add(settlement.transaction);
        advances.get(settlement.transaction)!.settledRate = settlement.rate;
      }
    }
    for (let i = txns.length - 1; i >= 0; i--) if (invalidPayments.has(txns[i].id)) txns.splice(i, 1);
    txns.sort((a, b) => b.time - a.time);

    // 第一次使用：放預設分類（只放一次；使用者刪光也不會再放）
    if (!categories.length && !setRows.some((r) => str(r.values.key) === SEEDED_KEY)) {
      await this.b.append(
        'moneyCategories',
        DEFAULT_CATEGORIES.map((c, i) => ({ ...c, sort: i + 1, id: newId(now), createdAt: now, updatedAt: now })),
      );
      await this.b.append('moneySettings', [{ key: SEEDED_KEY, value: 'TRUE' }]);
      return this.loadNow(now);
    }

    // 只有「食 / 三餐」沒有「食」（試算表直接新增、或舊版預設分類）→ 補上上層分類
    const have = new Set(categories.map((c) => c.path));
    const missing: RowValues[] = [];
    for (const c of categories) {
      for (const a of ancestorPaths(c.path)) {
        if (have.has(a)) continue;
        have.add(a);
        // 排在第一個子分類的位置（分類已依排序排好）
        missing.push({ path: a, kind: c.kind, sort: (c.sort ?? 0) - 0.5, id: newId(now), createdAt: now, updatedAt: now });
      }
    }
    if (missing.length) {
      await this.b.append('moneyCategories', missing);
      return this.loadNow(now);
    }

    // 店家 / 對象不在機構清單裡（試算表直接填、匯入）→ 自動加進機構
    const orgNames = new Set([...orgs.map((o) => o.name), ...orgRows.filter(isLive).map((row) => str(row.values.renameTo)).filter(Boolean)]);
    const newOrgs = [...new Set(txns.map((t) => t.store).filter((x): x is string => !!x && !orgNames.has(x)))];
    if (newOrgs.length) {
      let sort = Math.max(0, ...orgs.map((o) => o.sort ?? 0));
      await this.b.append('hubOrganizations', newOrgs.map((name) => ({ name, sort: ++sort, id: newId(now), createdAt: now, updatedAt: now })));
      return this.loadNow(now);
    }

    // 定存單
    const deposits: Deposit[] = [];
    for (const r of depRows) {
      if (!isLive(r)) continue;
      const v = r.values;
      const p: string[] = [];
      const acc = str(v.account);
      if (!acc) p.push('沒有填定存帳戶');
      else if (!accounts.some((a) => a.name === acc)) p.push(`帳戶「${acc}」不在帳戶清單裡`);
      if (!(num(v.principal)! > 0)) p.push('本金請填大於 0 的數字');
      if (!str(v.startDate)) p.push('沒有填起存日');
      if (!str(v.maturityDate)) p.push('沒有填到期日');
      for (const k of ['rate', 'startDate', 'maturityDate', 'endedDate', 'termMonths']) if (r.errors.includes(k)) p.push(`${k} 格式看不懂`);
      if (p.length) {
        issue('moneyDeposits', r, p);
        continue;
      }
      ensureId('moneyDeposits', r);
      deposits.push({
        rowNumber: r.rowNumber,
        id: String(v.id),
        account: acc!,
        principal: num(v.principal)!,
        rate: num(v.rate),
        startDate: str(v.startDate)!,
        maturityDate: str(v.maturityDate)!,
        termMonths: num(v.termMonths),
        fromAccount: str(v.fromAccount),
        endedDate: str(v.endedDate),
        note: str(v.note),
      });
    }
    deposits.sort((a, b) => Number(!!a.endedDate) - Number(!!b.endedDate) || a.maturityDate.localeCompare(b.maturityDate));

    // 帳單、帳單明細、盤點（2026-11-18 第 3 輪）
    const accNames = new Set(accounts.map((a) => a.name));
    const accProblem = (acc: string | null) => (!acc ? ['沒有填帳戶'] : accNames.has(acc) ? [] : [`帳戶「${acc}」不在帳戶清單裡`]);
    const statements: Statement[] = [];
    for (const r of stmtRows) {
      if (!isLive(r)) continue;
      const v = r.values;
      const acc = str(v.account);
      const close = str(v.closeDate);
      const p = accProblem(acc);
      if (!close) p.push(r.errors.includes('closeDate') ? 'closeDate 格式看不懂' : '沒有填結帳日');
      else if (statements.some((x) => x.account === acc && x.closeDate === close)) p.push(`${acc} ${close} 這一期重複了`);
      for (const k of ['dueDate', 'amountDue']) if (r.errors.includes(k)) p.push(`${k} 格式看不懂`);
      if (p.length) {
        issue('moneyStatements', r, p);
        continue;
      }
      ensureId('moneyStatements', r);
      statements.push({ rowNumber: r.rowNumber, id: String(v.id), account: acc!, closeDate: close!, dueDate: str(v.dueDate), amountDue: num(v.amountDue), doneAt: num(v.doneAt), note: str(v.note) });
    }
    const statementItems: StatementItem[] = [];
    for (const r of itemRows) {
      if (!isLive(r)) continue;
      const v = r.values;
      const acc = str(v.account);
      const p = accProblem(acc);
      if (!str(v.closeDate)) p.push(r.errors.includes('closeDate') ? 'closeDate 格式看不懂' : '沒有填哪一期（closeDate 結帳日）');
      if (num(v.amount) == null) p.push(r.errors.includes('amount') ? '金額格式看不懂' : '沒有填金額');
      for (const k of ['date', 'postedDate', 'origAmount']) if (r.errors.includes(k)) p.push(`${k} 格式看不懂`);
      const fxHistory = readStatementFxHistory(v.fxHistory);
      if (fxHistory == null) p.push('外幣對帳的更新紀錄格式看不懂');
      const fxKept = readStatementFxKept(v.fxKept);
      if (fxKept == null) p.push('外幣對帳的保留金額紀錄格式看不懂');
      if (p.length) {
        issue('moneyStatementItems', r, p);
        continue;
      }
      ensureId('moneyStatementItems', r);
      statementItems.push({
        rowNumber: r.rowNumber,
        id: String(v.id),
        account: acc!,
        closeDate: str(v.closeDate)!,
        date: str(v.date),
        postedDate: str(v.postedDate),
        description: str(v.description),
        amount: num(v.amount)!,
        origCurrency: str(v.origCurrency)?.toUpperCase() ?? null,
        origAmount: num(v.origAmount),
        matched: (str(v.matched) ?? '').split(/[,，\s]+/).filter(Boolean),
        ...(fxHistory?.length ? { fxHistory } : {}),
        ...(fxKept && Object.keys(fxKept).length ? { fxKept } : {}),
      });
    }
    // 試算表直接貼的帳單明細：那一期還沒有帳單 → 自動建立
    const newStmts = new Map<string, RowValues>();
    for (const it of statementItems) {
      const key = `${it.account}\u0000${it.closeDate}`;
      if (newStmts.has(key) || statements.some((x) => x.account === it.account && x.closeDate === it.closeDate)) continue;
      const acc = accounts.find((a) => a.name === it.account)!;
      newStmts.set(key, { account: it.account, closeDate: it.closeDate, dueDate: dueDateFor(acc, it.closeDate), id: newId(now), createdAt: now, updatedAt: now });
    }
    for (const [t, us] of fixes) if (t === 'moneyStatements' || t === 'moneyStatementItems') await this.b.update(t, us);
    if (newStmts.size) {
      await this.b.append('moneyStatements', [...newStmts.values()]);
      return this.loadNow(now);
    }
    statements.sort((a, b) => a.closeDate.localeCompare(b.closeDate));
    const balanceChecks: BalanceCheck[] = [];
    for (const r of checkRows) {
      if (!isLive(r)) continue;
      const v = r.values;
      const p = accProblem(str(v.account));
      if (!str(v.date)) p.push(r.errors.includes('date') ? '日期格式看不懂' : '沒有填日期');
      if (num(v.actual) == null) p.push(r.errors.includes('actual') ? '實際餘額格式看不懂' : '沒有填實際餘額');
      if (p.length) {
        issue('moneyBalanceChecks', r, p);
        continue;
      }
      ensureId('moneyBalanceChecks', r);
      balanceChecks.push({ rowNumber: r.rowNumber, id: String(v.id), account: str(v.account)!, date: str(v.date)!, actual: num(v.actual)!, bookSnapshot: num(v.bookSnapshot), note: str(v.note) });
    }
    balanceChecks.sort((a, b) => a.date.localeCompare(b.date) || a.rowNumber - b.rowNumber);
    const late = fixes.get('moneyBalanceChecks');
    if (late) await this.b.update('moneyBalanceChecks', late);

    const pending = pendingExpiryRows(txRows);
    const expirySyncIssues = pending.length ? await retryMoneyExpiry(this.b, pending) : [];
    const categoryPending = setRows.find((row) => row.values.key === 'expiry.categoriesPending' && String(row.values.value).toUpperCase() === 'TRUE');
    if (categoryPending) {
      try {
        await syncExpiryCategorySettings(this.b, categories);
        await this.b.update('moneySettings', [{ rowNumber: categoryPending.rowNumber, expectRaw: categoryPending.raw, values: { value: '' } }]);
      } catch (error) { expirySyncIssues.push(`記帳分類已儲存，效期分類尚未同步：${error instanceof Error ? error.message : String(error)}`); }
    }
    const recurringRules = recurringRows.filter(isLive).flatMap((row) => {
      const rule = readRecurringRule(row);
      if (!rule) issue('moneyRecurring', row, ['固定收支設定不完整或格式有誤']);
      return rule ? [rule] : [];
    });
    const recurringPeriods = recurringPeriodRows.filter(isLive).flatMap((row) => {
      const period = readRecurringPeriod(row);
      if (!period) issue('moneyRecurringPeriods', row, ['固定收支期別不完整或格式有誤']);
      return period ? [period] : [];
    });
    const snap: MoneySnapshot = { loadedAt: now, accounts, categories, people, orgs, sharedTags, txns, budgets, allocations, deposits, statements, statementItems, balanceChecks, settings: parseMoneySettings(setRows), issues, recurringRules, recurringPeriods,
      ...(expirySyncIssues.length ? { expirySyncIssues } : {}) };
    let voucherDataValid = !txRows.some((row) => isLive(row) && (row.values.vouchers || row.values.voucherGenerated) && issues.some((problem) => problem.table === 'moneyTransactions' && problem.rowNumber === row.rowNumber));
    if (voucherDataValid) {
      try { checkVoucherHistory(snap.txns, snap.accounts); } catch (error) {
        voucherDataValid = false;
        const row = txRows.find((r) => isLive(r) && r.values.vouchers);
        if (row) issue('moneyTransactions', row, [error instanceof Error ? error.message : String(error)]);
      }
    }
    if (voucherDataValid && await this.syncVoucherEntries(snap, now)) return this.loadNow(now);
    if (this.last && !pending.length && !expirySyncIssues.length) {
      const changedIssues = await syncChangedExpirySources(this.b, this.last, snap);
      if (changedIssues.length) snap.expirySyncIssues = changedIssues;
    }
    this.last = snap;
    return snap;
  }

  private async fresh(): Promise<MoneySnapshot> {
    return this.load();
  }

  private async syncVoucherEntries(snap: MoneySnapshot, now: number): Promise<boolean> {
    const desired = voucherGeneratedEntries(snap, toDateKey(now));
    const existing = new Map<string, Txn>();
    const duplicates: Txn[] = [];
    for (const txn of snap.txns) {
      if (!txn.voucherGenerated) continue;
      if (existing.has(txn.voucherGenerated)) duplicates.push(txn);
      else existing.set(txn.voucherGenerated, txn);
    }
    const txUpdates: RowUpdate[] = [];
    const lineUpdates: RowUpdate[] = [];
    const txAppends: RowValues[] = [];
    const lineAppends: RowValues[] = [];
    let changed = false;
    const flush = async (more = false) => {
      if (!txUpdates.length && !lineUpdates.length && !txAppends.length && !lineAppends.length) return;
      if (!this.b.writeBatch) throw new Error('資料來源不支援票券連動儲存');
      await this.b.writeBatch([{ table: 'moneyTransactions', update: txUpdates, append: txAppends }, { table: 'moneyLines', update: lineUpdates, append: lineAppends }], { atomic: true });
      txUpdates.length = lineUpdates.length = txAppends.length = lineAppends.length = 0;
      changed = true;
      if (more) await new Promise((resolve) => setTimeout(resolve, WRITE_BATCH_DELAY_MS));
    };
    const flushIfLarge = async () => {
      const rows = [...txUpdates.map((u) => u.values), ...lineUpdates.map((u) => u.values), ...txAppends, ...lineAppends];
      const cells = rows.reduce((n, row) => n + Object.keys(row).length, 0);
      if (cells >= MAX_WRITE_ITEMS / 2 || JSON.stringify(rows).length + cells * 200 >= MAX_WRITE_BODY_CHARS / 2) await flush(true);
    };
    for (const entry of desired) {
      const old = existing.get(entry.key);
      existing.delete(entry.key);
      const category = snap.categories.find((c) => c.id === entry.categoryId && c.kind === '支出')?.path ?? null;
      const input: TxnInput = { ...formToTxn({ ...emptyForm(entry.destination ? '轉帳' : '支出', startOfDay(entry.date)),
        account: entry.account.name, toAccount: entry.destination?.name ?? null, amount: entry.amount, toAmount: entry.destinationAmount ?? null,
        cats: [{ category, amount: entry.amount }], note: entry.note }), voucherGenerated: entry.key };
      const id = old?.id ?? newId(now);
      if (!old) txAppends.push({ ...transactionRowValues(input, snap, now), id, createdAt: now, createdVia: 'money' });
      else if (old.date !== entry.date || old.direction !== input.direction || old.amount !== entry.amount || old.account !== entry.account.name || old.toAccount !== (entry.destination?.name ?? null) || (old.toAmount ?? old.amount) !== (entry.destinationAmount ?? entry.amount) || old.note !== entry.note) {
        txUpdates.push({ rowNumber: old.rowNumber, expectId: old.id, values: transactionRowValues(input, snap, now, old) });
      }
      if (!entry.destination) {
        const line = old?.lines[0];
        if (!line) lineAppends.push({ ...transactionLineValues(input.lines[0], 0, entry.account.currency, now), transaction: id, id: newId(now), createdAt: now });
        else if (line.amount !== entry.amount) lineUpdates.push({ rowNumber: line.rowNumber, expectId: line.id, values: { amount: entry.amount, updatedAt: now } });
      } else if (old?.lines.length) {
        for (const line of old.lines) lineUpdates.push({ rowNumber: line.rowNumber, expectId: line.id, values: { deletedAt: now, updatedAt: now } });
      }
      await flushIfLarge();
    }
    for (const old of [...existing.values(), ...duplicates]) {
      txUpdates.push({ rowNumber: old.rowNumber, expectId: old.id, values: { deletedAt: now, updatedAt: now } });
      for (const line of old.lines) lineUpdates.push({ rowNumber: line.rowNumber, expectId: line.id, values: { deletedAt: now, updatedAt: now } });
      await flushIfLarge();
    }
    await flush();
    return changed;
  }

  private async recurringLock<T>(action: () => Promise<T>): Promise<T> {
    const locks = globalThis.navigator?.locks;
    return locks ? locks.request('life-money-recurring', action) : action();
  }

  /** （2026-12-28 使用者決定：設定只影響後續日期，保留歷史期別。） */
  async saveRecurring(input: RecurringInput, existing?: RecurringRule) {
    validateRecurring(input);
    return this.recurringLock(async () => {
      const snap = await this.fresh();
      if (existing && !latestRecurringRules(snap.recurringRules ?? []).some((rule) => rule.id === existing.id)) throw new Error('固定收支設定已變更，請重新整理');
      const now = Date.now(), today = todayKey(), id = newId(now);
      const values: RowValues = {
        id, seriesId: existing?.seriesId ?? id, effectiveDate: existing ? today : input.startDate < today ? input.startDate : today,
        name: input.name.trim(), kind: input.kind, amount: input.amount, estimated: input.estimated,
        accountId: input.accountId || null, categoryId: input.categoryId || null, budgetId: input.budgetId || null, storeId: input.storeId || null,
        cycle: input.cycle, everyDays: input.cycle === 'custom' ? input.everyDays : null,
        startDate: input.startDate, endDate: input.endDate || null, note: input.note.trim() || null, archived: input.archived,
        reminderEnabled: input.reminderEnabled === false ? false : null, reminderDays: input.reminderDays ?? null,
        createdAt: now, updatedAt: now,
      };
      await this.b.append('moneyRecurring', [values]);
      return id;
    });
  }

  private findRecurring(snap: MoneySnapshot, id: string, ruleId: string) {
    const item = recurringItems(snap).find((row) => row.id === id);
    if (!item || item.rule.id !== ruleId) throw new Error('固定收支期別已變更，請重新整理');
    return item;
  }

  private async recordRecurringPeriod(item: RecurringItem, skipped: boolean) {
    const now = Date.now();
    if (item.period) {
      if (item.period.skipped !== skipped) await this.b.update('moneyRecurringPeriods', [{ rowNumber: item.period.rowNumber, expectId: item.id, values: { skipped, updatedAt: now } }]);
    } else {
      await this.b.append('moneyRecurringPeriods', [{ id: item.id, ruleId: item.rule.id, seriesId: item.rule.seriesId,
        dueDate: item.dueDate, skipped, createdAt: now, updatedAt: now }]);
    }
  }

  async skipRecurring(id: string, ruleId: string, skipped = true) {
    return this.recurringLock(async () => {
      const item = this.findRecurring(await this.fresh(), id, ruleId);
      if (item.txn) throw new Error('此期已記帳');
      await this.recordRecurringPeriod(item, skipped);
      return true;
    });
  }

  async linkRecurring(id: string, ruleId: string, txnId: string) {
    return this.recurringLock(async () => {
      const snap = await this.fresh(), item = this.findRecurring(snap, id, ruleId);
      const txn = snap.txns.find((t) => t.id === txnId);
      if (item.txn?.id === txnId) return true;
      if (item.txn || item.status === 'skipped' || !txn || txn.recurringPeriodId || txn.direction !== (item.rule.kind === '支出' ? '出' : '入') ||
        !txn.lines.some((line) => line.kind === item.rule.kind)) throw new Error('請選擇尚未連結且收支類型相符的記帳');
      await this.recordRecurringPeriod(item, false);
      await this.b.update('moneyTransactions', [{ rowNumber: txn.rowNumber, expectId: txn.id, values: { recurringPeriodId: id, updatedAt: Date.now() } }]);
      return true;
    });
  }

  async saveRecurringTxn(input: TxnInput, id: string, ruleId: string) {
    return this.recurringLock(async () => {
      const snap = await this.fresh(), item = this.findRecurring(snap, id, ruleId);
      // 若上次已成功寫入但畫面還沒更新，重試沿用原交易。
      if (item.txn) return item.txn.id;
      if (item.status === 'skipped' || input.direction !== (item.rule.kind === '支出' ? '出' : '入') || !input.account ||
        !input.lines.some((line) => line.kind === item.rule.kind) || input.cardPayments?.length || input.debtRepayment) throw new Error('請確認固定收支的帳戶、收支類型及期別');
      if (!this.b.writeBatch) throw new Error('資料來源不支援一次儲存固定收支記帳');
      const problems = checkTxn(input, { ...snap, statements: snap.statements }, { allowNoCategory: true });
      if (problems.length) throw new Error(problems.join('；'));
      // 期別先保留，即使後續儲存失敗或交易被刪除，仍可在清單重新處理。
      await this.recordRecurringPeriod(item, false);
      return this.saveTxnWithSnapshot({ ...input, recurringPeriodId: id }, snap);
    });
  }

  /** 來源已原子寫入。效期失敗時保留命令，下一次載入會重試並顯示訊息。 */
  private async finishExpiry(expiry: ExpiryMoneyPlan | null, id: string, rowNumber?: number) {
    if (!expiry) return;
    this.last = null; // 已有明確同步命令，下一次載入不再用快照差異重複同步。
    markExpiryPending();
    try {
      const pending = rowNumber == null ? pendingExpiryRows(await this.b.read('moneyTransactions')).filter((row) => row.id === id) :
        [{ id, rowNumber, pending: expiry.pending }];
      await retryMoneyExpiry(this.b, pending);
    } catch { /* 來源已儲存；保留待同步命令供下一次載入處理 */ }
  }

  /** 重新以最新餘額計算並提交。付款、結清關聯與約定匯率在同一批保存。 */
  async saveDebtRepayment(form: EntryForm, existing?: Txn, preview?: TxnInput) {
    const save = async () => {
      const snap = await this.fresh();
      const input = repaymentInput(form, snap, existing?.id);
      if (!input?.debtRepayment) throw new Error('請勾選要結清的欠款');
      if (preview && (input.amount !== preview.amount || input.direction !== preview.direction ||
        JSON.stringify(input.debtRepayment) !== JSON.stringify(preview.debtRepayment))) {
        throw new Error('這些欠款的金額或匯率已更新，請重新確認還款明細');
      }
      return this.saveTxnWithSnapshot(input, snap, existing);
    };
    return globalThis.navigator?.locks ? globalThis.navigator.locks.request('life-money-debt-repayment', save) : save();
  }

  // ── 交易 ──

  /** 新增或修改一筆交易（含明細）。修改時按明細編號更新，移除的明細標記刪除。 */
  async saveTxn(input: TxnInput, existing?: Txn, investmentTransactionId?: string): Promise<string> {
    const save = async () => this.saveTxnWithSnapshot(input, await this.fresh(), existing, investmentTransactionId);
    const locks = globalThis.navigator?.locks;
    if (locks && (input.vouchers || existing?.vouchers)) return locks.request('life-money-voucher-mutation', save);
    return locks && (input.cardPayments?.length || existing?.cardPayments.length) ? locks.request('life-money-card-payment', save) : save();
  }

  /** 將原交易及各期明細一次保存，避免重試或中途失敗造成重複入帳。 */
  async convertToInstallments(input: TxnInput, count: number, existing: Txn, fee?: TxnInput): Promise<string> {
    const convert = async () => {
      const snap = await this.fresh();
      const current = snap.txns.find((txn) => txn.id === existing.id);
      if (!current) throw new Error('找不到原記帳，請重新整理');
      const issue = installmentConversionIssue(current, snap);
      if (issue) throw new Error(issue);
      if (JSON.stringify(current) !== JSON.stringify(existing)) throw new Error('原交易已變更，請重新整理後再試');
      if (input.direction !== '出' || !input.account || !input.amount || input.origCurrency || input.payments?.length || input.paidBy ||
        input.investmentId || input.investmentGenerated || input.debtRepayment || input.settles?.length ||
        input.lines.some((line) => line.kind !== '支出' && line.kind !== '收入')) throw new Error('分期請使用一般單一帳戶支出');
      if (!this.b.writeBatch) throw new Error('資料來源不支援一次儲存全部分期');
      const periods = installmentTxns(input, count, snap.accounts, current.id);
      const first = periods[0];
      const next = periods.slice(1);
      const additional = fee ? [...next, { ...fee, feeFor: current.id }] : next;
      for (const period of [first, ...additional]) {
        const problems = checkTxn(period, { ...snap, statements: snap.statements }, { allowNoCategory: true });
        if (problems.length) throw new Error(`分期明細：${problems.join('；')}`);
        validateVouchers(period, snap);
      }
      if (input.store && !snap.orgs.some((org) => org.name === input.store)) await this.addOrg(input.store);
      const now = Date.now();
      const firstCurrency = txnCurrency(first, snap.accounts);
      const transactions: RowValues[] = [];
      const lines: RowValues[] = [];
      const firstIds = first.lines.map((line) => line.id ?? newId(now));
      const entries = additional.map((period) => ({ id: newId(now), input: period, lineIds: period.lines.map(() => newId(now)) }));
      const expiry = await planMoneyExpiry(this.b, snap, [current], [{ id: current.id, input: first, lineIds: firstIds, existing: current }, ...entries]);
      const firstChanges = transactionLineChanges(first.lines, current.lines, current.id, firstCurrency, now, firstIds);
      lines.push(...firstChanges.append);
      for (const { id, input: period, lineIds } of entries) {
        transactions.push({ ...transactionRowValues(period, snap, now), id, createdVia: this.via, createdAt: now });
        const currency = txnCurrency(period, snap.accounts);
        lines.push(...period.lines.map((line, index) => ({ ...transactionLineValues(line, index, currency, now), transaction: id, id: lineIds[index], createdAt: now })));
      }
      await this.b.writeBatch([
        { table: 'moneyTransactions', update: [{ rowNumber: current.rowNumber, expectId: current.id,
          values: { ...transactionRowValues(first, snap, now, current), postedDate: null, ...(expiry ? { expiryPending: expiry.pending } : {}) } }], append: transactions },
        { table: 'moneyLines', update: [...firstChanges.update, ...(expiry?.otherUpdates ?? [])], append: lines },
      ], { atomic: true });
      await this.finishExpiry(expiry, current.id, current.rowNumber);
      return current.id;
    };
    return globalThis.navigator?.locks ? globalThis.navigator.locks.request(`life-money-installments-${existing.id}`, convert) : convert();
  }

  /** 新分期一起寫入，各期共用群組，效期／使用追蹤明細沿用原連動。 */
  async saveExpiryInstallments(parts: TxnInput[], fee?: TxnInput): Promise<string> {
    const group = parts[0]?.installment?.groupId;
    const save = () => this.saveInstallmentsNow(parts, fee);
    return group && globalThis.navigator?.locks ? globalThis.navigator.locks.request(`life-money-installments-${group}`, save) : save();
  }

  private async saveInstallmentsNow(parts: TxnInput[], fee?: TxnInput): Promise<string> {
    if (!this.b.writeBatch || parts.length < 2) throw new Error('資料來源不支援一次儲存分期');
    const snap = await this.fresh(), now = Date.now();
    const group = parts[0].installment?.groupId;
    if (group) {
      if (parts.some((part, index) => part.installment?.groupId !== group || part.installment.index !== index + 1 || part.installment.count !== parts.length)) throw new Error('分期期別資料不完整');
      const existing = snap.txns.filter((txn) => txn.installment?.groupId === group);
      if (existing.length) {
        const lineKey = (line: LineInput) => JSON.stringify([line.kind, line.amount, line.category ?? null, line.budget ?? null, line.person ?? null, line.note ?? null]);
        const matches = existing.length === parts.length && parts.every((part) => existing.some((txn) => txn.installment?.index === part.installment?.index && txn.date === toDateKey(part.time) && txn.amount === part.amount && txn.account === part.account && txn.note === part.note && txn.store === part.store && txn.branch === part.branch && txn.lines.map(lineKey).join('|') === part.lines.map(lineKey).join('|')));
        if (!matches) throw new Error('這組分期已儲存，請先到分期查詢確認');
        return existing.find((txn) => txn.installment?.index === 1)!.id;
      }
    }
    const firstId = newId(now);
    const inputs = fee ? [...parts, { ...fee, feeFor: firstId }] : parts;
    for (const input of inputs) {
      const errors = checkTxn(input, snap, { allowNoCategory: true });
      if (errors.length) throw new Error(errors.join('；'));
      validateVouchers(input, snap);
    }
    for (const store of new Set(inputs.map((part) => part.store).filter((name): name is string => !!name))) {
      if (!snap.orgs.some((item) => item.name === store)) await this.addOrg(store);
    }
    const entries = inputs.map((input, index) => ({ id: index === 0 ? firstId : newId(now), input: { ...input, lines: input.lines.map((line) => ({ ...line })) }, lineIds: input.lines.map(() => newId(now)) }));
    const expiry = await planMoneyExpiry(this.b, snap, [], entries);
    await this.b.writeBatch([{ table: 'moneyTransactions', append: entries.map(({ id, input }, index) => ({ ...transactionRowValues(input, snap, now),
      id, createdVia: this.via, createdAt: now, ...(index === 0 && expiry ? { expiryPending: expiry.pending } : {}) })) },
    { table: 'moneyLines', update: expiry?.otherUpdates, append: entries.flatMap(({ id, input, lineIds }) => input.lines.map((line, index) => ({
      ...transactionLineValues(line, index, txnCurrency(input, snap.accounts), now), transaction: id, id: lineIds[index], createdAt: now,
    }))) }], { atomic: true });
    await this.finishExpiry(expiry, entries[0].id);
    return entries[0].id;
  }

  private async saveTxnWithSnapshot(input: TxnInput, snap: MoneySnapshot, existing?: Txn, investmentTransactionId?: string): Promise<string> {
    if (investmentTransactionId) {
      existing = snap.txns.find((t) => t.id === investmentTransactionId);
      if (existing && (existing.investmentId !== input.investmentId || !existing.investmentGenerated)) throw new Error('這筆記帳已連到其他投資紀錄');
    }
    const p = checkTxn(input, { ...snap, statements: snap.statements }, { allowNoCategory: true });
    if (p.length) throw new Error(p.join('；'));
    if (existing?.voucherGenerated) throw new Error('請修改原票券交易，系統會重新計算這筆紀錄');
    if (!input.vouchers && existing?.vouchers) input = { ...input, vouchers: existing.vouchers };
    if (input.vouchers) input = { ...input, vouchers: { ...input.vouchers, allocations: input.vouchers.allocations.map((a) => a.remainder === '作廢' && a.categoryId === undefined ? { ...a, categoryId: snap.settings.voucherLossCategoryId } : a) } };
    validateVouchers(input, snap, existing);
    const credits = (input.cardPayments ?? []).filter((payment) => (payment.amount ?? 0) < 0);
    if (credits.length) {
      const otherTxns = snap.txns.filter((t) => t.id !== existing?.id);
      for (const payment of credits) {
        const stmt = snap.statements.find((s) => s.id === payment.statement)!;
        const remaining = statementPaymentRemaining(stmt, otherTxns);
        if (remaining == null || payment.amount! < remaining - 0.005) throw new Error('負數帳單可抵扣金額已變更，請重新確認');
      }
    }
    const linked = settlementsByAdvance(snap.txns, existing?.id);
    const current = existing && snap.txns.find((t) => t.id === existing?.id);
    if (current && existing && (current.lines.length !== existing.lines.length ||
      current.lines.some((line) => !existing!.lines.some((old) => old.id === line.id)))) {
      throw new Error('記帳明細已變更，請重新整理後再試');
    }
    if (current && existing && current.lines.some((line) => JSON.stringify(line.expiry) !== JSON.stringify(existing?.lines.find((prior) => prior.id === line.id)?.expiry))) {
      throw new Error('效期追蹤設定已變更，請重新整理後再試');
    }
    if (existing?.vouchers && !current) throw new Error('原票券交易已變更，請重新整理');
    if (current && existing && JSON.stringify(current.vouchers) !== JSON.stringify(existing.vouchers)) throw new Error('票券明細已變更，請重新整理後再試');
    if (current && existing && current.lines.some((line) => (line.usageItemId ?? null) !== (existing?.lines.find((prior) => prior.id === line.id)?.usageItemId ?? null))) {
      throw new Error('使用追蹤設定已變更，請重新整理後再試');
    }
    if (current) existing = current;
    if (input.debtRepayment && existing && !current) throw new Error('這筆記帳已變更，請重新整理');
    if (current?.debtRepayment && !input.debtRepayment) throw new Error('請保留結清明細，或刪除這筆還款來取消結清');
    const inputById = new Map(input.lines.filter((line) => line.id).map((line) => [line.id!, line]));
    const allocated = debtAllocatedAmounts(snap.txns, existing?.id);
    if (current && txnDebtLines(current).some((line) => allocated.has(line.id))) {
      const sameCurrency = txnCurrency(input, snap.accounts) === txnCurrency(current, snap.accounts);
      const sameDebts = current.lines.every((line) => {
        const next = inputById.get(line.id);
        return !allocated.has(line.id) || (next && line.kind === next.kind && line.person === next.person && line.amount === next.amount);
      });
      if (!sameCurrency || !sameDebts) throw new Error('這筆欠款已有還款，請先調整相關還款再修改人物、幣別或欠款金額');
    }
    const sameCurrency = current && txnCurrency(input, snap.accounts) === txnCurrency(current, snap.accounts);
    const savedRates = sameCurrency && current?.debtRates ? Object.fromEntries(current.lines.flatMap((line) => {
      const next = inputById.get(line.id);
      const rates = current.debtRates?.[line.id];
      return rates && next && next.kind === line.kind && next.person === line.person ? [[line.id, rates]] : [];
    })) : {};
    const originals = new Map<string, { txn: Txn; rates: DebtRates }>();
    if (input.debtRepayment) {
      if (!this.b.writeBatch) throw new Error('資料來源不支援一次儲存結清明細');
      const person = input.lines.find((line) => line.person)?.person;
      const open = new Map(openRepaymentDebts(snap, person ?? '', existing?.id).map((debt) => [debt.line.id, debt]));
      for (const allocation of input.debtRepayment.allocations) {
        const debt = open.get(allocation.line);
        if (!debt || debt.txn.id !== allocation.transaction || debt.currency !== allocation.originalCurrency ||
          allocation.originalAmount > debt.remaining) throw new Error('所選欠款已變更，請重新確認');
        if (!allocation.updateRate || !validAgreedRate(allocation.rate) || debt.currency === input.debtRepayment.currency) continue;
        if (!originals.has(debt.txn.id)) originals.set(debt.txn.id, { txn: debt.txn, rates: { ...debt.txn.debtRates } });
        const { rates } = originals.get(debt.txn.id)!;
        const currency = input.debtRepayment.currency;
        rates[debt.line.id] = { ...rates[debt.line.id], [currency]: allocation.rate };
      }
    }
    if (current && linked.has(current.id)) {
      const prior = advanceDebt(current)!;
      const next = input.lines.find((x) => x.kind === '我欠他' && x.person === input.paidBy);
      if (input.paidBy !== current.paidBy || input.currency !== current.currency || next?.amount !== prior.amount || (input.agreedRate ?? null) !== (current.agreedRate ?? null)) {
        throw new Error('這筆代付已結清，請先修改或刪除對應的還款，再調整代付人、金額或匯率');
      }
    }
    if (input.settles?.length) {
      const byId = new Map(snap.txns.map((t) => [t.id, t]));
      if (input.settles.some((item) => byId.get(item.transaction)?.lines.some((line) => allocated.has(line.id)))) {
        throw new Error('選取的代付已有還款紀錄，請重新確認');
      }
      const problem = settlementProblem(input.settles, input.lines[0]?.person, txnCurrency(input, snap.accounts), byId, new Set(linked.keys()));
      if (problem) throw new Error(problem);
    }
    if (input.rewardFor && input.rewardFor !== existing?.rewardFor && !snap.txns.some((t) => t.id === input.rewardFor && t.id !== existing?.id && t.lines.some((l) => l.kind === '支出' && l.amount > 0))) {
      throw new Error('找不到這筆回饋對應的原消費');
    }
    if (input.store && !snap.orgs.some((o) => o.name === input.store)) await this.addOrg(input.store);
    const now = Date.now();
    const cur = txnCurrency(input, snap.accounts);
    const saveId = investmentTransactionId ?? existing?.id ?? newId(now);
    const assignedIds = input.lines.map((line) => line.id ?? newId(now));
    // 改成收入、轉帳或退款的明細不再算進使用追蹤的成本。
    input = { ...input, lines: input.lines.map((line) => ({ ...line,
      ...((line.usageItemId || existing?.lines.find((old) => old.id === line.id)?.usageItemId) && !expiryEligible(input, line) ? { usageItemId: null } : {}) })) };
    const expiry = await planMoneyExpiry(this.b, snap, existing ? [existing] : [], [{ id: saveId, input, lineIds: assignedIds, existing }]);
    if (expiry && !this.b.writeBatch) throw new Error('資料來源不支援一次儲存效期連動');
    const txValues = transactionRowValues(input, snap, now, existing, savedRates);
    if (expiry) txValues.expiryPending = expiry.pending;
    const lineValues = (line: LineInput, i: number) => transactionLineValues(line, i, cur, now);
    const lineChanges = existing ? transactionLineChanges(input.lines, existing.lines, existing.id, cur, now, assignedIds, !!investmentTransactionId) : null;
    const paymentValues = (x: CardPaymentInput, i: number): RowValues => ({
      account: x.account,
      statement: x.statement,
      amount: roundMoney(x.amount!, cur),
      sort: i + 1,
      updatedAt: now,
    });
    const payments = input.cardPayments ?? [];
    const funding = input.payments ?? [];
    const fundingValues = (x: PaymentInput, i: number): RowValues => ({ account: x.account, amount: x.amount, sort: i + 1, updatedAt: now });
    const appendFunding = (id: string, start: number) => funding.slice(start).map((x, i) => ({ ...fundingValues(x, start + i), transaction: id, id: newId(now), createdAt: now }));

    if ((investmentTransactionId || input.debtRepayment || (expiry && !existing) || (input.recurringPeriodId && !existing) || (input.vouchers && !payments.length)) && this.b.writeBatch) {
      // （2026-11-27 使用者決定：同步重試使用同一個記帳編號，不重複入帳。）
      const id = saveId;
      const oldFunding = existing?.payments ?? [];
      await this.b.writeBatch([
        { table: 'moneyTransactions', append: existing ? undefined : [{ ...txValues, id, createdVia: this.via, createdAt: now }],
          update: [...(existing ? [{ rowNumber: existing.rowNumber, expectId: id, values: txValues }] : []),
            ...[...originals.values()].map(({ txn, rates }) => ({
              rowNumber: txn.rowNumber, expectId: txn.id,
              values: { settles: JSON.stringify({ repayment: txn.debtRepayment, rates }), updatedAt: now },
            }))] },
        { table: 'moneyLines', update: [...(lineChanges?.update ?? []), ...(expiry?.otherUpdates ?? [])],
          append: lineChanges?.append ?? input.lines.map((l, i) => ({ ...lineValues(l, i), transaction: id, id: assignedIds[i], createdAt: now })) },
        { table: 'moneyPayments', update: oldFunding.map((row, i) => ({
          rowNumber: row.rowNumber, expectId: row.id,
          values: funding[i] ? fundingValues(funding[i], i) : { deletedAt: now, updatedAt: now },
        })), append: appendFunding(id, oldFunding.length) },
      ], { atomic: true });
      await this.finishExpiry(expiry, id, existing?.rowNumber);
      return id;
    }
    if (!existing && payments.length && this.b.writeBatch) {
      await this.b.writeBatch([
        { table: 'moneyTransactions', append: [{ ...txValues, id: saveId, createdVia: this.via, createdAt: now }] },
        { table: 'moneyLines', append: input.lines.map((line, i) => ({ ...lineValues(line, i), transaction: saveId, id: assignedIds[i], createdAt: now })) },
        { table: 'moneyCardPayments', append: payments.map((x, i) => ({ ...paymentValues(x, i), transaction: saveId, id: newId(now), createdAt: now })) },
      ], { atomic: true });
      return saveId;
    }
    if (!existing) {
      const id = saveId;
      await this.b.append('moneyTransactions', [{ ...txValues, id, createdVia: this.via, createdAt: now }]);
      if (input.lines.length) {
        await this.b.append(
          'moneyLines',
          input.lines.map((l, i) => ({ ...lineValues(l, i), transaction: id, id: assignedIds[i], createdAt: now })),
        );
      }
      if (payments.length) {
        await this.b.append(
          'moneyCardPayments',
          payments.map((x, i) => ({ ...paymentValues(x, i), transaction: id, id: newId(now), createdAt: now })),
        );
      }
      if (funding.length) await this.b.append('moneyPayments', appendFunding(id, 0));
      return id;
    }
    // 「需要補齊」會用舊交易列組成暫時 existing；它沒有完整的巢狀資料。
    const oldPayments = existing.cardPayments ?? [];
    const paymentUpdates: RowUpdate[] = [];
    const paymentAppends: RowValues[] = [];
    payments.forEach((x, i) => {
      const old = oldPayments[i];
      if (old) paymentUpdates.push({ rowNumber: old.rowNumber, values: paymentValues(x, i), expectId: old.id });
      else paymentAppends.push({ ...paymentValues(x, i), transaction: existing.id, id: newId(now), createdAt: now });
    });
    for (const old of oldPayments.slice(payments.length)) paymentUpdates.push({ rowNumber: old.rowNumber, values: { deletedAt: now, updatedAt: now }, expectId: old.id });
    const oldFunding = existing.payments ?? [];
    const fundingUpdates = oldFunding.map((x, i) => ({
      rowNumber: x.rowNumber,
      values: i < funding.length ? fundingValues(funding[i], i) : { deletedAt: now, updatedAt: now },
      expectId: x.id,
    }));
    const writes: TableWrite[] = [
      { table: 'moneyTransactions', update: [{ rowNumber: existing.rowNumber, values: txValues, expectId: existing.id }] },
      { table: 'moneyLines', update: [...lineChanges!.update, ...(expiry?.otherUpdates ?? [])], append: lineChanges!.append },
      { table: 'moneyCardPayments', update: paymentUpdates, append: paymentAppends },
      { table: 'moneyPayments', update: fundingUpdates, append: appendFunding(existing.id, oldFunding.length) },
    ];
    if (this.b.writeBatch) await this.b.writeBatch(writes, { atomic: true });
    else for (const write of writes) {
      if (write.update?.length) await this.b.update(write.table, write.update);
      if (write.append?.length) await this.b.append(write.table, write.append);
    }
    await this.finishExpiry(expiry, existing.id, existing.rowNumber);
    return existing.id;
  }

  /** 重複行程整批改期或分段後，連到各次的花費改用新編號（合併成一次寫入）。 */
  async moveCalendarLinks(shift: RecurrenceShift) {
    const updates: RowUpdate[] = [];
    for (const row of await this.b.read('moneyTransactions')) {
      const id = str(row.values.id);
      const next = id && row.values.deletedAt == null ? shiftExpenseKey(str(row.values.calendarEventId), shift) : null;
      if (next) updates.push({ rowNumber: row.rowNumber, expectId: id!, values: { calendarEventId: next, updatedAt: Date.now() } });
    }
    if (updates.length) await this.b.update('moneyTransactions', updates);
    return updates.length;
  }

  async setInvestmentLink(txnId: string, investmentId: string | null, expectedId?: string | null) {
    const txn = (await this.fresh()).txns.find((t) => t.id === txnId);
    if (!txn || txn.investmentGenerated || (expectedId !== undefined
      ? (txn.investmentId ?? null) !== expectedId
      : investmentId && txn.investmentId && txn.investmentId !== investmentId)) {
      throw new Error('找不到可連結的記帳交易，或該筆已連到其他投資紀錄');
    }
    await this.b.update('moneyTransactions', [{
      rowNumber: txn.rowNumber, expectId: txn.id, values: { investmentId, updatedAt: Date.now() },
    }]);
  }

  async ensureInvestmentCategories(paths: { path: string; kind: CategoryKind; invested: boolean }[]) {
    const snap = await this.fresh();
    const now = Date.now();
    let sort = Math.max(0, ...snap.categories.map((c) => c.sort ?? 0));
    const values: RowValues[] = [];
    const known = new Set(snap.categories.map((category) => category.path));
    for (const { path, kind, invested } of paths) {
      const names = normPath(path).split(' / ');
      for (let i = 1; i <= names.length; i++) {
        const prefix = names.slice(0, i).join(' / ');
        if (known.has(prefix)) continue;
        known.add(prefix);
        values.push({ path: prefix, kind, isInvest: invested && i === names.length, sort: ++sort, id: newId(now), createdAt: now, updatedAt: now });
      }
    }
    if (values.length) await this.b.append('moneyCategories', values);
  }

  /** 刪除只做標記（交易和明細一起） */
  async deleteTxn(t: Txn) {
    const locks = globalThis.navigator?.locks;
    const remove = () => this.deleteTxnNow(t);
    return locks && t.vouchers ? locks.request('life-money-voucher-mutation', remove) : remove();
  }

  private async deleteTxnNow(t: Txn) {
    if (t.voucherGenerated) throw new Error('請修改原票券交易，系統會重新計算這筆紀錄');
    if (t.vouchers) {
      const snap = await this.fresh();
      checkVoucherHistory(snap.txns.filter((txn) => txn.id !== t.id), snap.accounts);
    }
    if (txnDebtLines(t).length) {
      const { txns } = await this.fresh();
      const allocated = debtAllocatedAmounts(txns);
      if (settlementsByAdvance(txns).has(t.id) || txnDebtLines(t).some((line) => allocated.has(line.id))) {
        throw new Error('請先取消還款中的這筆結清，再刪除欠款紀錄');
      }
    }
    const now = Date.now();
    if (t.lines.some((line) => line.expiry)) {
      if (!this.b.writeBatch) throw new Error('資料來源不支援效期同步');
      const snap = await this.fresh();
      const current = snap.txns.find((txn) => txn.id === t.id);
      if (!current) throw new Error('找不到原交易，請重新整理');
      const expiry = await planMoneyExpiry(this.b, snap, [current], []);
      const deleted = (rows: RowRef[]) => rows.map((row) => ({ rowNumber: row.rowNumber, expectId: row.id, values: { deletedAt: now, updatedAt: now } }));
      await this.b.writeBatch([{ table: 'moneyTransactions', update: [{ rowNumber: current.rowNumber, expectId: current.id,
        values: { deletedAt: now, updatedAt: now, ...(expiry ? { expiryPending: expiry.pending } : {}) } }] },
        { table: 'moneyLines', update: [...deleted(current.lines), ...(expiry?.otherUpdates ?? [])] },
        { table: 'moneyPayments', update: deleted(current.payments ?? []) }, { table: 'moneyCardPayments', update: deleted(current.cardPayments) }], { atomic: true });
      await this.finishExpiry(expiry, current.id, current.rowNumber);
      return;
    }
    if (t.debtRepayment && this.b.writeBatch) {
      await this.b.writeBatch([
        { table: 'moneyTransactions', update: [{ rowNumber: t.rowNumber, expectId: t.id, values: { deletedAt: now, updatedAt: now } }] },
        { table: 'moneyLines', update: t.lines.map((line) => ({
          rowNumber: line.rowNumber, expectId: line.id, values: { deletedAt: now, updatedAt: now },
        })) },
      ]);
      return;
    }
    await this.b.update('moneyTransactions', [{ rowNumber: t.rowNumber, values: { deletedAt: now, updatedAt: now }, expectId: t.id }]);
    if (t.payments?.length) await this.b.update('moneyPayments', t.payments.map((x) => ({ rowNumber: x.rowNumber, values: { deletedAt: now, updatedAt: now }, expectId: x.id })));
    if (t.lines.length) {
      await this.b.update(
        'moneyLines',
        t.lines.map((l) => ({ rowNumber: l.rowNumber, values: { deletedAt: now, updatedAt: now }, expectId: l.id })),
      );
    }
    if (t.cardPayments.length) {
      await this.b.update(
        'moneyCardPayments',
        t.cardPayments.map((x) => ({ rowNumber: x.rowNumber, values: { deletedAt: now, updatedAt: now }, expectId: x.id })),
      );
    }
  }

  // ── 帳戶 ──

  async saveAccount(input: Omit<Account, 'rowNumber' | 'id' | 'sort' | 'last4'> & { sort?: number | null; last4?: string | null }, existing?: Account) {
    const snap = await this.fresh();
    const name = input.name.trim();
    if (!name) throw new Error('請填帳戶名稱');
    if (snap.accounts.some((a) => a.name === name && a.id !== existing?.id)) throw new Error(`已經有「${name}」這個帳戶`);
    if (!has(ACCOUNT_TYPES, input.type)) throw new Error('請選帳戶類型');
    if (existing && existing.type !== input.type && snap.txns.some((t) => t.vouchers?.receipts.some((v) => v.accountId === existing.id) || t.vouchers?.allocations.some((a) => a.destinationId === existing.id))) throw new Error('這個帳戶已有票券紀錄，請先處理相關記帳');
    const currency = (input.currency.trim() || 'TWD').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error('幣別請填 3 個英文字母（例：TWD、USD、JPY）');
    if (existing && existing.currency !== currency && snap.txns.some((t) => t.account === existing.name || t.toAccount === existing.name || t.cardPayments.some((x) => x.account === existing.name) || t.payments?.some((x) => x.account === existing.name))) {
      throw new Error('這個帳戶已經有紀錄，不能改幣別');
    }
    if ((input.openingDate == null) !== (input.openingBalance == null)) throw new Error('期初餘額的日期和金額要一起填（或都不填）');
    if (input.last4 && !/^\d{1,8}$/.test(input.last4.trim())) throw new Error('後幾碼請填數字（例：5009）');
    for (const [k, label] of [
      ['closingDay', '結帳日'],
      ['dueDay', '繳款日'],
    ] as const) {
      const d = input[k];
      if (d != null && (!Number.isInteger(d) || d < 1 || d > 31)) throw new Error(`${label}請填 1–31`);
    }
    // 沒有傳入這個欄位時保留原本的設定
    const autoPayAccount = input.type === '信用卡' ? (input.autoPayAccount === undefined ? existing?.autoPayAccount : input.autoPayAccount)?.trim() || null : null;
    if (autoPayAccount) {
      const bank = snap.accounts.find((a) => a.name === autoPayAccount);
      if (!bank || bank.type !== '銀行') throw new Error(`自動扣款帳戶「${autoPayAccount}」不是銀行帳戶，請重新選擇`);
      if (bank.currency !== currency) throw new Error('自動扣款帳戶的幣別要和信用卡相同');
    }
    if (existing?.type === '銀行' && (input.type !== '銀行' || currency !== existing.currency)) {
      const card = snap.accounts.find((a) => a.type === '信用卡' && a.autoPayAccount === existing.name);
      if (card) throw new Error(`這是「${card.name}」的自動扣款帳戶，請先到該信用卡更換，再改類型或幣別`);
    }
    const org = input.org?.trim() || null;
    if (org && !snap.orgs.some((o) => o.name === org)) await this.addOrg(org, input.type === '電子支付' ? '電子支付' : '銀行');
    const now = Date.now();
    const values: RowValues = {
      name,
      type: input.type,
      currency: currency === 'TWD' ? null : currency,
      org,
      last4: input.last4?.trim() || null,
      openingDate: input.openingDate,
      openingBalance: input.openingBalance == null ? null : roundMoney(input.openingBalance, currency),
      closingDay: input.type === '信用卡' ? input.closingDay : null,
      dueDay: input.type === '信用卡' ? input.dueDay : null,
      fxFeeRate: input.type === '信用卡' ? input.fxFeeRate : null,
      expiryDate: input.expiryDate,
      monthlyCheck: input.monthlyCheck ? null : false,
      // （使用者決定：新銀行／信用卡帳戶預設列入，舊帳戶由使用者自行勾選。）
      monthlyReconcile: isMonthlyReconcileAccount(input) && (input.monthlyReconcile ?? (existing ? existing.monthlyReconcile : true)) ? true : null,
      autoPayAccount,
      archived: input.archived || null,
      note: input.note?.trim() || null,
      updatedAt: now,
    };
    if (!existing) {
      const sort = Math.max(0, ...snap.accounts.map((a) => a.sort ?? 0)) + 1;
      await this.b.append('moneyAccounts', [{ ...values, sort, id: newId(now), createdAt: now }]);
      return;
    }
    await this.b.update('moneyAccounts', [{ rowNumber: existing.rowNumber, values, expectId: existing.id }]);
    if (name !== existing.name) await this.renameInTxns(snap, 'account', existing.name, name);
  }

  /** 改名：交易裡用到的一起改 */
  private async renameInTxns(snap: MoneySnapshot, what: 'account' | 'person' | 'category', from: string, to: string) {
    const now = Date.now();
    if (what === 'account') {
      const us: RowUpdate[] = [];
      for (const t of snap.txns) {
        const v: RowValues = {};
        if (t.account === from) v.account = to;
        if (t.toAccount === from) v.toAccount = to;
        if (Object.keys(v).length) us.push({ rowNumber: t.rowNumber, values: { ...v, updatedAt: now }, expectId: t.id });
      }
      if (us.length) await this.b.update('moneyTransactions', us);
      const cards = snap.accounts.filter((a) => a.autoPayAccount === from).map((a) => ({ rowNumber: a.rowNumber, values: { autoPayAccount: to, updatedAt: now }, expectId: a.id }));
      if (cards.length) await this.b.update('moneyAccounts', cards);
      // 帳單、帳單明細、盤點、定存單也一起改
      const rename = async (table: TableName, list: { rowNumber: number; id: string; account: string }[]) => {
        const xs = list.filter((x) => x.account === from).map((x) => ({ rowNumber: x.rowNumber, values: { account: to, updatedAt: now }, expectId: x.id }));
        if (xs.length) await this.b.update(table, xs);
      };
      await rename('moneyStatements', snap.statements);
      await rename('moneyStatementItems', snap.statementItems);
      await rename('moneyBalanceChecks', snap.balanceChecks);
      await rename('moneyDeposits', snap.deposits);
      await rename('moneyPayments', snap.txns.flatMap((t) => t.payments ?? []));
      const paymentUs = snap.txns
        .flatMap((t) => t.cardPayments)
        .filter((x) => x.account === from)
        .map((x) => ({ rowNumber: x.rowNumber, values: { account: to, updatedAt: now }, expectId: x.id }));
      if (paymentUs.length) await this.b.update('moneyCardPayments', paymentUs);
      return;
    }
    if (what === 'person') {
      const us = snap.txns.filter((t) => t.paidBy === from).map((t) => ({ rowNumber: t.rowNumber, values: { paidBy: to, updatedAt: now }, expectId: t.id }));
      if (us.length) await this.b.update('moneyTransactions', us);
    }
    const lineUs: RowUpdate[] = [];
    for (const t of snap.txns) {
      for (const l of t.lines) {
        if (what === 'person' && l.person === from) lineUs.push({ rowNumber: l.rowNumber, values: { person: to, updatedAt: now }, expectId: l.id });
        if (what === 'category' && l.category && (l.category === from || l.category.startsWith(`${from} / `))) {
          lineUs.push({ rowNumber: l.rowNumber, values: { category: to + l.category.slice(from.length), updatedAt: now }, expectId: l.id });
        }
      }
    }
    if (lineUs.length) await this.b.update('moneyLines', lineUs);
  }

  // ── 分類 ──

  /** 確保分類存在（上層要已經存在）；用在自動建立「… / 國外交易手續費」 */
  async ensureCategories(paths: string[], kind: CategoryKind) {
    const snap = await this.fresh();
    const now = Date.now();
    let sort = Math.max(0, ...snap.categories.map((c) => c.sort ?? 0));
    const add = [...new Set(paths.map(normPath))]
      .filter((p) => p && !snap.categories.some((c) => c.path === p))
      .map((p) => ({ path: p, kind: snap.categories.find((c) => c.path === parentPath(p))?.kind ?? kind, sort: ++sort, id: newId(now), createdAt: now, updatedAt: now }));
    if (add.length) await this.b.append('moneyCategories', add);
  }

  /**
   * 新增分類：在某個分類底下（parent）或新增主分類（parent = null），只填這一層的名字。
   * 回傳完整路徑（例：食 / 三餐 / 早餐）。子分類的支出 / 收入跟著上層。
   */
  async addCategory(parent: string | null, name: string, kind: CategoryKind): Promise<string> {
    const snap = await this.fresh();
    const n = checkCategoryName(name);
    const up = parent ? snap.categories.find((c) => c.path === normPath(parent)) : null;
    if (parent && !up) throw new Error(`找不到上層分類「${parent}」`);
    const p = up ? `${up.path} / ${n}` : n;
    if (pathDepth(p) > MAX_CATEGORY_DEPTH) throw new Error(`分類最多 ${MAX_CATEGORY_DEPTH} 層`);
    if (snap.categories.some((c) => c.path === p)) throw new Error(`已經有「${p}」`);
    const now = Date.now();
    const sort = Math.max(0, ...snap.categories.map((c) => c.sort ?? 0)) + 1;
    await this.b.append('moneyCategories', [{ path: p, kind: up?.kind ?? kind, sort, id: newId(now), createdAt: now, updatedAt: now }]);
    return p;
  }

  /** 改名：只改這一層的名字，底下的分類和用到的明細一起改 */
  async renameCategory(c: Category, name: string) {
    const n = checkCategoryName(name);
    const parts = c.path.split(' / ');
    parts[parts.length - 1] = n;
    await this.updateCategory(c, { path: parts.join(' / ') });
  }

  /** 在同一層裡上移（-1）/ 下移（+1）：和旁邊的分類交換排序 */
  async moveCategory(c: Category, delta: -1 | 1) {
    const snap = await this.fresh();
    const siblings = snap.categories.filter((x) => x.kind === c.kind && parentPath(x.path) === parentPath(c.path));
    const i = siblings.findIndex((x) => x.id === c.id);
    const other = siblings[i + delta];
    if (i < 0 || !other) return;
    // 排序可能有空白或重複 → 整層重新編號後交換
    const base = Math.min(...siblings.map((x) => x.sort ?? Infinity).filter(Number.isFinite), 1);
    const order = siblings.map((x) => x.id);
    [order[i], order[i + delta]] = [order[i + delta], order[i]];
    const now = Date.now();
    const us: RowUpdate[] = [];
    order.forEach((id, k) => {
      const x = siblings.find((s) => s.id === id)!;
      if (x.sort !== base + k) us.push({ rowNumber: x.rowNumber, values: { sort: base + k, updatedAt: now }, expectId: x.id });
    });
    if (us.length) await this.b.update('moneyCategories', us);
  }

  /**
   * 修改分類。改名時，底下的分類（例：「食」底下的「食 / 三餐」）和用到的明細一起改。
   */
  async updateCategory(c: Category, patch: { path?: string; isInvest?: boolean; archived?: boolean }) {
    const snap = await this.fresh();
    const now = Date.now();
    const to = patch.path != null ? normPath(patch.path) : c.path;
    if (!to) throw new Error('請填分類名稱');
    if (pathDepth(to) > MAX_CATEGORY_DEPTH) throw new Error(`分類最多 ${MAX_CATEGORY_DEPTH} 層`);
    const us: RowUpdate[] = [];
    const v: RowValues = { updatedAt: now };
    if (patch.isInvest !== undefined) v.isInvest = patch.isInvest || null;
    if (patch.archived !== undefined) v.archived = patch.archived || null;
    if (to !== c.path) {
      const moving = snap.categories.filter((x) => x.path === c.path || x.path.startsWith(`${c.path} / `));
      for (const m of moving) {
        const np = to + m.path.slice(c.path.length);
        if (snap.categories.some((x) => x.path === np && !moving.includes(x))) throw new Error(`已經有「${np}」`);
        if (m.id !== c.id) us.push({ rowNumber: m.rowNumber, values: { path: np, updatedAt: now }, expectId: m.id });
      }
      v.path = to;
    }
    us.unshift({ rowNumber: c.rowNumber, values: v, expectId: c.id });
    await this.b.update('moneyCategories', us);
    if (to !== c.path) await this.renameInTxns(snap, 'category', c.path, to);
    if (to !== c.path || patch.archived !== undefined) await this.saveSettingsValues({ 'expiry.categoriesPending': 'TRUE' });
  }

  // ── 人物、機構（在綜合 APP 的試算表） ──

  addTag(name: string) {
    return addSharedTag(this.b, name);
  }

  async addPerson(nickname: string, fullName = ''): Promise<string> {
    await addSharedPerson(this.b, nickname, fullName);
    return nickname.trim();
  }

  async updatePerson(p: Person, patch: { name?: string; archived?: boolean }) {
    const snap = await this.fresh();
    const now = Date.now();
    const v: RowValues = { updatedAt: now };
    const to = patch.name?.trim();
    if (to !== undefined) {
      if (!to) throw new Error('請填名稱');
      if (snap.people.some((x) => x.name === to && x.id !== p.id)) throw new Error(`已經有「${to}」`);
      v.name = to;
    }
    if (patch.archived !== undefined) v.archived = patch.archived || null;
    await this.b.update('hubPeople', [{ rowNumber: p.rowNumber, values: v, expectId: p.id }]);
    if (to && to !== p.name) await this.renameInTxns(snap, 'person', p.name, to);
  }

  async addOrg(name: string, kind: string | null = null, foreign = false) {
    if (!name.trim()) return;
    return addSharedOrganization(this.b, name, kind, foreign);
  }

  /** 修改機構：改名時帳戶、交易店家與健檢醫院一起改（2026-11-23 使用者決定：健檢醫院使用共用機構） */
  async updateOrg(o: Org, patch: { name?: string; kind?: string | null; foreign?: boolean }) {
    const directory = new OrganizationDirectoryStore(this.b);
    const original = (await directory.load()).find((item) => item.id === o.id);
    if (!original || original.name !== o.name) throw new Error('機構已被修改，請重新整理');
    await directory.save({ ...original, ...patch }, original);
  }

  // ── 定存單（2026-11-18 確認：每個幣別一個定存帳戶，裡面放多張定存單） ──

  /** 開定存：記一筆「活存 → 定存」的轉帳，同時建立定存單 */
  async openDeposit(input: { fromAccount: string; account: string; principal: number; rate: number | null; startDate: string; maturityDate: string; termMonths: number | null; note: string | null }) {
    const snap = await this.fresh();
    const dep = snap.accounts.find((a) => a.name === input.account);
    if (!dep || dep.type !== '定存') throw new Error('請選定存帳戶（類型是「定存」的帳戶）');
    if (!(input.principal > 0)) throw new Error('本金請填大於 0 的數字');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(input.maturityDate)) throw new Error('請填起存日和到期日');
    if (input.maturityDate <= input.startDate) throw new Error('到期日要在起存日之後');
    if (input.rate != null && (!Number.isFinite(input.rate) || input.rate < 0)) throw new Error('利率請填 0 以上的數字');
    await this.saveTxn({
      time: startOfDay(input.startDate) + 9 * 3600000,
      direction: '轉帳',
      account: input.fromAccount,
      amount: input.principal,
      paidBy: null,
      currency: null,
      toAccount: input.account,
      toAmount: null,
      store: dep.org,
      branch: null,
      statementText: null,
      note: input.note ? `開定存：${input.note}` : '開定存',
      tagIds: [],
      lines: [],
    });
    const now = Date.now();
    await this.b.append('moneyDeposits', [
      {
        account: input.account,
        principal: roundMoney(input.principal, dep.currency),
        rate: input.rate,
        startDate: input.startDate,
        maturityDate: input.maturityDate,
        termMonths: input.termMonths,
        fromAccount: input.fromAccount,
        note: input.note?.trim() || null,
        id: newId(now),
        createdAt: now,
        updatedAt: now,
      },
    ]);
  }

  /** 利息記成收入（分類：利息，沒有就用第一個收入分類） */
  private async interestTxn(snap: MoneySnapshot, account: string, interest: number, date: string, dep: Deposit) {
    const cat = snap.categories.find((c) => c.path === '利息' && c.kind === '收入') ?? snap.categories.find((c) => c.kind === '收入' && !c.archived);
    if (!cat) throw new Error('請先建立收入分類（例：利息）');
    const acc = snap.accounts.find((a) => a.name === dep.account);
    await this.saveTxn({
      time: startOfDay(date) + 9 * 3600000,
      direction: '入',
      account,
      amount: interest,
      paidBy: null,
      currency: null,
      toAccount: null,
      toAmount: null,
      store: acc?.org ?? null,
      branch: null,
      statementText: null,
      note: `定存利息（本金 ${dep.principal.toLocaleString()}）`,
      tagIds: [],
      lines: [{ kind: '收入', amount: interest, category: cat.path }],
    });
  }

  /** 解約回活存：本金轉回（轉帳），利息記收入，定存單收進「已結束」 */
  async closeDeposit(dep: Deposit, input: { toAccount: string; interest: number; date: string }) {
    const snap = await this.fresh();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error('請選日期');
    if (!Number.isFinite(input.interest) || input.interest < 0) throw new Error('利息請填 0 以上的數字');
    await this.saveTxn({
      time: startOfDay(input.date) + 9 * 3600000,
      direction: '轉帳',
      account: dep.account,
      amount: dep.principal,
      paidBy: null,
      currency: null,
      toAccount: input.toAccount,
      toAmount: null,
      store: snap.accounts.find((a) => a.name === dep.account)?.org ?? null,
      branch: null,
      statementText: null,
      note: '定存到期解約',
      tagIds: [],
      lines: [],
    });
    if (input.interest > 0) await this.interestTxn(snap, input.toAccount, input.interest, input.date, dep);
    await this.b.update('moneyDeposits', [{ rowNumber: dep.rowNumber, values: { endedDate: input.date, updatedAt: Date.now() }, expectId: dep.id }]);
  }

  /** 續存：同一張定存單換新的到期日；利息可以選「一起存進去」（本金增加）或轉到別的帳戶 */
  async renewDeposit(dep: Deposit, input: { maturityDate: string; interest: number; interestTo: 'deposit' | string; rate: number | null }) {
    const snap = await this.fresh();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.maturityDate) || input.maturityDate <= dep.maturityDate) throw new Error('新的到期日要在原本的到期日之後');
    if (!Number.isFinite(input.interest) || input.interest < 0) throw new Error('利息請填 0 以上的數字');
    const toDeposit = input.interestTo === 'deposit';
    if (input.interest > 0) await this.interestTxn(snap, toDeposit ? dep.account : input.interestTo, input.interest, dep.maturityDate, dep);
    const acc = snap.accounts.find((a) => a.name === dep.account);
    await this.b.update('moneyDeposits', [
      {
        rowNumber: dep.rowNumber,
        values: {
          startDate: dep.maturityDate,
          maturityDate: input.maturityDate,
          principal: toDeposit ? roundMoney(dep.principal + input.interest, acc?.currency ?? 'TWD') : dep.principal,
          rate: input.rate,
          updatedAt: Date.now(),
        },
        expectId: dep.id,
      },
    ]);
  }

  /** 修改定存單（只改資料，不動交易） */
  async updateDeposit(dep: Deposit, patch: { rate?: number | null; maturityDate?: string; note?: string | null }) {
    const v: RowValues = { updatedAt: Date.now() };
    if (patch.rate !== undefined) v.rate = patch.rate;
    if (patch.maturityDate !== undefined) v.maturityDate = patch.maturityDate;
    if (patch.note !== undefined) v.note = patch.note?.trim() || null;
    await this.b.update('moneyDeposits', [{ rowNumber: dep.rowNumber, values: v, expectId: dep.id }]);
  }

  // ── 預算 ──

  async saveBudget(input: { name: string; ideal: number | null; basic: number | null; monthly: boolean; goal: number | null; archived: boolean; note: string | null }, existing?: Budget) {
    const snap = await this.fresh();
    const name = input.name.trim();
    if (!name) throw new Error('請填預算名稱');
    if (snap.budgets.some((b) => b.name === name && b.id !== existing?.id)) throw new Error(`已經有「${name}」這個預算`);
    for (const [k, label] of [['ideal', '理想金額'], ['basic', '基本金額'], ['goal', '目標金額']] as const) {
      const n = input[k];
      if (n != null && (!Number.isFinite(n) || n < 0)) throw new Error(`${label}請填 0 以上的數字`);
    }
    const now = Date.now();
    const values: RowValues = {
      name,
      ideal: input.ideal,
      basic: input.basic,
      monthly: input.monthly ? null : false,
      goal: input.goal,
      archived: input.archived || null,
      note: input.note?.trim() || null,
      updatedAt: now,
    };
    if (!existing) {
      const sort = Math.max(0, ...snap.budgets.map((b) => b.sort ?? 0)) + 1;
      await this.b.append('moneyBudgets', [{ ...values, sort, id: newId(now), createdAt: now }]);
      return;
    }
    await this.b.update('moneyBudgets', [{ rowNumber: existing.rowNumber, values, expectId: existing.id }]);
    if (name === existing.name) return;
    // 改名：明細、分類的預設預算、分配一起改
    const from = existing.name;
    const lines: RowUpdate[] = [];
    for (const t of snap.txns) for (const l of t.lines) if (l.budget === from) lines.push({ rowNumber: l.rowNumber, values: { budget: name, updatedAt: now }, expectId: l.id });
    if (lines.length) await this.b.update('moneyLines', lines);
    const cats = snap.categories.filter((c) => c.defaultBudget === from).map((c) => ({ rowNumber: c.rowNumber, values: { defaultBudget: name, updatedAt: now }, expectId: c.id }));
    if (cats.length) await this.b.update('moneyCategories', cats);
    const allocs = snap.allocations.filter((a) => a.budget === from).map((a) => ({ rowNumber: a.rowNumber, values: { budget: name, updatedAt: now }, expectId: a.id }));
    if (allocs.length) await this.b.update('moneyBudgetAllocations', allocs);
  }

  /** 預算上移 / 下移 */
  async moveBudget(b: Budget, delta: -1 | 1) {
    const snap = await this.fresh();
    const list = snap.budgets;
    const i = list.findIndex((x) => x.id === b.id);
    if (i < 0 || !list[i + delta]) return;
    const order = list.map((x) => x.id);
    [order[i], order[i + delta]] = [order[i + delta], order[i]];
    const now = Date.now();
    const us = order
      .map((id, k) => ({ x: list.find((y) => y.id === id)!, k }))
      .filter(({ x, k }) => x.sort !== k + 1)
      .map(({ x, k }) => ({ rowNumber: x.rowNumber, values: { sort: k + 1, updatedAt: now }, expectId: x.id }));
    if (us.length) await this.b.update('moneyBudgets', us);
  }

  /** 分配預算：每月（確認草稿；0 也記，代表這個月確認過）、追加、年終（0 的不記） */
  async allocate(month: string, kind: Exclude<AllocKind, '期初'>, rows: { budget: string; amount: number; note?: string | null }[]) {
    const snap = await this.fresh();
    if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('月份格式不對');
    if (kind === '每月' && snap.allocations.some((a) => a.month === month && a.kind === '每月')) throw new Error(`${month} 的預算已經確認過了（要再放錢請用「追加」）`);
    const now = Date.now();
    const out: RowValues[] = [];
    for (const r of rows) {
      const b = snap.budgets.find((x) => x.name === r.budget);
      if (!b) throw new Error(`找不到預算「${r.budget}」`);
      if (!Number.isFinite(r.amount)) throw new Error(`「${r.budget}」金額請填數字`);
      if (kind !== '每月' && r.amount === 0) continue;
      out.push({ month, budget: r.budget, kind, amount: Math.round(r.amount), ideal: kind === '每月' ? b.ideal : null, note: r.note ?? null, id: newId(now), createdAt: now, updatedAt: now });
    }
    if (out.length) await this.b.append('moneyBudgetAllocations', out);
  }

  /** 重新整理預算：某一天開始時每個使用中預算的金額；之後只從這天開始算，以最新一次為準。 */
  async setBaseline(date: string, rows: { budget: string; amount: number }[], note?: string | null) {
    const snap = await this.fresh();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('請選日期');
    // 2026-11-21 使用者決定：每次整理要替所有使用中的預算留下期初，即使金額是 0。
    const active = snap.budgets.filter((b) => !b.archived);
    const names = new Set(rows.map((r) => r.budget));
    if (names.size !== rows.length) throw new Error('同一個預算不能重複');
    if (active.some((b) => !names.has(b.name)) || rows.some((r) => !active.some((b) => b.name === r.budget))) {
      throw new Error('重新整理時，每個使用中的預算都要填期初金額');
    }
    const now = Date.now();
    const out = rows.map((r) => {
      if (!Number.isFinite(r.amount)) throw new Error(`「${r.budget}」金額請填數字`);
      return { month: date.slice(0, 7), budget: r.budget, kind: '期初', amount: Math.round(r.amount), date, note: note?.trim() || null, id: newId(now), createdAt: now, updatedAt: now };
    });
    if (out.length) await this.b.append('moneyBudgetAllocations', out);
  }

  async deleteAllocation(a: Allocation) {
    const now = Date.now();
    await this.b.update('moneyBudgetAllocations', [{ rowNumber: a.rowNumber, values: { deletedAt: now, updatedAt: now }, expectId: a.id }]);
  }

  /** 分類的預設預算 */
  async setCategoryBudget(c: Category, budget: string | null) {
    await this.b.update('moneyCategories', [{ rowNumber: c.rowNumber, values: { defaultBudget: budget, updatedAt: Date.now() }, expectId: c.id }]);
  }

  /** 只改一筆明細的預算（補填） */
  async setLineBudget(l: Line, budget: string | null) {
    await this.b.update('moneyLines', [{ rowNumber: l.rowNumber, values: { budget, updatedAt: Date.now() }, expectId: l.id }]);
  }

  async saveMoneySettings(s: MoneySettings) {
    if (!Number.isInteger(s.loanRemindDays) || s.loanRemindDays < 1 || s.loanRemindDays > 365) throw new Error('提醒天數請填 1–365');
    await this.saveSettingsValues({ 'money.incomeCompare': s.incomeCompare, 'money.loanRemindDays': s.loanRemindDays });
  }

  async saveReminderSettings(loanDays: number, settings: MoneyReminderSettings) {
    if (!validReminderDays(loanDays, 1)) throw new Error('欠款提醒天數請填 1–365');
    const normalized = readMoneyReminderSettings(JSON.stringify(settings));
    if (Object.entries(normalized).some(([key, value]) => settings[key as keyof MoneyReminderSettings] !== value)) throw new Error('請填有效的提醒天數與盤點日期');
    await this.saveSettingsValues({ 'money.loanRemindDays': loanDays, 'money.reminders': JSON.stringify(normalized) });
  }

  async saveGiftCategories(income: string, expense: string) {
    const { categories } = await this.fresh();
    if ((income && !categories.some((c) => c.id === income && c.kind === '收入' && !c.archived)) ||
      (expense && !categories.some((c) => c.id === expense && c.kind === '支出' && !c.archived))) throw new Error('選取的分類已變更');
    await this.saveSettingsValues({ 'money.giftIncomeCategoryId': income, 'money.giftExpenseCategoryId': expense });
  }

  async saveVoucherLossCategory(id: string) {
    const { categories } = await this.fresh();
    if (id && !categories.some((c) => c.id === id && c.kind === '支出' && !c.archived)) throw new Error('選取的分類已變更');
    await this.saveSettingsValues({ 'money.voucherLossCategoryId': id });
  }

  async saveLotterySettings(s: LotteryDefaults) {
    if (!Number.isInteger(s.shares) || s.shares <= 0) throw new Error('預設申購股數請填大於 0 的整數');
    if ([s.applyFee, s.noticeFee].some((n) => !Number.isFinite(n) || n < 0)) throw new Error('預設費用請填 0 或正數');
    await this.saveSettingsValues({ 'invest.lotteryShares': s.shares, 'invest.lotteryApplyFee': s.applyFee, 'invest.lotteryNoticeFee': s.noticeFee, 'invest.lotteryBroker': s.broker.trim() });
  }

  async saveDividendCategoryDefaults(s: DividendCategoryDefaults) {
    await this.saveInvestmentCategoryDefaults(s);
  }

  async saveInvestmentCategoryDefaults(s: Partial<InvestmentCategoryDefaults>) {
    const { categories } = await this.fresh();
    const values: Record<string, string> = {};
    for (const { key, kind } of INVESTMENT_CATEGORY_FIELDS) {
      const id = s[key];
      if (id === undefined) continue;
      if (id && !categories.some((category) => category.id === id && category.kind === kind && !category.archived)) {
        throw new Error('選取的記帳分類已變更，請重新選擇');
      }
      values[`invest.${key}`] = id;
    }
    await this.saveSettingsValues(values);
  }

  private async saveSettingsValues(want: Record<string, string | number>) {
    const rows = await this.b.read('moneySettings');
    const updates: RowUpdate[] = [];
    const appends: RowValues[] = [];
    for (const [key, value] of Object.entries(want)) {
      const r = rows.find((x) => str(x.values.key) === key);
      if (r) updates.push({ rowNumber: r.rowNumber, values: { value } });
      else appends.push({ key, value });
    }
    if (updates.length) await this.b.update('moneySettings', updates);
    if (appends.length) await this.b.append('moneySettings', appends);
  }

  // ── 帳單對帳（2026-11-18 第 3 輪） ──

  /** 找到或建立某帳戶某一期的帳單；patch 有給就順便更新 */
  async saveStatement(account: string, closeDate: string, patch: { amountDue?: number | null; dueDate?: string | null; note?: string | null } = {}): Promise<Statement> {
    const snap = await this.fresh();
    const acc = snap.accounts.find((a) => a.name === account);
    if (!acc) throw new Error(`找不到帳戶「${account}」`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(closeDate)) throw new Error('請選結帳日');
    if (patch.amountDue != null && !Number.isFinite(patch.amountDue)) throw new Error('應繳金額請填數字');
    const now = Date.now();
    const v: RowValues = { updatedAt: now };
    if (patch.amountDue !== undefined) v.amountDue = patch.amountDue == null ? null : roundMoney(patch.amountDue, acc.currency);
    if (patch.dueDate !== undefined) v.dueDate = patch.dueDate;
    if (patch.note !== undefined) v.note = patch.note?.trim() || null;
    const old = snap.statements.find((s) => s.account === account && s.closeDate === closeDate);
    if (old) {
      if (Object.keys(v).length > 1) await this.b.update('moneyStatements', [{ rowNumber: old.rowNumber, values: v, expectId: old.id }]);
      return old;
    }
    const id = newId(now);
    await this.b.append('moneyStatements', [{ account, closeDate, dueDate: dueDateFor(acc, closeDate), ...v, id, createdAt: now }]);
    return (await this.fresh()).statements.find((s) => s.id === id)!;
  }

  /** 存入帳單明細（在 APP 貼上的） */
  async addStatementItems(account: string, closeDate: string, rows: Omit<StatementItem, 'rowNumber' | 'id' | 'account' | 'closeDate' | 'matched'>[]) {
    await this.saveStatement(account, closeDate);
    const now = Date.now();
    const cur = (this.last ?? (await this.fresh())).accounts.find((a) => a.name === account)?.currency ?? 'TWD';
    if (!rows.length) return;
    await this.b.append(
      'moneyStatementItems',
      rows.map((r) => ({
        account,
        closeDate,
        date: r.date,
        postedDate: r.postedDate,
        description: r.description,
        amount: roundMoney(r.amount, cur),
        origCurrency: r.origCurrency,
        origAmount: r.origAmount,
        id: newId(now),
        createdAt: now,
        updatedAt: now,
      })),
    );
  }

  /** 每個帳單明細的配對、台幣金額與恢復資訊一起寫入；依共用上限合併多個明細批次。 */
  private async writeReconcileGroups(groups: TableWrite[][]) {
    const batches: TableWrite[][] = [];
    let batch = new Map<TableName, RowUpdate[]>(), count = 0, size = 0;
    const flush = () => {
      if (batch.size) batches.push([...batch].map(([table, update]) => ({ table, update })));
      batch = new Map(); count = 0; size = 0;
    };
    for (const group of groups) {
      const cells = group.reduce((n, write) => n + (write.update ?? []).reduce((sum, row) => sum + Object.keys(row.values).length, 0), 0);
      // 保守估計 updateCells 包裝開銷，避免原子批次被底層再拆分。
      const bytes = JSON.stringify(group).length + cells * 200;
      if (cells > MAX_WRITE_ITEMS || bytes > MAX_WRITE_BODY_CHARS) throw new Error('單筆帳單配對資料過多，請減少同一筆配對的交易數量');
      if (count + cells > MAX_WRITE_ITEMS || size + bytes > MAX_WRITE_BODY_CHARS) flush();
      for (const write of group) {
        if (!write.update?.length) continue;
        const current = batch.get(write.table) ?? [];
        current.push(...write.update);
        batch.set(write.table, current);
      }
      count += cells; size += bytes;
    }
    flush();
    if (!this.b.writeBatch && batches.length) throw new Error('資料來源不支援安全批次對帳');
    for (const [index, writes] of batches.entries()) {
      await this.b.writeBatch!(writes, { atomic: true });
      if (index < batches.length - 1) await new Promise((resolve) => setTimeout(resolve, WRITE_BATCH_DELAY_MS));
    }
  }

  private reconcileLock<T>(action: () => Promise<T>): Promise<T> {
    const locks = globalThis.navigator?.locks;
    return locks ? locks.request('life-money-reconcile', action) : action();
  }

  private currentStatementItem(snap: MoneySnapshot, item: StatementItem) {
    const current = snap.statementItems.find((row) => row.id === item.id);
    if (!current || current.account !== item.account || current.closeDate !== item.closeDate || current.amount !== item.amount ||
      current.origCurrency !== item.origCurrency || current.origAmount !== item.origAmount || current.date !== item.date || current.postedDate !== item.postedDate ||
      current.description !== item.description || current.matched.join(',') !== item.matched.join(',') ||
      JSON.stringify(current.fxHistory ?? []) !== JSON.stringify(item.fxHistory ?? []) ||
      JSON.stringify(current.fxKept ?? {}) !== JSON.stringify(item.fxKept ?? {})) throw new Error('帳單明細已變更，請重新整理再對帳');
    return current;
  }

  private restoreStatementFx(snap: MoneySnapshot, item: StatementItem, restore: boolean, now: number) {
    const txUpdates: RowUpdate[] = [], paymentUpdates: RowUpdate[] = [];
    const acc = snap.accounts.find((a) => a.name === item.account);
    let restored = 0, skipped = 0;
    if (restore) for (const history of item.fxHistory ?? []) {
      const txn = snap.txns.find((t) => t.id === history.txnId);
      if (!acc || !txn || !canRestoreStatementFx(history, txn, acc) || (history.paymentId && history.beforeAmount == null)) {
        skipped++;
        continue;
      }
      txUpdates.push({ rowNumber: txn.rowNumber, expectId: txn.id, values: { twdAmount: history.beforeAmount, twdStatus: history.beforeStatus, updatedAt: now } });
      const payment = txn.payments?.[0];
      if (payment && history.paymentId) paymentUpdates.push({ rowNumber: payment.rowNumber, expectId: payment.id, values: { amount: history.beforeAmount, updatedAt: now } });
      restored++;
    }
    return { restored, skipped, writes: [ { table: 'moneyTransactions' as const, update: txUpdates }, { table: 'moneyPayments' as const, update: paymentUpdates } ] };
  }

  /** 刪除帳單明細（清除重貼）；可選擇是否恢復先前自動補入的外幣金額。 */
  async deleteStatementItems(items: StatementItem[], restoreFx = false) {
    return this.reconcileLock(async () => {
      if (!items.length) return { restored: 0, skipped: 0 };
      const snap = await this.fresh(), now = Date.now();
      let restored = 0, skipped = 0;
      const groups = items.map((item) => {
        const current = this.currentStatementItem(snap, item);
        const result = this.restoreStatementFx(snap, current, restoreFx, now);
        restored += result.restored; skipped += result.skipped;
        return [...result.writes, { table: 'moneyStatementItems' as const, update: [{ rowNumber: current.rowNumber, values: { deletedAt: now, updatedAt: now }, expectId: current.id }] }];
      });
      await this.writeReconcileGroups(groups);
      return { restored, skipped };
    });
  }

  /** 手動配對 / 取消配對（txnIds = [NO_MATCH] 代表這一行不要自動配對；[] = 交給 APP 自動配對） */
  async setItemMatch(item: StatementItem, txnIds: string[], restoreFx = false) {
    return this.reconcileLock(async () => {
      const snap = await this.fresh(), now = Date.now();
      // 恢復自動配對的舊呼叫端可沿用取消前的明細；仍核對其餘資料及恢復紀錄。
      const stored = snap.statementItems.find((row) => row.id === item.id);
      const restoring = !txnIds.length && !item.matched.length && stored?.matched.join(',') === NO_MATCH;
      const current = this.currentStatementItem(snap, restoring ? { ...item, matched: [NO_MATCH] } : item);
      const want = txnIds.join(',');
      if (want === current.matched.join(',')) return { restored: 0, skipped: 0 };
      if (txnIds.length && !txnIds.includes(NO_MATCH)) {
        const acc = snap.accounts.find((a) => a.name === current.account);
        const occupied = new Set(snap.statementItems.filter((row) => row.account === current.account && row.id !== current.id).flatMap((row) => row.matched));
        const byId = new Map(snap.txns.map((txn) => [txn.id, txn]));
        if (!acc || new Set(txnIds).size !== txnIds.length || txnIds.some((id) => {
          const txn = byId.get(id);
          return !txn || occupied.has(id) || (accountDelta(txn, acc.name, acc.currency) === 0 && cardOriginal(txn, acc) == null);
        })) throw new Error('交易已變更或已配對其他帳單，請重新整理');
      }
      const result = this.restoreStatementFx(snap, current, restoreFx, now);
      await this.writeReconcileGroups([[...result.writes, { table: 'moneyStatementItems', update: [{ rowNumber: current.rowNumber,
        values: { matched: want || null, ...(current.fxHistory?.length ? { fxHistory: null } : {}), ...(current.fxKept ? { fxKept: null } : {}), updatedAt: now }, expectId: current.id }] }]]);
      return { restored: result.restored, skipped: result.skipped };
    });
  }

  /**
   * 完成對帳：把配對結果（含 APP 自動配對的）寫進帳單明細；交易填上入帳日；
   * 交易沒有帳單名稱的，填上帳單的說明（之後補登同一個名稱會自動帶入店家，2026-11-18 確認）
   */
  async finishReconcile(stmt: Statement, pairs: { item: StatementItem; txnIds: string[]; fxChoices?: Record<string, StatementFxChoice> }[]) {
    return this.reconcileLock(async () => {
      const snap = await this.fresh(), now = Date.now();
      const currentStmt = snap.statements.find((row) => row.id === stmt.id);
      const acc = snap.accounts.find((a) => a.name === stmt.account);
      if (!currentStmt || !acc || currentStmt.account !== stmt.account || currentStmt.closeDate !== stmt.closeDate) throw new Error('帳單已變更，請重新整理');
      const byTxn = new Map(snap.txns.map((txn) => [txn.id, txn]));
      const used = new Set<string>();
      const matchedItems = new Map<string, Set<string>>();
      for (const item of snap.statementItems) {
        if (item.account !== acc.name) continue;
        for (const id of item.matched) {
          const matches = matchedItems.get(id) ?? new Set<string>();
          matches.add(item.id);
          matchedItems.set(id, matches);
        }
      }
      const groups: TableWrite[][] = [];
      let updated = 0;
      for (const { item: savedItem, txnIds, fxChoices } of pairs) {
        const item = this.currentStatementItem(snap, savedItem);
        if (item.account !== stmt.account || item.closeDate !== stmt.closeDate || !txnIds.length || item.matched.includes(NO_MATCH)) throw new Error('帳單配對已變更，請重新整理');
        const txns = txnIds.map((id) => {
          const txn = byTxn.get(id);
          if (!txn || used.has(id) || [...(matchedItems.get(id) ?? [])].some((match) => match !== item.id) ||
            (accountDelta(txn, acc.name, acc.currency) === 0 && cardOriginal(txn, acc) == null)) throw new Error('記帳配對已變更，請重新整理');
          used.add(id);
          return txn;
        });
        const plan = statementFxPlan(item, txns, acc);
        const changes = new Map(plan.changes.map((change) => [change.txn.id, change]));
        const history = new Map((item.fxHistory ?? []).map((entry) => [entry.txnId, entry]));
        const kept = { ...item.fxKept };
        const txUs: RowUpdate[] = [], paymentUs: RowUpdate[] = [];
        for (const txn of txns) {
          const values: RowValues = {};
          const posted = item.postedDate ?? item.date;
          if (posted && txn.postedDate !== posted) values.postedDate = posted;
          if (!txn.statementText && item.description && txnIds.length === 1) values.statementText = item.description;
          const change = changes.get(txn.id);
          if (change?.conflict) {
            const choice = fxChoices?.[txn.id] ?? kept[txn.id];
            if (!choice || choice.beforeAmount !== (txn.twdAmount ?? null) || choice.afterAmount !== change.amount) throw new Error('已有實際台幣金額和帳單不同，請確認採用帳單或保留原金額');
            if (!choice.useStatement) { changes.delete(txn.id); kept[txn.id] = choice; }
            else delete kept[txn.id];
          } else if (change) delete kept[txn.id];
          if (change && changes.has(txn.id) && (txn.twdAmount !== change.amount || txn.twdStatus !== 'final')) {
            const previous = history.get(txn.id);
            const payment = txn.payments?.[0];
            history.set(txn.id, { txnId: txn.id,
              beforeAmount: previous && canRestoreStatementFx(previous, txn, acc) ? previous.beforeAmount : txn.twdAmount ?? null,
              beforeStatus: previous && canRestoreStatementFx(previous, txn, acc) ? previous.beforeStatus : txn.twdStatus ?? null,
              afterAmount: change.amount, currency: txn.origCurrency!, originalAmount: cardOriginal(txn, acc)!, paymentId: payment?.id ?? null });
            values.twdAmount = change.amount;
            values.twdStatus = 'final';
            if (payment && payment.amount !== change.amount) paymentUs.push({ rowNumber: payment.rowNumber, values: { amount: change.amount, updatedAt: now }, expectId: payment.id });
            updated++;
          }
          if (Object.keys(values).length) txUs.push({ rowNumber: txn.rowNumber, values: { ...values, updatedAt: now }, expectId: txn.id });
        }
        const values: RowValues = {};
        if (item.matched.join(',') !== txnIds.join(',')) values.matched = txnIds.join(',');
        const nextHistory = [...history.values()];
        if (JSON.stringify(nextHistory) !== JSON.stringify(item.fxHistory ?? [])) values.fxHistory = nextHistory.length ? JSON.stringify(nextHistory) : null;
        if (JSON.stringify(kept) !== JSON.stringify(item.fxKept ?? {})) values.fxKept = Object.keys(kept).length ? JSON.stringify(kept) : null;
        groups.push([{ table: 'moneyStatementItems', update: Object.keys(values).length ? [{ rowNumber: item.rowNumber, values: { ...values, updatedAt: now }, expectId: item.id }] : [] },
          { table: 'moneyTransactions', update: txUs }, { table: 'moneyPayments', update: paymentUs }]);
      }
      await this.writeReconcileGroups(groups);
      await this.b.update('moneyStatements', [{ rowNumber: currentStmt.rowNumber, values: { doneAt: now, updatedAt: now }, expectId: currentStmt.id }]);
      return updated;
    });
  }

  // ── 盤點（2026-11-18 確認：只輸入實際餘額，有差額也可以先完成；APP 不自動調整） ──

  /** 記一次盤點；bookSnapshot = 這時候 APP 算的餘額（信用卡是未繳金額） */
  async saveBalanceCheck(account: string, date: string, actual: number, note: string | null = null) {
    const snap = await this.fresh();
    const acc = snap.accounts.find((a) => a.name === account);
    if (!acc) throw new Error(`找不到帳戶「${account}」`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('請選日期');
    if (!Number.isFinite(actual)) throw new Error('實際餘額請填數字');
    const bal = accountBalance(acc, snap.txns, date);
    const now = Date.now();
    await this.b.append('moneyBalanceChecks', [
      {
        account,
        date,
        actual: roundMoney(actual, acc.currency),
        bookSnapshot: bal == null ? null : acc.type === '信用卡' ? -bal : bal,
        note: note?.trim() || null,
        id: newId(now),
        createdAt: now,
        updatedAt: now,
      },
    ]);
  }

  async deleteBalanceCheck(c: BalanceCheck) {
    const now = Date.now();
    await this.b.update('moneyBalanceChecks', [{ rowNumber: c.rowNumber, values: { deletedAt: now, updatedAt: now }, expectId: c.id }]);
  }

  /**
   * 調整差額（使用者按了才做）：在盤點那天記一筆收入或支出，讓 APP 的餘額 = 實際餘額。
   * diff = 實際 − APP（信用卡用未繳金額算：實際欠比較多 → 錢從卡片帳戶「出」）
   */
  async adjustBalance(c: BalanceCheck) {
    const snap = await this.fresh();
    const acc = snap.accounts.find((a) => a.name === c.account);
    if (!acc) throw new Error(`找不到帳戶「${c.account}」`);
    const bal = accountBalance(acc, snap.txns, c.date);
    if (bal == null) throw new Error('這個帳戶沒有期初餘額，不能調整');
    const book = acc.type === '信用卡' ? -bal : bal;
    const diff = roundMoney(c.actual - book, acc.currency);
    if (diff === 0) return;
    const delta = acc.type === '信用卡' ? -diff : diff;
    await this.saveTxn({
      time: startOfDay(c.date) + 23 * 3600000 + 59 * 60000,
      direction: delta > 0 ? '入' : '出',
      account: acc.name,
      amount: Math.abs(delta),
      paidBy: null,
      currency: null,
      toAccount: null,
      toAmount: null,
      store: null,
      branch: null,
      statementText: null,
      note: '盤點調整（找不到原因的差額）',
      tagIds: [],
      // （2026-12-30 使用者決定：盤點差額計入實際收支，可在一般記帳表單補分類及預算。）
      lines: [{ kind: delta > 0 ? '收入' : '支出', amount: Math.abs(delta) }],
    });
  }

  /** 沒有期初餘額的帳戶：用盤點的金額當期初餘額 */
  async setOpeningFromCheck(account: string, date: string, actual: number) {
    const snap = await this.fresh();
    const acc = snap.accounts.find((a) => a.name === account);
    if (!acc) throw new Error(`找不到帳戶「${account}」`);
    await this.b.update('moneyAccounts', [
      { rowNumber: acc.rowNumber, values: { openingDate: date, openingBalance: roundMoney(actual, acc.currency), updatedAt: Date.now() }, expectId: acc.id },
    ]);
  }

  /** 整批補齊：勾選的明細合成一筆交易，明細接到這筆交易底下（不重建明細） */
  async attachLines(issues: MoneyIssue[], head: OrphanHead): Promise<string> {
    const items = issues.filter((i) => i.orphan);
    if (!items.length) throw new Error('請勾選明細');
    const snap = await this.fresh();
    const input = orphanTxn(
      items.map((i) => i.orphan!.line),
      head,
    );
    const p = checkTxn(input, snap, { allowNoCategory: true });
    if (p.length) throw new Error(p.join('；'));
    if (input.store && !snap.orgs.some((o) => o.name === input.store)) await this.addOrg(input.store);
    const now = Date.now();
    const id = newId(now);
    await this.b.append('moneyTransactions', [
      {
        id,
        time: input.dateOnly ? null : input.time,
        date: toDateKey(input.time),
        direction: input.direction,
        account: input.account,
        amount: input.amount == null ? null : roundMoney(input.amount, txnCurrency(input, snap.accounts)),
        paidBy: input.paidBy,
        store: input.store,
        branch: input.branch,
        note: input.note,
        createdVia: this.via,
        createdAt: now,
        updatedAt: now,
      },
    ]);
    await this.b.update(
      'moneyLines',
      items.map((i, k) => ({ rowNumber: i.rowNumber, values: { transaction: id, sort: k + 1, updatedAt: now, ...(i.id ? {} : { id: newId(now), createdAt: now }) }, expectId: i.id ?? '' })),
    );
    // 朋友幫我付：補上和他之間的欠款
    const extra = input.lines.slice(items.length);
    if (extra.length) {
      await this.b.append(
        'moneyLines',
        extra.map((l, k) => ({ transaction: id, kind: l.kind, amount: l.amount, person: l.person ?? null, sort: items.length + k + 1, id: newId(now), createdAt: now, updatedAt: now })),
      );
    }
    return id;
  }

  /**
   * 整批補分類：只缺分類的交易，用同一個分類（和預算）建立明細。
   * 回傳補不了的（其他問題），其餘照常存。
   */
  async fillCategories(issues: MoneyIssue[], category: string, budget: string | null): Promise<{ issue: MoneyIssue; problems: string[] }[]> {
    const snap = await this.fresh();
    const now = Date.now();
    const txUp: RowUpdate[] = [];
    const lineAdds: RowValues[] = [];
    const failed: { issue: MoneyIssue; problems: string[] }[] = [];
    for (const i of issues) {
      if (!i.draft || !i.id) continue;
      const f: EntryForm = { ...i.draft, cats: [{ ...i.draft.cats[0], category, budget }] };
      const t = formToTxn(f);
      const p = checkTxn(t, snap);
      if (p.length) {
        failed.push({ issue: i, problems: p });
        continue;
      }
      const cur = txnCurrency(t, snap.accounts);
      txUp.push({ rowNumber: i.rowNumber, values: { direction: t.direction, amount: t.amount == null ? null : roundMoney(t.amount, cur), category: null, budget: null, updatedAt: now }, expectId: i.id });
      t.lines.forEach((l, k) =>
        lineAdds.push({ transaction: i.id, kind: l.kind, amount: roundMoney(l.amount, cur), category: l.category ? normPath(l.category) : null, budget: l.budget ?? null, sort: k + 1, id: newId(now), createdAt: now, updatedAt: now }),
      );
    }
    if (txUp.length) await this.b.update('moneyTransactions', txUp);
    if (lineAdds.length) await this.b.append('moneyLines', lineAdds);
    return failed;
  }

  async discardIssue(issue: MoneyIssue) {
    const now = Date.now();
    await this.b.update(issue.table, [{ rowNumber: issue.rowNumber, values: { deletedAt: now, updatedAt: now }, expectId: issue.id ?? '' }]);
  }
}
