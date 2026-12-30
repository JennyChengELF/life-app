import { describe, expect, it } from 'vitest';
import { newId } from '../src/ids';
import { LocalBackend, memoryStorage } from '../src/local-backend';
import { LifeNoteStore, noteDateSuggestions, noteFocusInRange, notesForPeople, noteWeek, shiftNoteMentions, type LifeNoteDraft } from '../src/life-notes';

const now = 1_800_000_000_000;
function setup() {
  const backend = new LocalBackend(memoryStorage());
  const store = new LifeNoteStore(backend);
  const draft: LifeNoteDraft = {
    id: newId(now), date: '2026-12-13', content: '@甲 和 @乙 約吃飯', time: '', moodIds: [], unknownMoods: [], details: '', tagIds: [], linkedPeopleIds: [], placeMentions: [], linkedPlaceIds: [],
    mentions: [{ personId: 'a', start: 0, text: '@甲' }, { personId: 'b', start: 5, text: '@乙' }],
    dates: [
      { id: newId(now), startDate: '2026-12-10', endDate: '2026-12-15', focusText: '問候', originalDateText: '' },
      { id: newId(now), startDate: '2026-12-18', endDate: '', focusText: '吃飯', originalDateText: '12/18' },
    ],
  };
  return { backend, store, draft };
}

describe('生活隨記', () => {
  it('可獨立儲存一句話；普通文字不造成日期或人物關聯', async () => {
    const { backend, store, draft } = setup();
    await store.save({ ...draft, content: '突然想吃燒烤，剛想到 12/18 和甲', dates: [], mentions: [] }, null, now);
    const snapshot = await store.load();
    expect(snapshot.notes[0]).toMatchObject({ date: draft.date, peopleIds: [], dates: [] });
    expect(await backend.read('lifeNotePeople')).toEqual([]);
    expect(await backend.read('lifeNoteDates')).toEqual([]);
    expect(await store.load({ peopleIds: [] })).toMatchObject({ notes: [], issues: [] });
  });

  it('以人物編號查任一選取的人，並合併同一筆、多處提及', async () => {
    const { backend, store, draft } = setup();
    await store.save({ ...draft, content: draft.content + '，再問 @甲', mentions: [...draft.mentions,
      { personId: 'a', start: draft.content.length + 4, text: '@甲' }] }, null, now);
    const { notes } = await store.load();
    expect(notes[0].peopleIds).toEqual(['a', 'b']);
    expect(notes[0].mentions).toHaveLength(3);
    expect(notesForPeople(notes, ['a', 'b'])).toHaveLength(1);
    expect(notesForPeople(notes, ['c'])).toEqual([]);
    expect(await backend.read('lifeNotePeople')).toHaveLength(2);
  });

  it('區間與查詢起訖碰到同一天也列出，多個日期各自顯示', async () => {
    const { store, draft } = setup();
    await store.save(draft, null, now);
    const { notes } = await store.load();
    expect(noteFocusInRange(notes, '2026-12-15', '2026-12-18').map(({ date }) => date.focusText)).toEqual(['問候', '吃飯']);
    expect(noteFocusInRange(notes, '2026-12-11', '2026-12-12')).toHaveLength(1);
    expect(noteFocusInRange(notes, '2026-12-16', '2026-12-17')).toEqual([]);
    expect(noteFocusInRange(notes, '2026-12-19', '2026-12-18')).toEqual([]);
    expect(noteWeek('2026-12-18')).toEqual({ start: '2026-12-13', end: '2026-12-19' });
  });

  it('保留未改動的句內連結，並同步軟刪除已移除的關聯', async () => {
    const { backend, store, draft } = setup();
    await store.save(draft, null, now);
    const [original] = (await store.load()).notes;
    const content = original.content.slice(5);
    const mentions = shiftNoteMentions(original.content, content, original.mentions, 0);
    expect(mentions).toEqual([{ personId: 'b', start: 0, text: '@乙' }]);
    await store.save({ ...original, content, mentions, dates: [original.dates[1]] }, original, now + 1000);
    const [updated] = (await store.load()).notes;
    expect(updated.peopleIds).toEqual(['b']);
    expect(updated.dates.map(({ focusText }) => focusText)).toEqual(['吃飯']);
    expect(await backend.read('lifeNotePeople')).toContainEqual(expect.objectContaining({
      values: expect.objectContaining({ personId: 'a', deletedAt: now + 1000 }),
    }));
    await expect(store.remove(original, now + 2000)).rejects.toThrow('剛被修改');
    await store.remove(updated, now + 2000);
    expect((await store.load()).notes).toEqual([]);
    expect((await backend.read('lifeNoteDates')).every(({ values }) => values.deletedAt != null)).toBe(true);
  });

  it('從試算表補登只要日期和內容，無效資料列可回查', async () => {
    const { backend, store } = setup();
    await backend.append('lifeNotes', [{ date: '2026-12-13', content: '測試隨記' }, { date: '2026-02-30', content: '無效日期' }]);
    expect((await store.load({ peopleIds: ['a'] })).notes).toEqual([]);
    expect((await backend.read('lifeNotes'))[0].values.id).toBeFalsy();
    const { notes, issues } = await store.load({ repair: true, now });
    expect(notes).toHaveLength(1);
    expect(issues).toEqual(['lifeNotes 第 3 列的日期、內容或編號有誤']);
    expect((await backend.read('lifeNotes'))[0].values).toMatchObject({ id: notes[0].id, createdVia: 'sheet', updatedAt: now });
  });

  it('提供日期建議並保留原始敘述，拒絕不成立的日期', () => {
    expect(noteDateSuggestions('下週約 12/18，另有 2027-01-01、2027/2/30', '2026-12-13')).toEqual([
      { originalDateText: '下週', startDate: '' },
      { originalDateText: '12/18', startDate: '2026-12-18' },
      { originalDateText: '2027-01-01', startDate: '2027-01-01' },
    ]);
  });
});
