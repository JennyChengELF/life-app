import { describe, expect, it } from 'vitest';
import {
  addDays, blankAsset, blankInvestEvent, blankPlan, InvestMoney, latestPlans, LocalBackend, memoryStorage, planDates, planEventDraft, planItems, planLinkCandidates, planReminders, planTotals,
  todayKey, validatePlan, type InvestEvent, type PlanInput,
} from '../src';

const plan = (values: Partial<PlanInput>): PlanInput => ({ ...blankPlan('2027-01-01'), name: '計畫', asset: 'a', amount: 3000, fee: 1, ...values });
const take = (input: PlanInput, count: number) => { const out: string[] = []; for (const date of planDates(input)) { out.push(date); if (out.length === count) break; } return out; };
const today = todayKey();
const daily = (values: Partial<PlanInput> = {}) => plan({ cycle: 'days', every: 5, startDate: today, remindDays: 7, ...values });

async function setup() {
  const backend = new LocalBackend(memoryStorage());
  const bridge = new InvestMoney(backend);
  await backend.append('moneyAccounts', [{ id: 'bank', name: '測試銀行', type: '銀行', currency: 'TWD', openingDate: '2020-01-01', openingBalance: 10000 }]);
  for (const [id, kind] of [['a', 'stock'], ['b', 'fund'], ['p', 'policy']] as const) await bridge.investments.saveAsset({ ...blankAsset, id, symbol: id, kind });
  return { backend, bridge, store: bridge.investments };
}
const buy = (values: Partial<InvestEvent>): InvestEvent => ({ ...blankInvestEvent('buy', today), asset: 'a', quantity: 10, price: 298, fee: 1, cashAmount: 2981, ...values });

describe('投資計畫週期', () => {
  it('每週多天、每月多日、每隔 N 月、每年、每隔 N 天；短月份用月底，次月恢復原定日', () => {
    expect(take(plan({ monthDays: [26, 6, 16], startDate: '2027-01-10' }), 4)).toEqual(['2027-01-16', '2027-01-26', '2027-02-06', '2027-02-16']);
    expect(take(plan({ monthDays: [31] }), 4)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
    expect(take(plan({ monthDays: [30, 31], startDate: '2027-02-01' }), 3)).toEqual(['2027-02-28', '2027-03-30', '2027-03-31']);
    expect(take(plan({ cycle: 'weekly', weekdays: [1, 4] }), 3)).toEqual(['2027-01-04', '2027-01-07', '2027-01-11']);
    expect(take(plan({ cycle: 'months', every: 2, startDate: '2027-10-31' }), 3)).toEqual(['2027-10-31', '2027-12-31', '2028-02-29']);
    expect(take(plan({ cycle: 'yearly', startDate: '2028-02-29' }), 2)).toEqual(['2028-02-29', '2029-02-28']);
    expect(take(plan({ cycle: 'days', every: 10, endDate: '2027-01-15' }), 9)).toEqual(['2027-01-01', '2027-01-11']);
  });

  it('保單只支援定期，缺少週期設定時不能儲存', () => {
    expect(() => validatePlan(plan({ mode: 'flexible' }), 'policy')).toThrow('保單');
    expect(() => validatePlan(plan({ cycle: 'weekly' }))).toThrow('星期');
    expect(() => validatePlan(plan({ cycle: 'days', every: 0 }))).toThrow('間隔');
    expect(() => validatePlan(plan({ amount: 0 }))).toThrow('大於 0');
  });
});

describe('投資計畫執行', () => {
  it('提醒依各計畫天數；登記後完成且原定日不變，刪除買進後恢復待處理', async () => {
    const { bridge, store } = await setup();
    const id = await store.savePlan(daily());
    let snap = await store.load();
    expect(planItems(snap).map((item) => [item.dueDate, item.status])).toEqual([[today, 'due'], [addDays(today, 5), 'upcoming'], [addDays(today, 10), 'future']]);
    expect(planReminders(snap, addDays(today, 1))[0]).toMatchObject({ dueDate: today, status: 'overdue' });
    const [item] = planItems(snap);
    const draft = { ...blankInvestEvent(), ...planEventDraft(item.plan, snap.assets[0], today, item.id) };
    expect(draft).toMatchObject({ kind: 'buy', asset: 'a', originalAmount: 3000, fee: 1, cashAmount: 3001 });
    const saved = await bridge.saveStandalone(buy({ planId: id, planPeriodId: item.id, tradeDate: addDays(today, -1) }));
    snap = await store.load();
    expect(planItems(snap)[0]).toMatchObject({ dueDate: today, status: 'completed', event: { id: saved } });
    expect(planItems(snap)[1].dueDate).toBe(addDays(today, 5));
    await expect(bridge.saveStandalone(buy({ planId: id, planPeriodId: item.id }))).rejects.toThrow('已有買進紀錄');
    await expect(store.skipPlanPeriod(item.id)).rejects.toThrow('已有買進紀錄');
    expect(planTotals(snap.events, id)).toEqual({ count: 1, missing: 0, amounts: [['TWD', 2981]] });
    await bridge.remove(snap.events[0]);
    snap = await store.load();
    expect(planItems(snap)[0].status).toBe('due');
    expect(planTotals(snap.events, id).count).toBe(0);
  });

  it('跳過可恢復；修改只影響尚未處理的期別；暫停後停止提醒，恢復後不補暫停期間', async () => {
    const { store } = await setup();
    await store.savePlan(daily());
    const next = addDays(today, 5);
    let snap = await store.load();
    const id = planItems(snap)[1].id;
    await store.skipPlanPeriod(id);
    await store.savePlan({ ...snap.plans[0], amount: 5000 }, snap.plans[0]);
    snap = await store.load();
    expect(planItems(snap).map((item) => [item.dueDate, item.status, item.plan.amount])).toEqual([
      [today, 'due', 5000], [next, 'skipped', 3000], [addDays(today, 10), 'future', 5000]]);
    await expect(store.savePlan(snap.plans[0], snap.plans[0])).rejects.toThrow('已變更');
    await store.skipPlanPeriod(id, false);
    let [current] = latestPlans((await store.load()).plans);
    await store.savePlan({ ...current, paused: true }, current);
    snap = await store.load();
    expect(planReminders(snap)).toEqual([]);
    [current] = latestPlans(snap.plans);
    await store.savePlan({ ...current, paused: false }, current);
    expect(planReminders(await store.load()).map((item) => item.dueDate)).toEqual([today, next]);
  });

  it('開始日在過去時沿用原週期，但只從今天起產生期別', async () => {
    const { store } = await setup();
    await store.savePlan(daily({ startDate: addDays(today, -12) }));
    expect(planItems(await store.load())[0]).toMatchObject({ dueDate: addDays(today, 3), status: 'upcoming' });
  });

  it('定額不定期沒有期別；同日可多筆，既有買進可歸入，標的不同或非買進時拒絕', async () => {
    const { bridge, store } = await setup();
    const id = await store.savePlan(plan({ mode: 'flexible', condition: '低於平均值' }));
    const other = await store.savePlan(plan({ mode: 'flexible', name: '第二個' }));
    await bridge.saveStandalone(buy({ planId: id }));
    await bridge.saveStandalone(buy({ planId: id }));
    const old = await bridge.saveStandalone(buy({ note: '保留' }));
    await store.linkPlan(old, id);
    await expect(store.linkPlan(old, other)).rejects.toThrow('尚未歸入');
    const wrong = await bridge.saveStandalone(buy({ asset: 'b' }));
    await expect(store.linkPlan(wrong, id)).rejects.toThrow('標的與計畫不同');
    await expect(bridge.saveStandalone(buy({ kind: 'sell', planId: id }))).rejects.toThrow('只有買進');
    const snap = await store.load();
    expect(planItems(snap)).toEqual([]);
    expect(planTotals(snap.events, id).count).toBe(3);
    expect(snap.events.find((row) => row.id === old)).toMatchObject({ note: '保留', cashAmount: 2981 });
  });

  it('保單預填續期保費；計畫連結在產生記帳及刪除記帳後保留規則', async () => {
    const { bridge, store } = await setup();
    const id = await store.savePlan(daily({ asset: 'p' }));
    const snap = await store.load();
    const [item] = planItems(snap);
    const draft = { ...blankInvestEvent(), ...planEventDraft(item.plan, snap.assets.find((a) => a.id === 'p'), today, item.id) };
    expect(draft).toMatchObject({ kind: 'premium', originalAmount: null, cashAmount: 3001 });
    const { id: eventId, error } = await bridge.generate({ ...draft, cashDate: today, cashAccount: '測試銀行' });
    expect(error).toBeUndefined();
    const saved = (await store.load()).events[0];
    expect(saved).toMatchObject({ id: eventId, planId: id, planPeriodId: item.id, moneyMode: 'generated' });
    expect((await bridge.money.load()).txns[0].lines.map((line) => line.amount)).toEqual([3000, 1]);
    await bridge.remove(saved);
    expect(planItems(await store.load())[0].status).toBe('due');
  });
});

describe('連結既有投資（#81）', () => {
  it('月份從計畫開始到截止或目前年月；只列期間內尚未歸入的同標的買進', async () => {
    const { store } = await setup();
    await store.savePlan(plan({ startDate: '2026-11-20' }));
    const [saved] = (await store.load()).plans;
    const at = (id: string, tradeDate: string, values: Partial<InvestEvent> = {}) => buy({ id, tradeDate, ...values });
    const events = [at('before', '2026-10-31'), at('first', '2026-11-01'), at('mid', '2027-01-15'), at('after', '2027-03-01'), at('sell', '2027-01-15', { kind: 'sell' }),
      at('other', '2027-01-15', { asset: 'b' }), at('taken', '2027-01-15', { planId: 'x' }), at('own', '2027-01-16', { planId: saved.seriesId }), at('draw', '2027-01-15', { lotteryId: 'l' })];
    const open = planLinkCandidates({ events }, saved, undefined, '2027-02-10');
    expect(open.months).toEqual(['2027-02', '2027-01', '2026-12', '2026-11']);
    expect(open.rows.map((row) => row.id)).toEqual(['mid', 'first']);
    expect(planLinkCandidates({ events }, saved, saved, '2027-02-10').rows.map((row) => row.id)).toEqual(['own', 'mid', 'first']);
    const ended = planLinkCandidates({ events }, { ...saved, endDate: '2026-12-31' }, undefined, '2027-02-10');
    expect([ended.months, ended.rows.map((row) => row.id)]).toEqual([['2026-12', '2026-11'], ['first']]);
    expect(planLinkCandidates({ events }, { ...saved, startDate: '2027-05-01' }, undefined, '2027-02-10')).toEqual({ months: [], rows: [] });
  });

  it('多筆一次寫入且各自保留成交日期；有一筆不符就全部不連結，指定期別只能一筆', async () => {
    const { backend, store } = await setup();
    const id = await store.savePlan(daily());
    const ids: string[] = [];
    for (const tradeDate of ['2026-01-06', '2026-02-06', '2026-03-06']) ids.push(await store.saveEvent(buy({ tradeDate, cashDate: tradeDate })));
    const wrong = await store.saveEvent(buy({ asset: 'b' }));
    await expect(store.linkPlan([...ids, wrong], id)).rejects.toThrow('標的與計畫不同');
    await expect(store.linkPlan(ids, id, `${id}:${today}`)).rejects.toThrow('只能連結一筆');
    await expect(store.linkPlan([], id)).rejects.toThrow('請選擇');
    expect((await store.load()).events.every((row) => !row.planId)).toBe(true);
    const update = backend.update.bind(backend);
    let calls = 0;
    backend.update = async (...args) => { calls++; await update(...args); };
    await store.linkPlan(ids, id);
    expect(calls).toBe(1);
    const linked = (await store.load()).events.filter((row) => row.planId === id);
    expect(linked.map((row) => [row.tradeDate, row.cashDate, row.planPeriodId, row.cashAmount])).toEqual(['2026-01-06', '2026-02-06', '2026-03-06'].map((day) => [day, day, '', 2981]));
  });
});
