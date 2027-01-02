import { addDateDays, calendarParentKey, dateDiffDays, eventOnDate, expandCalendarEvents, findCalendarParent, sortCalendarEvents,
  type CalendarEvent, type CalendarSnapshot, type RecurrenceShift } from './calendar';
import { calendarRecurrenceDates } from './calendar-recurrence';
import { debtAllocatedAmounts } from './debt-repayment';
import { roundMoney, settlementsByAdvance, topCategory, txnCurrency, txnDebtLines, txnMyNet, txnReportCurrency, txnReportLines, txnToForm,
  type MoneySnapshot, type Txn } from './money';

/**
 * 行程與記帳的連結（#35）。連結存在記帳交易的 calendarEventId；重複行程用「這一次」的穩定編號。
 * （2026-12-31 使用者決定：一筆花費只連一個行程；主行程總額包含細項。）
 */
export function findExpenseEvent(snapshot: CalendarSnapshot, key: string | null | undefined): CalendarEvent | undefined {
  if (!key) return undefined;
  const event = findCalendarParent(snapshot, key);
  if (event) return event;
  // 單次行程後來改成重複行程時，原本的連結算在第一次。
  const master = snapshot.recurrenceMasters.find((item) => item.id === key);
  return master && findCalendarParent(snapshot, `repeat:${master.id}:${master.startDate}`);
}

/** 這個行程（含細項）對應的所有連結編號。 */
export function expenseEventKeys(snapshot: CalendarSnapshot, event: CalendarEvent): Set<string> {
  const key = calendarParentKey(event);
  const keys = new Set([key, ...snapshot.events.filter((child) => child.parentEventId === key).map((child) => child.id)]);
  const master = snapshot.recurrenceMasters.find((item) => item.id === event.recurrenceParentId);
  if (master && event.recurrenceInstanceKey === master.startDate) keys.add(master.id);
  return keys;
}

/** （2026-12-31 使用者決定：記帳以下拉選單列出當天行程；含跨日行程與細項，不含已取消、紀念日與台灣休假。） */
export function expenseEventOptions(snapshot: CalendarSnapshot, date: string): { key: string; event: CalendarEvent; child: boolean }[] {
  const longest = Math.max(0, ...snapshot.recurrenceMasters.map((master) => dateDiffDays(master.startDate, master.endDate)));
  const events = sortCalendarEvents(expandCalendarEvents(snapshot, addDateDays(date, -longest), date)
    .filter((event) => !event.systemSource && event.status === 'scheduled' && eventOnDate(event, date)));
  const keys = new Set(events.map(calendarParentKey));
  const under = (key: string) => events.filter((event) => event.parentEventId === key);
  const option = (event: CalendarEvent, child: boolean) => ({ key: calendarParentKey(event), event, child });
  return events.filter((event) => !event.parentEventId || !keys.has(event.parentEventId))
    .flatMap((event) => [option(event, false), ...under(calendarParentKey(event)).map((child) => option(child, true))]);
}

/** 2027-01-02 使用者決定：當日優先，其他日期符合任一已選標籤即可。 */
export function expenseEventOptionGroups(snapshot: CalendarSnapshot, date: string, tagIds: readonly string[], today = date) {
  const newest = (a: { event: CalendarEvent }, b: { event: CalendarEvent }) => b.event.startDate.localeCompare(a.event.startDate);
  const day = expenseEventOptions(snapshot, date).sort(newest);
  const selected = new Set(tagIds);
  if (!selected.size) return { day, related: [] as typeof day };
  const keys = new Set(day.map((item) => item.key));
  const matches = (ids: readonly string[] | undefined) => ids?.some((id) => selected.has(id));
  const masters = snapshot.recurrenceMasters.filter((master) => matches(master.tagIds));
  const events = [...snapshot.events];
  for (const master of masters) {
    const rule = master.recurrence!;
    // 無截止的規則展開至行程起日、記帳日及今天最晚者之後一年；有截止的規則列出全部期別。
    const latestDate = [master.startDate, date, today].sort().at(-1)!;
    const end = rule.end === 'date' ? rule.until! : rule.end === 'count' ? '9999-12-31' : addDateDays(latestDate, 365);
    events.push(...expandCalendarEvents({ ...snapshot, recurrenceMasters: [master] }, master.startDate, end).filter((event) => event.isRecurrenceInstance && !event.recurrenceOverride && event.recurrenceParentId === master.id));
  }
  const related = events.flatMap((event) => {
    const key = calendarParentKey(event);
    if (keys.has(key) || event.systemSource || event.status !== 'scheduled') return [];
    const parent = event.parentEventId ? findCalendarParent(snapshot, event.parentEventId) : undefined;
    if (!matches(event.tagIds) && !matches(parent?.tagIds)) return [];
    keys.add(key);
    return [{ key, event, child: !!event.parentEventId }];
  }).sort(newest);
  return { day, related };
}

/** 選行程時帶入記帳的標籤。（2026-12-31 使用者決定 #94：選細項時，細項自己的標籤加上主行程的標籤。） */
export function expenseEventTagIds(snapshot: CalendarSnapshot, key: string | null | undefined): string[] {
  const event = findExpenseEvent(snapshot, key);
  if (!event) return [];
  const parent = event.parentEventId ? findCalendarParent(snapshot, event.parentEventId) : undefined;
  return [...new Set([...(event.tagIds ?? []), ...(parent?.tagIds ?? [])])];
}

/** 改選行程：移除先前自動帶入的標籤，自己加的保留，再帶入新行程的標籤。（2026-12-31 使用者決定 #94） */
export function switchEventTags(selected: string[], auto: string[], next: string[]) {
  const kept = selected.filter((id) => !auto.includes(id));
  const added = next.filter((id) => !kept.includes(id));
  return { tagIds: [...kept, ...added], auto: added };
}

/** 重複行程整批改期或分段後，原連結編號對應的新編號；不受影響時回傳 null。 */
export function shiftExpenseKey(key: string | null | undefined, { from, to, delta, since, start }: RecurrenceShift): string | null {
  const date = key === from ? start : key?.startsWith(`repeat:${from}:`) ? key.slice(-10) : null;
  return !date || (since && date < since) ? null : `repeat:${to}:${addDateDays(date, delta)}`;
}

export interface CurrencyAmount { currency: string; amount: number }
export interface EventExpenseRow {
  txn: Txn;
  kind: '支出' | '回饋' | '收入';
  /** 我的部分，原幣。 */
  amount: number;
  currency: string;
  /** 我的部分換算台幣；null = 還沒有台幣金額。 */
  twd: number | null;
  estimated: boolean;
}

/** 手續費與回饋沒有各自選行程，跟著原消費。 */
function linkedKey(txn: Txn, byId: Map<string, Txn>) {
  const fee = txn.feeFor ? byId.get(txn.feeFor) : undefined;
  if (fee) return fee.calendarEventId ?? null;
  return (txn.rewardFor && byId.get(txn.rewardFor)?.calendarEventId) || txn.calendarEventId || null;
}

const sorted = (sums: Map<string, number>): CurrencyAmount[] => [...sums].map(([currency, amount]) => ({ currency, amount: roundMoney(amount, currency) }))
  .filter(({ amount }) => amount !== 0)
  .sort((a, b) => (a.currency === 'TWD' ? -1 : b.currency === 'TWD' ? 1 : a.currency.localeCompare(b.currency)));
const add = (sums: Map<string, number>, key: string, amount: number) => sums.set(key, (sums.get(key) ?? 0) + amount);

/**
 * 行程花費合計。（2026-12-31 使用者決定 #39：加總每筆已有的台幣金額；沒有台幣金額的不計入並另列；
 * 預估計入並標示；回饋不扣除；未結清的外幣欠款維持原幣。）還款、轉帳與繳卡費不計入。
 */
export function eventExpenses(snap: ExpenseLedger, keys: ReadonlySet<string>) {
  return summarizeExpenses(snap, (txn, byId) => {
    const key = linkedKey(txn, byId);
    return !!key && keys.has(key);
  });
}

type ExpenseLedger = Pick<MoneySnapshot, 'txns' | 'accounts'>;
/** 日期範圍，空白 = 不限。 */
export interface TagRange { from: string; to: string }

/**
 * 標籤的花費合計（#36）。（2026-12-31 使用者決定：花費本身有標籤，或連到有標籤的行程都計入，同一筆只算一次；
 * 主行程有標籤時，細項的花費也列入。）已取消行程的花費仍計入；換算規則和行程花費相同。
 */
export function tagExpenses(snap: ExpenseLedger, calendar: CalendarSnapshot | null, tagId: string, { from, to }: TagRange = { from: '', to: '' }) {
  const events = new Map<string, boolean>();
  const tagged = (txn: Txn) => {
    if (txn.tagIds.includes(tagId)) return true;
    const key = txn.calendarEventId;
    if (!key || !calendar) return false;
    if (!events.has(key)) events.set(key, expenseEventTagIds(calendar, key).includes(tagId));
    return events.get(key)!;
  };
  return summarizeExpenses(snap, (txn, byId) => {
    if ((from && txn.date < from) || (to && txn.date > to)) return false;
    const fee = txn.feeFor ? byId.get(txn.feeFor) : undefined;
    if (fee) return tagged(fee);
    const purchase = txn.rewardFor ? byId.get(txn.rewardFor) : undefined;
    return tagged(txn) || (!!purchase && tagged(purchase));
  });
}

/** 有這個標籤的行程（含主行程有標籤的細項），新的在前；重複行程合併成一筆，不列已取消與系統行程。 */
export function tagEvents(calendar: CalendarSnapshot, tagId: string, { from, to }: TagRange = { from: '', to: '' }): CalendarEvent[] {
  const has = (event: CalendarEvent) => event.status === 'scheduled' && !event.systemSource && (event.tagIds?.includes(tagId)
    || (!!event.parentEventId && !!findCalendarParent(calendar, event.parentEventId)?.tagIds?.includes(tagId)));
  const masters = calendar.recurrenceMasters.filter(has);
  const series = new Set(masters.map((master) => master.id));
  const events = calendar.events.filter((event) => has(event) && !(event.recurrenceParentId && series.has(event.recurrenceParentId))
    && (!from || event.endDate >= from) && (!to || event.startDate <= to));
  const recurring = masters.filter((master) => {
    if (!from && !to) return true;
    const start = from ? addDateDays(from, -dateDiffDays(master.startDate, master.endDate)) : master.startDate;
    const first = start > master.startDate ? start : master.startDate;
    // 只選開始日時，往後看 10 年內還有沒有下一次。
    return calendarRecurrenceDates(master.recurrence!, master.startDate, first, to || addDateDays(first, 3660)).length > 0;
  });
  return [...events, ...recurring].sort((a, b) => b.startDate.localeCompare(a.startDate) || (a.startTime ?? '').localeCompare(b.startTime ?? ''));
}

function summarizeExpenses(snap: ExpenseLedger, include: (txn: Txn, byId: Map<string, Txn>) => boolean) {
  const byId = new Map(snap.txns.map((txn) => [txn.id, txn]));
  const rows: EventExpenseRow[] = [];
  const own = new Map<string, number>(), paid = new Map<string, number>(), rewards = new Map<string, number>(), income = new Map<string, number>();
  const days = new Map<string, number>(), categories = new Map<string, number>();
  const debts = new Map<string, { person: string; currency: string; net: number }>();
  const allocated = debtAllocatedAmounts(snap.txns);
  const settled = settlementsByAdvance(snap.txns);
  let twd = 0, paidTwd = 0, estimatedTwd = 0, discountTwd = 0;

  for (const txn of snap.txns) {
    if (!include(txn, byId)) continue;
    const { mode } = txnToForm(txn);
    if (mode !== '支出' && mode !== '收入') continue;
    const currency = txnCurrency(txn, snap.accounts);
    const converted = txnReportCurrency(txn, snap.accounts) === 'TWD';
    const sign = mode === '支出' ? 1 : -1;
    const net = txnMyNet(txn), netTwd = txnMyNet(txn, true);
    const amount = roundMoney(sign * (net.expense - net.income), currency);
    const mine = converted ? roundMoney(sign * (netTwd.expense - netTwd.income)) : null;
    const estimated = converted && currency !== 'TWD' && !txn.paidBy && txn.twdStatus === 'estimated';
    const incomeLines = txn.lines.filter((line) => line.kind === '收入');
    const reward = mode === '收入' && (!!txn.rewardFor || (incomeLines.length > 0 && incomeLines.every((line) => /(?:^| \/ )回饋收入(?: \/ |$)/.test(line.category ?? ''))));
    const kind = mode === '支出' ? '支出' : reward ? '回饋' : '收入';
    rows.push({ txn, kind, amount, currency, twd: mine, estimated });

    for (const line of txnDebtLines(txn)) {
      const advance = !!txn.paidBy && line.kind === '我欠他' && line.person === txn.paidBy && settled.has(txn.id);
      const remaining = advance ? 0 : Math.max(0, line.amount - (allocated.get(line.id) ?? 0));
      if (!remaining) continue;
      const id = `${line.person}\u0000${currency}`;
      const debt = debts.get(id) ?? { person: line.person!, currency, net: 0 };
      debt.net += line.kind === '他欠我' ? remaining : -remaining;
      debts.set(id, debt);
    }
    if (kind !== '支出') {
      add(kind === '回饋' ? rewards : income, converted ? 'TWD' : currency, mine ?? amount);
      continue;
    }
    const out = txn.direction === '出' ? 1 : txn.direction === '入' ? -1 : 0;
    add(own, currency, amount);
    add(paid, currency, out * (txn.amount ?? 0));
    if (mine == null) continue;
    twd += mine;
    paidTwd += out * (currency === 'TWD' ? txn.amount ?? 0 : txn.twdAmount ?? 0);
    if (estimated) estimatedTwd += mine;
    add(days, txn.date, mine);
    for (const line of txnReportLines(txn)) {
      if (line.kind === '支出') add(categories, topCategory(line.category ?? '（沒有分類）'), line.amount);
      else if (line.kind === '收入') discountTwd += line.amount;
    }
  }
  rows.sort((a, b) => b.txn.date.localeCompare(a.txn.date) || b.txn.time - a.txn.time);
  return {
    rows,
    /** 自己的實際花費：台幣換算合計，以及各幣別原幣。 */
    twd: roundMoney(twd), own: sorted(own),
    /** 我付出的錢（含幫別人先付的）。 */
    paidTwd: roundMoney(paidTwd), paid: sorted(paid),
    estimatedTwd: roundMoney(estimatedTwd),
    missing: rows.filter((row) => row.kind === '支出' && row.twd == null && (row.amount !== 0 || !!row.txn.amount)),
    rewards: sorted(rewards), income: sorted(income), discountTwd: roundMoney(discountTwd),
    days: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, amount]) => ({ date, amount: roundMoney(amount) })),
    categories: [...categories].map(([name, amount]) => ({ name, amount: roundMoney(amount) })).filter(({ amount }) => amount > 0).sort((a, b) => b.amount - a.amount),
    debts: [...debts.values()].map((debt) => ({ ...debt, net: roundMoney(debt.net, debt.currency) })).filter(({ net }) => net !== 0)
      .sort((a, b) => a.person.localeCompare(b.person, 'zh-Hant') || a.currency.localeCompare(b.currency)),
  };
}

export type EventExpenses = ReturnType<typeof summarizeExpenses>;
