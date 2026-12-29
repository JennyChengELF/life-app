import type { RowValues, TableRow } from './backend';
import { investDate, investIsPurchase, type AssetKind, type InvestAsset, type InvestEvent, type InvestSnapshot } from './invest';
import { roundMoney } from './money';
import { addDays, parseDateText, todayKey } from './time';

// 投資計畫（2026-12-29 使用者決定：定期定額依期別提醒，定額不定期只記錄條件與執行；一律由使用者確認成交後才成為投資紀錄）

export const PLAN_CYCLES = { weekly: '每週', monthly: '每月', months: '每隔幾個月', yearly: '每年', days: '每隔幾天' } as const;
export type PlanCycle = keyof typeof PLAN_CYCLES;
export const PLAN_MODES = { regular: '定期定額', flexible: '定額不定期' } as const;
export type PlanMode = keyof typeof PLAN_MODES;

export interface PlanInput {
  name: string;
  mode: PlanMode;
  asset: string;
  /** 每次預計投入本金，手續費另加 */
  amount: number;
  fee: number;
  currency: string;
  accountId: string;
  cycle: PlanCycle;
  /** 0 = 星期日 */
  weekdays: number[];
  monthDays: number[];
  every: number | null;
  startDate: string;
  endDate: string;
  remindDays: number;
  condition: string;
  note: string;
  paused: boolean;
}

/** 修改計畫會新增一個版本，同一計畫的 seriesId 相同。 */
export interface InvestPlan extends PlanInput { id: string; rowNumber: number; seriesId: string; effectiveDate: string }
export interface PlanPeriod { id: string; rowNumber: number; planId: string; seriesId: string; dueDate: string; skipped: boolean }
export interface PlanItem {
  id: string;
  plan: InvestPlan;
  dueDate: string;
  status: 'overdue' | 'due' | 'upcoming' | 'future' | 'completed' | 'skipped';
  event?: InvestEvent;
  period?: PlanPeriod;
}

export const blankPlan = (day = todayKey()): PlanInput => ({
  name: '', mode: 'regular', asset: '', amount: 0, fee: 0, currency: 'TWD', accountId: '', cycle: 'monthly', weekdays: [],
  monthDays: [Number(day.slice(8))], every: null, startDate: day, endDate: '', remindDays: 7, condition: '', note: '', paused: false,
});

const text = (value: unknown) => String(value ?? '').trim();
const number = (value: unknown) => typeof value === 'number' ? value : NaN;
const validDate = (date: string) => !!date && parseDateText(date) === date;
const whole = (value: number | null, min: number, max = Infinity) => Number.isSafeInteger(value) && value! >= min && value! <= max;
const list = (value: unknown) => text(value).split(/[;,、]/).map((part) => part.trim()).filter(Boolean).map(Number);
const unique = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);

export function validatePlan(plan: PlanInput, kind?: AssetKind) {
  if (!plan.name.trim()) throw new Error('請填計畫名稱');
  if (!Object.hasOwn(PLAN_MODES, plan.mode)) throw new Error('請選擇計畫類型');
  if (!plan.asset) throw new Error('請選擇投資標的');
  // （2026-12-29 使用者決定：投資型保單只支援定期保費。）
  if (kind === 'policy' && plan.mode === 'flexible') throw new Error('投資型保單請使用定期定額計畫');
  if (!Number.isFinite(plan.amount) || plan.amount <= 0) throw new Error('每次預計投入金額須大於 0');
  if (!Number.isFinite(plan.fee) || plan.fee < 0) throw new Error('預計手續費須為 0 或正數');
  if (!validDate(plan.startDate) || (plan.endDate && (!validDate(plan.endDate) || plan.endDate < plan.startDate))) throw new Error('請填寫正確的開始及結束日期');
  if (plan.mode === 'flexible') return;
  if (!Object.hasOwn(PLAN_CYCLES, plan.cycle)) throw new Error('請選擇扣款週期');
  if (plan.cycle === 'weekly' && (!plan.weekdays.length || plan.weekdays.some((day) => !whole(day, 0, 6)))) throw new Error('請至少選一個星期');
  if (plan.cycle === 'monthly' && (!plan.monthDays.length || plan.monthDays.some((day) => !whole(day, 1, 31)))) throw new Error('請至少選一個扣款日');
  if ((plan.cycle === 'months' || plan.cycle === 'days') && !whole(plan.every, 1)) throw new Error('間隔請填大於 0 的整數');
  if (!whole(plan.remindDays, 0, 365)) throw new Error('提前提醒請填 0 到 365 天');
}

export function planValues(plan: PlanInput): RowValues {
  const regular = plan.mode === 'regular';
  return {
    name: plan.name.trim(), mode: plan.mode, asset: plan.asset, amount: plan.amount, fee: plan.fee, currency: plan.currency || 'TWD',
    accountId: plan.accountId || null, cycle: regular ? plan.cycle : null,
    weekdays: regular && plan.cycle === 'weekly' ? unique(plan.weekdays).join(';') : null,
    monthDays: regular && plan.cycle === 'monthly' ? unique(plan.monthDays).join(';') : null,
    every: regular && (plan.cycle === 'months' || plan.cycle === 'days') ? plan.every : null,
    startDate: plan.startDate, endDate: plan.endDate || null, remindDays: regular ? plan.remindDays : null,
    condition: regular ? null : plan.condition.trim() || null, note: plan.note.trim() || null, paused: plan.paused,
  };
}

export function readPlan({ values: v, rowNumber, errors }: TableRow): InvestPlan | null {
  const plan: InvestPlan = {
    id: text(v.id), rowNumber, seriesId: text(v.seriesId) || text(v.id), effectiveDate: text(v.effectiveDate), name: text(v.name),
    mode: text(v.mode) as PlanMode, asset: text(v.asset), amount: number(v.amount), fee: v.fee == null ? 0 : number(v.fee),
    currency: text(v.currency) || 'TWD', accountId: text(v.accountId), cycle: (text(v.cycle) || 'monthly') as PlanCycle,
    weekdays: list(v.weekdays), monthDays: list(v.monthDays), every: typeof v.every === 'number' ? v.every : null,
    startDate: text(v.startDate), endDate: text(v.endDate), remindDays: v.remindDays == null ? 7 : number(v.remindDays),
    condition: text(v.condition), note: text(v.note), paused: v.paused === true,
  };
  try { validatePlan(plan); } catch { return null; }
  return plan.id && validDate(plan.effectiveDate) && !errors.length ? plan : null;
}

export function readPlanPeriod({ values: v, rowNumber, errors }: TableRow): PlanPeriod | null {
  const period = { id: text(v.id), rowNumber, planId: text(v.planId), seriesId: text(v.seriesId), dueDate: text(v.dueDate), skipped: v.skipped === true };
  return period.id === `${period.seriesId}:${period.dueDate}` && period.planId && validDate(period.dueDate) && !errors.length ? period : null;
}

const pad = (value: number) => String(value).padStart(2, '0');
/** 短月份使用月底，下一個月恢復原定日期。 */
function monthDate(year: number, monthIndex: number, day: number) {
  const y = year + Math.floor(monthIndex / 12), m = monthIndex % 12;
  return `${y}-${pad(m + 1)}-${pad(Math.min(day, new Date(Date.UTC(y, m + 1, 0)).getUTCDate()))}`;
}

/** 從開始日起依序列出原定扣款日，不受實際成交日影響。 */
export function* planDates(plan: PlanInput): Generator<string> {
  const [year, month, day] = plan.startDate.split('-').map(Number);
  for (let n = 0; ; n++) {
    let dates: string[];
    if (plan.cycle === 'weekly') {
      const date = addDays(plan.startDate, n);
      dates = plan.weekdays.includes(new Date(`${date}T00:00:00Z`).getUTCDay()) ? [date] : [];
    } else if (plan.cycle === 'days') dates = [addDays(plan.startDate, n * plan.every!)];
    else if (plan.cycle === 'monthly') dates = [...new Set(unique(plan.monthDays).map((item) => monthDate(year, month - 1 + n, item)))];
    else dates = [monthDate(year, month - 1 + n * (plan.cycle === 'yearly' ? 12 : plan.every!), day)];
    for (const date of dates) {
      if (date.length !== 10 || date.startsWith('9999') || (plan.endDate && date > plan.endDate)) return;
      if (date >= plan.startDate) yield date;
    }
  }
}

function planGroups(plans: InvestPlan[]) {
  const groups = new Map<string, InvestPlan[]>();
  for (const plan of [...plans].sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.rowNumber - b.rowNumber)) {
    groups.set(plan.seriesId, [...(groups.get(plan.seriesId) ?? []), plan]);
  }
  return groups;
}

/** 每個計畫目前的設定。 */
export const latestPlans = (plans: InvestPlan[]) => [...planGroups(plans).values()].map((group) => group[group.length - 1]);

export type PlanSnapshot = Pick<InvestSnapshot, 'plans' | 'planPeriods' | 'events'>;
export const planEvents = (events: InvestEvent[], seriesId: string) => events.filter((e) => e.planId === seriesId && !e.removePending);
export const planEnded = (plan: PlanInput, today = todayKey()) => !!plan.endDate && plan.endDate < today;

/** 已處理、逾期、提醒範圍內的期別，加上每個計畫的下一期。 */
export function planItems({ plans, planPeriods, events }: PlanSnapshot, today = todayKey()): PlanItem[] {
  const byPlan = new Map(plans.map((plan) => [plan.id, plan]));
  const periods = new Map(planPeriods.map((period) => [period.id, period]));
  const done = new Map(events.filter((e) => e.planPeriodId && !e.removePending).map((e) => [e.planPeriodId, e]));
  const items = new Map<string, PlanItem>();
  const add = (plan: InvestPlan, dueDate: string) => {
    const id = `${plan.seriesId}:${dueDate}`;
    const period = periods.get(id), event = done.get(id);
    const status = event ? 'completed' : period?.skipped ? 'skipped' : dueDate < today ? 'overdue' : dueDate === today ? 'due'
      : dueDate <= addDays(today, plan.remindDays) ? 'upcoming' : 'future';
    const item: PlanItem = { id, plan, dueDate, status, event, period };
    items.set(id, item);
    return item;
  };
  for (const period of planPeriods) {
    const plan = byPlan.get(period.planId);
    if (plan) add(plan, period.dueDate);
  }
  for (const group of planGroups(plans).values()) {
    group.forEach((plan, index) => {
      if (plan.paused || plan.mode !== 'regular') return;
      const next = group[index + 1]?.effectiveDate;
      for (const date of planDates(plan)) {
        if (next && date >= next) break;
        if (date < plan.effectiveDate) continue;
        const item = items.get(`${plan.seriesId}:${date}`) ?? add(plan, date);
        if (item.status === 'future') break;
      }
    });
  }
  return [...items.values()].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.plan.name.localeCompare(b.plan.name, 'zh-Hant'));
}

/** 到期與逾期提醒；暫停中的計畫不提醒。 */
export function planReminders(snap: PlanSnapshot, today = todayKey(), items = planItems(snap, today)) {
  const paused = new Set(latestPlans(snap.plans).filter((plan) => plan.paused).map((plan) => plan.seriesId));
  return items.filter((item) => ['overdue', 'due', 'upcoming'].includes(item.status) && !paused.has(item.plan.seriesId));
}

/** 執行次數與實際投入只看已成交紀錄；金額依扣款幣別分開，未填實扣的另計筆數。 */
export function planTotals(events: InvestEvent[], seriesId: string, month = '', today = todayKey()) {
  const amounts = new Map<string, number>();
  let count = 0, missing = 0;
  for (const event of planEvents(events, seriesId)) {
    const date = investDate(event);
    if (!date || date > today || !date.startsWith(month)) continue;
    count++;
    if (event.cashAmount == null) missing++;
    else amounts.set(event.cashCurrency, roundMoney((amounts.get(event.cashCurrency) ?? 0) + event.cashAmount, event.cashCurrency));
  }
  return { count, missing, amounts: [...amounts] };
}

/**
 * 計畫期間內可連結的既有買進，日期新的在前；periodPlan 為從某一期連結時該期的計畫設定。
 * （2026-12-29 使用者決定：月份從計畫開始年月到截止年月，無截止日則到目前年月；未選月份列出全部。）
 */
export function planLinkCandidates({ events }: Pick<InvestSnapshot, 'events'>, plan: InvestPlan, periodPlan?: InvestPlan, today = todayKey()) {
  const first = plan.startDate.slice(0, 7), last = (plan.endDate || today).slice(0, 7);
  const months: string[] = [];
  for (let [year, month] = last.split('-').map(Number); ; month === 1 ? (year--, month = 12) : month--) {
    const value = `${year}-${String(month).padStart(2, '0')}`;
    if (!first || value < first) break;
    months.push(value);
  }
  const rows = events.filter((event) => {
    const month = investDate(event).slice(0, 7);
    return !event.removePending && !event.lotteryId && investIsPurchase(event) && event.asset === (periodPlan ?? plan).asset && !!month && month >= first && month <= last &&
      (!event.planId || (!!periodPlan && event.planId === plan.seriesId && !event.planPeriodId));
  }).sort((a, b) => investDate(b).localeCompare(investDate(a)));
  return { months, rows };
}

/** 投資紀錄歸入計畫時的檢查；events 為其他已存的紀錄。 */
export function validatePlanLink(event: InvestEvent, { plans, planPeriods, events }: PlanSnapshot) {
  if (!event.planId) {
    if (event.planPeriodId) throw new Error('請先選擇投資計畫');
    return;
  }
  const versions = plans.filter((plan) => plan.seriesId === event.planId);
  if (!versions.length) throw new Error('找不到投資計畫，請重新整理');
  if (event.lotteryId) throw new Error('股票抽籤的買進不能歸入投資計畫');
  if (!investIsPurchase(event)) throw new Error('只有買進或續期保費可以歸入投資計畫');
  if (!versions.some((plan) => plan.asset === event.asset)) throw new Error('投資標的與計畫不同');
  if (!event.planPeriodId) return;
  if (events.some((row) => row.id !== event.id && !row.removePending && row.planPeriodId === event.planPeriodId)) throw new Error('這一期已有買進紀錄');
  const item = planItems({ plans, planPeriods, events: events.filter((row) => row.id !== event.id) }).find((row) => row.id === event.planPeriodId);
  if (!item || item.plan.seriesId !== event.planId) throw new Error('計畫期別已變更，請重新整理');
  if (item.status === 'skipped') throw new Error('這一期已跳過，請先恢復');
  return item;
}

/** （2026-12-29 使用者決定：帶入計畫的標的、類型、本金、手續費及帳戶，成交資料由使用者確認後才儲存。） */
export function planEventDraft(plan: InvestPlan, asset: InvestAsset | undefined, date: string, periodId = ''): Partial<InvestEvent> {
  const total = roundMoney(plan.amount + plan.fee, plan.currency);
  return {
    kind: asset?.kind === 'policy' ? 'premium' : 'buy', asset: plan.asset, tradeDate: date, cashCurrency: plan.currency,
    fee: plan.fee || null, feeCurrency: plan.fee && asset?.currency && asset.currency !== plan.currency ? plan.currency : '',
    originalAmount: asset?.kind === 'stock' && asset.currency === plan.currency ? plan.amount : null,
    cashAmount: total, planId: plan.seriesId, planPeriodId: periodId,
  };
}
