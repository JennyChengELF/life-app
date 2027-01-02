import { beforeEach, describe, expect, it } from 'vitest';
import { addTestCategories } from './helpers';
import {
  calendarParentKey, CalendarStore, copyTxnForm, emptyForm, eventExpenses, expandCalendarEvents, expenseEventKeys, expenseEventOptions, expenseEventOptionGroups, expenseEventTagIds, switchEventTags, tagEvents, tagExpenses,
  feeTxnFrom, findExpenseEvent, formToTxn, installmentTxns, LocalBackend, memoryStorage, MoneyStore, parseDateTimeText, shiftExpenseKey, txnToForm,
  type CalendarEventInput, type CalendarRecurrence, type EntryForm,
} from '../src';

const at = (date: string) => parseDateTimeText(`${date} 12:00`)!;
let backend: LocalBackend, calendar: CalendarStore, money: MoneyStore;
const day = (title: string, startDate: string, endDate = startDate, values: Partial<CalendarEventInput> = {}): CalendarEventInput => ({
  title, groupId: '', parentEventId: null, timeType: 'allDay', startDate, startTime: null, startTimeZone: null, endDate, endTime: null, endTimeZone: null,
  timeMode: 'fixedZone', locationType: null, startPlace: null, endPlace: null, url: null, note: null, status: 'scheduled', ...values,
});
const addEvent = async (input: CalendarEventInput) => calendar.addEvent({ ...input, groupId: (await calendar.load()).defaultGroupId });
const spend = (values: Partial<EntryForm>, date = '2026-12-21') => money.saveTxn(formToTxn({ ...emptyForm('支出', at(date)), account: '現金', ...values }));
const cat = (amount: number, category = '食') => [{ category, amount }];

beforeEach(async () => {
  backend = new LocalBackend(memoryStorage());
  calendar = new CalendarStore(backend);
  money = new MoneyStore(backend);
  await money.load();
  await addTestCategories(money);
  await backend.append('moneyAccounts', [{ id: 'cash', name: '現金', type: '現金', currency: 'TWD', createdAt: 1, updatedAt: 1 },
    { id: 'yen', name: '日圓', type: '現金', currency: 'JPY', createdAt: 1, updatedAt: 1 }]);
  await backend.append('hubPeople', [{ id: 'mei', name: '小美', createdAt: 1, updatedAt: 1 }]);
});

describe('行程與記帳連結', () => {
  it('當日優先，其他日期任一標籤符合、繼承主行程標籤、去重並由新到舊', async () => {
    const current = await addEvent(day('當日', '2027-01-02', undefined, { tagIds: ['a'] }));
    const parent = await addEvent(day('主行程', '2027-01-04', '2027-01-05', { tagIds: ['b'] }));
    const child = await addEvent(day('細項', '2027-01-05', undefined, { parentEventId: parent }));
    const old = await addEvent(day('舊行程', '2026-12-01', undefined, { tagIds: ['a', 'b'] }));
    await addEvent(day('取消', '2027-01-06', undefined, { tagIds: ['a'], status: 'cancelled' }));
    await addEvent(day('無關', '2027-01-07'));
    const result = expenseEventOptionGroups(await calendar.load(), '2027-01-02', ['a', 'b']);
    expect(result.day.map((item) => item.key)).toEqual([current]);
    expect(result.related.map((item) => item.key)).toEqual([child, parent, old]);
  });

  it('主行程及細項的票券資訊獨立保存，取消勾選清除欄位', async () => {
    const parent = await addEvent(day('演出', '2027-01-02', undefined, { ticketEnabled: true, ticketPrice: 1200, ticketCurrency: 'TWD', ticketSeat: 'A 區 11 排 84 號' }));
    const child = await addEvent(day('細項', '2027-01-02', undefined, { parentEventId: parent, ticketEnabled: true, ticketPrice: 0, ticketCurrency: 'JPY' }));
    const snap = await calendar.load();
    const first = snap.events.find((event) => event.id === parent)!;
    expect(first).toMatchObject({ ticketEnabled: true, ticketPrice: 1200, ticketCurrency: 'TWD', ticketSeat: 'A 區 11 排 84 號' });
    expect(snap.events.find((event) => event.id === child)).toMatchObject({ ticketEnabled: true, ticketPrice: 0, ticketCurrency: 'JPY' });
    await calendar.updateEvent(first, { ...first, ticketEnabled: false });
    expect((await calendar.load()).events.find((event) => event.id === parent)).toMatchObject({ ticketEnabled: false, ticketPrice: null, ticketCurrency: null, ticketSeat: null });
  });
  it('下拉列出當天行程：含跨日與細項，不含已取消與其他日', async () => {
    const trip = await addEvent(day('東京', '2026-12-20', '2026-12-24'));
    const child = await addEvent(day('迪士尼', '2026-12-21', undefined, { parentEventId: trip }));
    const dinner = await addEvent(day('晚餐', '2026-12-21'));
    await addEvent(day('取消', '2026-12-21', undefined, { status: 'cancelled' }));
    await addEvent(day('別天', '2026-12-22'));
    const snap = await calendar.load();
    expect(expenseEventOptions(snap, '2026-12-21').map(({ key, child }) => [key, child])).toEqual([[trip, false], [child, true], [dinner, false]]);
    expect(expenseEventOptions(snap, '2026-12-25')).toEqual([]);
  });

  it('選細項帶入細項與主行程的標籤；改選時只移除自動帶入的', async () => {
    const trip = await addEvent(day('東京', '2026-12-20', '2026-12-24', { tagIds: ['tokyo'] }));
    const child = await addEvent(day('迪士尼', '2026-12-21', undefined, { parentEventId: trip, tagIds: ['fun'] }));
    const bare = await addEvent(day('午餐', '2026-12-21', undefined, { parentEventId: trip, tagIds: [] }));
    const snap = await calendar.load();
    expect(expenseEventTagIds(snap, child)).toEqual(['fun', 'tokyo']);
    expect(expenseEventTagIds(snap, bare)).toEqual(['tokyo']);
    expect(expenseEventTagIds(snap, null)).toEqual([]);
    const first = switchEventTags(['food'], [], ['tokyo']);
    expect(first).toEqual({ tagIds: ['food', 'tokyo'], auto: ['tokyo'] });
    expect(switchEventTags(first.tagIds, first.auto, ['mei'])).toEqual({ tagIds: ['food', 'mei'], auto: ['mei'] });
    expect(switchEventTags(first.tagIds, first.auto, [])).toEqual({ tagIds: ['food'], auto: [] });
    // 選行程前就自己加的同名標籤，改選後仍保留。
    const own = switchEventTags(['tokyo'], [], ['tokyo']);
    expect(switchEventTags(own.tagIds, own.auto, []).tagIds).toEqual(['tokyo']);
  });

  it('連結可存檔、修改與取消；複製不帶連結，手續費與分期帶連結', async () => {
    const id = await spend({ cats: cat(100), calendarEventId: 'e1' });
    let txn = (await money.load()).txns.find((item) => item.id === id)!;
    expect(txn.calendarEventId).toBe('e1');
    expect(copyTxnForm(txn, at('2026-12-22')).calendarEventId).toBeUndefined();
    const input = formToTxn(txnToForm(txn));
    expect(feeTxnFrom(input, 2, null).calendarEventId).toBe('e1');
    expect(installmentTxns(input, 2, [{ name: '現金', currency: 'TWD' }]).map((part) => part.calendarEventId)).toEqual(['e1', 'e1']);
    const { calendarEventId, ...untouched } = input;
    await money.saveTxn(untouched, txn);
    txn = (await money.load()).txns.find((item) => item.id === id)!;
    expect(txn.calendarEventId).toBe('e1');
    await money.saveTxn({ ...input, calendarEventId: null }, txn);
    expect((await money.load()).txns.find((item) => item.id === id)!.calendarEventId).toBeNull();
  });

  it('主行程包含細項，細項只算自己；還款與轉帳不計入', async () => {
    const trip = await addEvent(day('東京', '2026-12-20', '2026-12-24'));
    const child = await addEvent(day('迪士尼', '2026-12-21', undefined, { parentEventId: trip }));
    await spend({ cats: cat(1000), calendarEventId: trip }, '2026-12-20');
    await spend({ cats: cat(300), shares: [{ person: '小美', amount: 200 }], calendarEventId: child });
    await spend({ cats: cat(999) });
    const transfer = await money.saveTxn(formToTxn({ ...emptyForm('轉帳', at('2026-12-21')), account: '現金', toAccount: '日圓', amount: 50, toAmount: 200 }));
    await backend.update('moneyTransactions', [{ rowNumber: (await money.load()).txns.find((txn) => txn.id === transfer)!.rowNumber, values: { calendarEventId: trip } }]);
    const snap = await calendar.load(), ledger = await money.load();
    const event = (id: string) => snap.events.find((item) => item.id === id)!;
    const all = eventExpenses(ledger, expenseEventKeys(snap, event(trip)));
    expect(all).toMatchObject({ twd: 1300, paidTwd: 1500, estimatedTwd: 0, missing: [], debts: [{ person: '小美', currency: 'TWD', net: 200 }],
      days: [{ date: '2026-12-20', amount: 1000 }, { date: '2026-12-21', amount: 300 }], categories: [{ name: '食', amount: 1300 }] });
    expect(all.rows).toHaveLength(2);
    expect(eventExpenses(ledger, expenseEventKeys(snap, event(child)))).toMatchObject({ twd: 300, paidTwd: 500 });
  });

  it('台幣換算：預估計入並標示，沒有台幣金額的另列，回饋不扣除，外幣欠款維持原幣', async () => {
    const foreign = { origCurrency: 'JPY', calendarEventId: 'e1' };
    const purchase = await spend({ ...foreign, cats: cat(10000), twdAmount: 2150, twdStatus: 'estimated' });
    await spend({ ...foreign, cats: cat(1000), twdAmount: 210, twdStatus: 'final' });
    const missing = await spend({ account: '日圓', cats: cat(3000), shares: [{ person: '小美', amount: 5000 }], calendarEventId: 'e1' });
    await money.saveTxn(formToTxn({ ...emptyForm('收入', at('2026-12-28')), account: '現金', cats: [{ category: '薪資', amount: 300 }], rewardFor: purchase }));
    const result = eventExpenses(await money.load(), new Set(['e1']));
    expect(result).toMatchObject({ twd: 2360, estimatedTwd: 2150, own: [{ currency: 'JPY', amount: 14000 }], rewards: [{ currency: 'TWD', amount: 300 }],
      debts: [{ person: '小美', currency: 'JPY', net: 5000 }] });
    expect(result.missing.map((row) => row.txn.id)).toEqual([missing]);
  });

  it('朋友先付：自己的花費計入、付款不計，未結清為我欠他', async () => {
    await spend({ account: null, paidBy: '小美', cats: cat(400), calendarEventId: 'e1' });
    expect(eventExpenses(await money.load(), new Set(['e1']))).toMatchObject({ twd: 400, paidTwd: 0, debts: [{ person: '小美', net: -400 }] });
  });

  it('手續費跟著原消費，原消費取消連結後不再計入', async () => {
    const id = await spend({ cats: cat(100), calendarEventId: 'e1' });
    let ledger = await money.load();
    const purchase = ledger.txns.find((txn) => txn.id === id)!;
    await money.saveTxn({ ...formToTxn({ ...txnToForm(purchase), cats: cat(2) }), feeFor: id });
    expect(eventExpenses(await money.load(), new Set(['e1'])).twd).toBe(102);
    await money.saveTxn({ ...formToTxn(txnToForm(purchase)), calendarEventId: null }, purchase);
    ledger = await money.load();
    expect(eventExpenses(ledger, new Set(['e1'])).rows).toEqual([]);
  });
});

describe('標籤彙總', () => {
  it('花費本身或行程有標籤都計入，只算一次；細項跟主行程；已取消行程不列出但花費計入', async () => {
    const trip = await addEvent(day('東京', '2026-12-20', '2026-12-24', { tagIds: ['tokyo'] }));
    const child = await addEvent(day('迪士尼', '2026-12-21', undefined, { parentEventId: trip, tagIds: [] }));
    const cancelled = await addEvent(day('取消的展覽', '2026-12-22', undefined, { tagIds: ['tokyo'], status: 'cancelled' }));
    await addEvent(day('別的', '2026-12-22'));
    await spend({ cats: cat(100), tagIds: ['tokyo'], calendarEventId: trip });
    await spend({ cats: cat(200), calendarEventId: child });
    await spend({ cats: cat(400), tagIds: ['tokyo'] }, '2026-11-05');
    await spend({ cats: cat(800), calendarEventId: cancelled });
    await spend({ cats: cat(5000), tagIds: ['other'] });
    const snap = await calendar.load(), ledger = await money.load();
    expect(tagEvents(snap, 'tokyo').map((event) => event.id)).toEqual([child, trip]);
    expect(tagExpenses(ledger, snap, 'tokyo')).toMatchObject({ twd: 1500, rows: { length: 4 } });
    expect(tagExpenses(ledger, null, 'tokyo').twd).toBe(500);
    expect(tagExpenses(ledger, snap, 'tokyo', { from: '2026-12-01', to: '' }).twd).toBe(1100);
    expect(tagEvents(snap, 'tokyo', { from: '2026-12-22', to: '' }).map((event) => event.id)).toEqual([trip]);
  });

  it('重複行程合併成一筆，依日期範圍判斷，各次花費計入', async () => {
    const id = await addEvent(day('瑜伽', '2026-12-07', undefined, { tagIds: ['gym'], recurrence: { frequency: 'weekly', interval: 1, weekDays: [1], end: 'never' } }));
    await spend({ cats: cat(300), calendarEventId: `repeat:${id}:2026-12-14` });
    const snap = await calendar.load();
    expect(tagEvents(snap, 'gym').map((event) => event.id)).toEqual([id]);
    expect(tagEvents(snap, 'gym', { from: '2026-12-15', to: '2026-12-20' })).toEqual([]);
    expect(tagEvents(snap, 'gym', { from: '2027-02-01', to: '' })).toHaveLength(1);
    expect(tagExpenses(await money.load(), snap, 'gym').twd).toBe(300);
  });
});

describe('重複行程的連結', () => {
  const weekly: CalendarRecurrence = { frequency: 'weekly', interval: 1, weekDays: [1], end: 'never' };
  const occurrence = async (date: string) => expandCalendarEvents(await calendar.load(), date, date).find((event) => event.startDate === date)!;

  it('只連當天那一次，個別修改後仍有效', async () => {
    await addEvent(day('瑜伽', '2026-12-07', undefined, { recurrence: weekly }));
    const event = await occurrence('2026-12-14'), key = calendarParentKey(event);
    expect(expenseEventOptions(await calendar.load(), '2026-12-14').map((option) => option.key)).toEqual([key]);
    await calendar.updateRecurringEvent(event, { ...event, title: '改名' }, 'single');
    expect(findExpenseEvent(await calendar.load(), key)?.title).toBe('改名');
    expect(expenseEventKeys(await calendar.load(), await occurrence('2026-12-21')).has(key)).toBe(false);
  });

  it('整批改期及「這一次和之後」分段，連結跟著移動，之前的不變', async () => {
    await addEvent(day('瑜伽', '2026-12-07', undefined, { recurrence: weekly }));
    const early = calendarParentKey(await occurrence('2026-12-07')), late = calendarParentKey(await occurrence('2026-12-21'));
    const a = await spend({ cats: cat(100), calendarEventId: early }), b = await spend({ cats: cat(200), calendarEventId: late });
    const linked = async (id: string) => findExpenseEvent(await calendar.load(), (await money.load()).txns.find((txn) => txn.id === id)!.calendarEventId)?.startDate;

    const second = await occurrence('2026-12-14');
    const shift = await calendar.updateRecurringEvent(second, { ...second, startDate: '2026-12-15', endDate: '2026-12-15', recurrence: { ...weekly, weekDays: [2] } }, 'future');
    expect(await money.moveCalendarLinks(shift!)).toBe(1);
    expect([await linked(a), await linked(b)]).toEqual(['2026-12-07', '2026-12-22']);

    const moved = await occurrence('2026-12-22');
    const all = await calendar.updateRecurringEvent(moved, { ...moved, startDate: '2026-12-23', endDate: '2026-12-23', recurrence: { ...weekly, weekDays: [3] } }, 'all');
    expect(await money.moveCalendarLinks(all!)).toBe(1);
    expect(await linked(b)).toBe('2026-12-23');
  });

  it('單次行程改成重複後，原連結算在第一次', async () => {
    const id = await addEvent(day('課程', '2026-12-07'));
    const event = (await calendar.load()).events.find((item) => item.id === id)!;
    await calendar.updateEvent(event, { ...event, recurrence: weekly });
    const snap = await calendar.load();
    expect(findExpenseEvent(snap, id)?.startDate).toBe('2026-12-07');
    expect(expenseEventKeys(snap, await occurrence('2026-12-07')).has(id)).toBe(true);
    expect(expenseEventKeys(snap, await occurrence('2026-12-14')).has(id)).toBe(false);
    expect(shiftExpenseKey(id, { from: id, to: 'n', delta: 1, start: '2026-12-07' })).toBe('repeat:n:2026-12-08');
    expect(findExpenseEvent(snap, '已刪除')).toBeUndefined();
  });
});
