import { describe, expect, it } from 'vitest';
import { CalendarStore, emptyForm, formToTxn, LocalBackend, memoryStorage, MoneyStore, personDirectoryDraft, PersonDirectoryStore, personRelatedCalendar, personRelatedMoney } from '../src';

const choice = (name: string) => ({ id: '', name });

describe('共用人物資料表', () => {
  it('一起儲存群組、自訂資訊與紀念日，用編號連結，改名後兩邊更新', async () => {
    const backend = new LocalBackend(memoryStorage());
    const store = new PersonDirectoryStore(backend);
    await backend.append('hubPeople', [{ name: '測試舊人物' }]);
    const initial = await store.load();
    expect(initial.items).toEqual([]);
    expect(initial.relationTypes).toEqual([]);
    const original = personDirectoryDraft(initial, initial.people[0].id);
    expect(original.id).toBeTruthy();
    const draft = { ...original, groups: [choice('測試群組甲'), choice('測試群組乙')],
      info: [{ item: choice('興趣'), content: '畫畫' }] };
    draft.anniversaries = { ...draft.anniversaries, dates: { ...draft.anniversaries.dates, solarBirthday: '3/5' } };
    expect((await store.load()).groups).toEqual([]);
    await store.save(draft, original);
    const saved = await store.load();
    const [item] = saved.items;
    await store.updateChoice('items', item, { ...item, name: '休閒興趣', sort: 1, archived: true });
    const result = personDirectoryDraft(await store.load(), original.id);
    expect(result.groups).toHaveLength(2);
    expect(result.info[0]).toMatchObject({ item: { id: item.id, name: '休閒興趣', archived: true }, content: '畫畫' });
    expect(result.anniversaries.dates.solarBirthday).toBe('03/05');
    expect((await new CalendarStore(backend).load()).people[0].anniversaries.dates.solarBirthday).toBe('03/05');
  });

  it('名字可日後補上連結；從第二方編輯或移除，使用同一筆關係', async () => {
    const backend = new LocalBackend(memoryStorage());
    const store = new PersonDirectoryStore(backend);
    const parent = { ...personDirectoryDraft(await store.load(), 'parent'), nickname: '人物甲',
      relations: [{ id: 'relation-1', a: { id: 'parent', name: '' }, b: { id: '', name: '人物乙' }, type: choice('媽媽') }] };
    await store.save(parent, null);
    let snapshot = await store.load();
    let original = personDirectoryDraft(snapshot, 'parent');
    expect(original.relations[0].b).toEqual({ id: '', name: '人物乙' });
    await store.save({ ...personDirectoryDraft(snapshot, 'child'), nickname: '人物乙' }, null);
    await store.save({ ...original, relations: [{ ...original.relations[0], b: { id: 'child', name: '' } }] }, original);
    snapshot = await store.load();
    expect(snapshot.relations).toHaveLength(1);
    expect(personDirectoryDraft(snapshot, 'child').relations).toEqual(personDirectoryDraft(snapshot, 'parent').relations);
    const [type] = snapshot.relationTypes;
    await store.updateChoice('relationTypes', type, { ...type, name: '母親' });
    snapshot = await store.load();
    original = personDirectoryDraft(snapshot, 'child');
    expect(original.relations[0].type.name).toBe('母親');
    await store.save({ ...original, relations: [] }, original);
    expect((await store.load()).relations).toEqual([]);
    expect(await backend.read('hubPersonRelations')).toHaveLength(1);
  });

  it('驗證錯誤及過期編輯不寫入新選項', async () => {
    const backend = new LocalBackend(memoryStorage());
    const store = new PersonDirectoryStore(backend);
    const draft = { ...personDirectoryDraft(await store.load(), 'person'), nickname: '人物甲' };
    await expect(store.save({ ...draft, groups: [choice('未儲存')], info: [{ item: choice('未儲存'), content: '' }] }, null)).rejects.toThrow('請填寫');
    expect((await store.load()).groups).toEqual([]);
    await store.save(draft, null);
    const original = personDirectoryDraft(await store.load(), draft.id);
    await store.save({ ...original, note: '別人先改了' }, original);
    await expect(store.save({ ...original, groups: [choice('未儲存')] }, original)).rejects.toThrow('剛被修改過');
    expect((await store.load()).groups).toEqual([]);
  });

  it('行程只查人物編號、帳務只查實際人物欄，人物改暱稱後帳務與欠款仍能查到', async () => {
    const backend = new LocalBackend(memoryStorage());
    const directory = new PersonDirectoryStore(backend);
    const calendar = new CalendarStore(backend);
    const money = new MoneyStore(backend);
    await directory.save({ ...personDirectoryDraft(await directory.load(), 'person'), nickname: '人物甲' }, null);
    const { defaultGroupId } = await calendar.load();
    const event = { groupId: defaultGroupId, parentEventId: null, startDate: '2026-12-10', endDate: '2026-12-10',
      timeType: 'allDay' as const, startTime: null, startTimeZone: null, endTime: null, endTimeZone: null,
      timeMode: 'fixedZone' as const, locationType: null, startPlace: null, endPlace: null, url: null, note: null, status: 'scheduled' as const };
    await calendar.addEvent({ ...event, title: '測試行程', peopleIds: ['person'] }, 'linked-event');
    await calendar.addEvent({ ...event, title: '文字提到人物甲' }, 'text-only');
    await backend.append('moneyAccounts', [{ name: '現金', type: '現金', currency: 'TWD' }]);
    const txn = formToTxn({ ...emptyForm('支出'), account: '現金' });
    await money.saveTxn({ ...txn, amount: 800, lines: [{ kind: '他欠我', person: '人物甲', amount: 800, category: null, budget: null, note: null }] });
    const income = formToTxn({ ...emptyForm('收入'), account: '現金' });
    await money.saveTxn({ ...income, amount: 500, lines: [{ kind: '他還我', person: '人物甲', amount: 500, category: null, budget: null, note: null }] });
    const original = personDirectoryDraft(await directory.load(), 'person');
    await directory.save({ ...original, nickname: '新版暱稱' }, original);
    expect(personRelatedCalendar(await calendar.load(), 'person').map((e) => e.id)).toEqual(['linked-event']);
    const snap = await money.load();
    expect(personRelatedMoney(snap, '人物甲').transactions).toEqual([]);
    const result = personRelatedMoney(snap, '新版暱稱');
    expect(result.transactions).toHaveLength(2);
    expect(result.balances).toEqual([{ person: '新版暱稱', currency: 'TWD', net: 300 }]);
    expect(result.net).toBe(300);
    expect(result.rows.map((row) => row.status).sort()).toEqual(['尚未指定', '未結清']);
    expect(personRelatedMoney(snap, '新版暱稱', 'JPY').net).toBeNull();
  });
});
