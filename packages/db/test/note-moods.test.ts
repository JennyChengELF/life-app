import { describe, expect, it } from 'vitest';
import { LocalBackend, memoryStorage } from '../src/local-backend';
import { LifeNoteStore, noteTitle, type LifeNoteDraft } from '../src/life-notes';
import { dayMoodShares, readNoteTime } from '../src/note-moods';
import { newId } from '../src/ids';

const at = (time: string, date = '2026-12-30') => new Date(`${date}T${time}:00`).getTime();
const now = at('21:00');
async function setup() {
  const backend = new LocalBackend(memoryStorage());
  const store = new LifeNoteStore(backend);
  const { moods } = await store.load({ repair: true, now });
  const id = (name: string) => moods.find((mood) => mood.name === name)!.id;
  const draft = (values: Partial<LifeNoteDraft>): LifeNoteDraft => ({
    id: newId(now), date: '2026-12-30', time: '', content: '', moodIds: [], unknownMoods: [], details: '', tagIds: [],
    mentions: [], linkedPeopleIds: [], placeMentions: [], linkedPlaceIds: [], dates: [], ...values,
  });
  return { backend, store, id, draft };
}

describe('隨記的心情', () => {
  it('第一次載入建立 14 種預設情緒，再次載入不重複建立', async () => {
    const { store, backend } = await setup();
    const { moods, issues } = await store.load({ repair: true, now });
    expect(issues).toEqual([]);
    expect(moods.map((mood) => mood.name)).toEqual(['開心', '平靜', '期待', '感動', '滿足', '普通',
      '生氣', '焦慮', '難過', '疲倦', '煩躁', '無奈', '失望', '孤單']);
    expect(moods.map((mood) => mood.kind).filter((kind) => kind === 'negative')).toHaveLength(8);
    expect(await backend.read('lifeNoteMoods')).toHaveLength(14);
  });

  it('可只記心情；內容和情緒都空白不能儲存', async () => {
    const { store, backend, id, draft } = await setup();
    await store.save(draft({ time: '14:30', moodIds: [id('疲倦'), id('煩躁')] }), null, now);
    const [note] = (await store.load()).notes;
    expect(note).toMatchObject({ content: '', time: '14:30', moodIds: [id('疲倦'), id('煩躁')] });
    expect(noteTitle(note)).toBe('疲倦・煩躁');
    expect((await backend.read('lifeNotes'))[0].values).toMatchObject({ moods: '疲倦、煩躁', time: '14:30' });
    await expect(store.save(draft({ content: ' ', tagIds: ['tag'] }), null, now)).rejects.toThrow('寫一句話或選一個情緒');
  });

  it('同一天由晚到早，沒填時間的用填寫當下的時間排序', async () => {
    const { store, draft } = await setup();
    await store.save(draft({ content: '早上', time: '08:30' }), null, now);
    await store.save(draft({ content: '沒時間' }), null, at('21:00'));
    await store.save(draft({ content: '晚餐', time: '19:20' }), null, at('21:05'));
    await store.save(draft({ content: '睡前', time: '23:00' }), null, at('21:06'));
    // 隔天才補記，仍用補記當下的 20:00 排序。
    await store.save(draft({ content: '補記' }), null, at('20:00', '2026-12-31'));
    const { notes } = await store.load();
    expect(notes.map((note) => note.content)).toEqual(['睡前', '沒時間', '補記', '晚餐', '早上']);
    expect(notes[1].time).toBe('');
  });

  it('每筆等權，同一筆多種情緒按比例分，沒選心情算空白', () => {
    const kinds = (...list: ('positive' | 'neutral' | 'negative')[]) => ({ moods: list.map((kind) => ({ kind })) });
    expect(dayMoodShares([])).toBeNull();
    const mixed = dayMoodShares([kinds('positive', 'negative', 'negative'), kinds('positive')])!;
    expect(mixed.positive).toBeCloseTo(2 / 3);
    expect(mixed.negative).toBeCloseTo(1 / 3);
    const five = dayMoodShares([kinds(), kinds('positive'), kinds('negative'), kinds(), kinds('negative')])!;
    expect(five.positive).toBeCloseTo(0.2);
    expect(five.negative).toBeCloseTo(0.4);
    expect(five.blank).toBeCloseTo(0.4);
    expect(dayMoodShares([kinds()])).toMatchObject({ blank: 1, positive: 0 });
  });

  it('改名後舊紀錄跟著改，舊名稱可再拿來當新的情緒', async () => {
    const { store, backend, id, draft } = await setup();
    await store.save(draft({ content: '加班', moodIds: [id('疲倦')] }), null, now);
    const mood = (await store.load()).moods.find((item) => item.name === '疲倦')!;
    await store.saveMood({ ...mood, name: '累' }, mood, now + 1);
    // 還沒重寫舊紀錄前，也已經對得到新名稱。
    expect((await store.load()).notes[0].moods[0].name).toBe('累');
    await store.saveMood({ id: newId(now), name: '疲倦', kind: 'neutral', archived: false }, null, now + 2);
    const loaded = await store.load({ repair: true, now: now + 3 });
    expect(loaded.notes[0].moods).toMatchObject([{ name: '累', kind: 'negative' }]);
    expect(loaded.issues).toEqual([]);
    expect((await backend.read('lifeNotes'))[0].values.moods).toBe('累');
    await expect(store.saveMood({ ...mood, name: '又改' }, mood)).rejects.toThrow('剛被修改');
  });

  it('改分類後過去的比例跟著變；停用後舊紀錄照常顯示；可調整順序', async () => {
    const { store, id, draft } = await setup();
    await store.save(draft({ moodIds: [id('平靜')] }), null, now);
    const calm = (await store.load()).moods.find((item) => item.name === '平靜')!;
    await store.saveMood({ ...calm, kind: 'neutral', archived: true }, calm, now + 1);
    const { notes, moods } = await store.load();
    expect(dayMoodShares(notes)).toMatchObject({ neutral: 1, positive: 0 });
    expect(notes[0].moods[0]).toMatchObject({ name: '平靜', archived: true });
    expect(moods.filter((mood) => mood.kind === 'neutral').map((mood) => mood.name)).toEqual(['普通', '平靜']);
    await store.sortMoods([calm.id, id('普通')], now + 2);
    expect((await store.load()).moods.filter((mood) => mood.kind === 'neutral').map((mood) => mood.name)).toEqual(['平靜', '普通']);
    await expect(store.saveMood({ id: newId(now), name: '開心', kind: 'negative', archived: false }, null)).rejects.toThrow('已經有情緒');
    await expect(store.saveMood({ id: newId(now), name: '開心、累', kind: 'negative', archived: false }, null)).rejects.toThrow('頓號');
  });

  it('試算表直接打情緒名稱；打錯字提醒修改，不自動新增也不遺失', async () => {
    const { store, backend } = await setup();
    await backend.append('lifeNotes', [
      { date: '2026-12-28', content: '和朋友吃火鍋', moods: '開心, 滿足' },
      { date: '2026-12-28', moods: '開薪、滿足', time: '下午三點' },
    ]);
    const { notes, moods, issues } = await store.load({ repair: true, now });
    expect(moods).toHaveLength(14);
    expect(notes.find((note) => note.content)!.moods.map((mood) => mood.name)).toEqual(['開心', '滿足']);
    expect(issues).toHaveLength(2);
    expect(issues.join()).toContain('（2026-12-28）的情緒「開薪」找不到');
    const typo = notes.find((note) => note.unknownMoods.length)!;
    await store.save({ ...typo, details: '補充' }, typo, now + 1);
    expect((await backend.read('lifeNotes'))[1].values).toMatchObject({ moods: '滿足、開薪', time: '下午三點', details: '補充' });
    const again = (await store.load()).notes.find((note) => note.unknownMoods.length)!;
    await store.save({ ...again, unknownMoods: [], time: '15:00' }, again, now + 2);
    expect((await store.load()).issues).toEqual([]);
  });

  it('試算表的時間格式', () => {
    expect(['14:30', '8:05', '14:30:20', 0.6041666666666666, 0, '', null, '25:00', '下午'].map(readNoteTime))
      .toEqual(['14:30', '08:05', '14:30', '14:30', '00:00', '', '', null, null]);
  });
});
