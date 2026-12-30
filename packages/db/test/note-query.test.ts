import { describe, expect, it } from 'vitest';
import { newId } from '../src/ids';
import { LocalBackend, memoryStorage } from '../src/local-backend';
import { LifeNoteStore, shiftNoteMentions, type LifeNoteDraft } from '../src/life-notes';
import { blankNoteQuery, checkNoteSymbols, findMentionTrigger, hasNoteQuery, noteQueryRange, searchNotes, type NoteQuery } from '../src/note-query';

const now = 1_800_000_000_000;
const symbols = { person: '@', place: '&' };
const blank = (values: Partial<LifeNoteDraft>): LifeNoteDraft => ({
  id: newId(now), date: '2026-12-30', time: '', content: '測試', moodIds: [], unknownMoods: [], details: '', tagIds: [],
  mentions: [], linkedPeopleIds: [], placeMentions: [], linkedPlaceIds: [], dates: [], ...values,
});
const at = (text: string) => findMentionTrigger(text, text.length, symbols);

describe('隨記的地點與查詢', () => {
  it('一筆可有多個地點，刪掉文字就移除關聯，刪除隨記時一起刪除', async () => {
    const backend = new LocalBackend(memoryStorage());
    const store = new LifeNoteStore(backend);
    const content = '在 &公園 散步，去 &鼎泰豐 信義店，再回 &公園';
    const spans = [{ placeId: 'park', start: 2, text: '&公園' }, { placeId: 'food', start: content.indexOf('&鼎'), text: '&鼎泰豐' }, { placeId: 'park', start: content.lastIndexOf('&'), text: '&公園' }];
    for (const { start, text } of spans) expect(content.slice(start, start + text.length)).toBe(text);
    await store.save(blank({ content, placeMentions: spans }), null, now);
    const [note] = (await store.load()).notes;
    expect(note.placeIds).toEqual(['park', 'food']);
    expect(note.placeMentions).toHaveLength(3);
    expect(note.peopleIds).toEqual([]);
    expect(await backend.read('lifeNotePlaces')).toHaveLength(2);

    const next = content.replace('&鼎泰豐', '');
    await store.save({ ...note, content: next, placeMentions: shiftNoteMentions(content, next, note.placeMentions, content.indexOf('&鼎')) }, note, now + 1);
    const [edited] = (await store.load()).notes;
    expect(edited.placeIds).toEqual(['park']);
    expect(edited.placeMentions).toHaveLength(2);
    await store.remove(edited, now + 2);
    expect((await backend.read('lifeNotePlaces')).every(({ values }) => values.deletedAt != null)).toBe(true);
  });

  it('試算表直接填的地點沒有句內位置，仍保留關聯', async () => {
    const backend = new LocalBackend(memoryStorage());
    const store = new LifeNoteStore(backend);
    await store.save(blank({ id: 'note' }), null, now);
    await backend.append('lifeNotePlaces', [{ noteId: 'note', placeId: 'park' }, { noteId: 'missing', placeId: 'park' }]);
    const { notes, issues } = await store.load({ repair: true, now });
    expect(notes[0]).toMatchObject({ placeIds: ['park'], linkedPlaceIds: ['park'], placeMentions: [] });
    expect(issues).toEqual(['lifeNotePlaces 第 3 列的關聯缺漏或重複']);
    await store.save({ ...notes[0], details: '補充' }, notes[0], now + 1);
    expect((await store.load()).notes[0].placeIds).toEqual(['park']);
  });

  it('辨認正在輸入的符號，全形也可以，一般文字不誤判', () => {
    expect(at('和 @小明 在 &大安')).toEqual({ kind: 'place', start: 8, query: '大安' });
    expect(at('在＆大安')).toEqual({ kind: 'place', start: 1, query: '大安' });
    expect(at('和@')).toEqual({ kind: 'person', start: 1, query: '' });
    expect(at('去 &A&W')).toEqual({ kind: 'place', start: 2, query: 'A&W' });
    for (const text of ['去H&M', 'a@b.com', '我 & 你', '&公園，散步', '&公園\n散步', '12/18']) expect(at(text)).toBeNull();
    expect(findMentionTrigger('去 *公園', 5, { person: '@', place: '*' })).toMatchObject({ kind: 'place', query: '公園' });
    expect(findMentionTrigger('去 &公園', 5, { person: '@', place: '*' })).toBeNull();
  });

  it('符號可修改並保存，舊隨記不受影響；相同或不合適的符號不能用', async () => {
    const backend = new LocalBackend(memoryStorage());
    const store = new LifeNoteStore(backend);
    await store.save(blank({ content: '&公園', placeMentions: [{ placeId: 'park', start: 0, text: '&公園' }] }), null, now);
    expect((await store.load()).symbols).toEqual(symbols);
    await store.saveSymbols({ person: '＠', place: '*' }, now);
    await store.saveSymbols({ person: '@', place: '$' }, now + 1);
    expect(await backend.read('lifeNoteSettings')).toHaveLength(2);
    const loaded = await store.load();
    expect(loaded.symbols).toEqual({ person: '@', place: '$' });
    expect(loaded.notes[0]).toMatchObject({ content: '&公園', placeIds: ['park'], placeMentions: [{ start: 0 }] });
    expect(() => checkNoteSymbols({ person: '&', place: '＆' })).toThrow('不能相同');
    for (const place of ['', 'a', '1', '&&', '，', '!', '。']) expect(() => checkNoteSymbols({ person: '@', place })).toThrow('地點快捷符號');
    await backend.update('lifeNoteSettings', [{ rowNumber: 3, values: { value: '@' } }]);
    const broken = await store.load();
    expect(broken.symbols).toEqual(symbols);
    expect(broken.issues[0]).toContain('lifeNoteSettings');
  });

  it('同類符合任一、不同類同時符合；沒有條件不列結果', async () => {
    const store = new LifeNoteStore(new LocalBackend(memoryStorage()));
    const { moods } = await store.load({ repair: true, now });
    const happy = moods.find((mood) => mood.name === '開心')!.id;
    await store.save(blank({ content: '甲吃火鍋', date: '2026-12-01', linkedPeopleIds: ['a'], linkedPlaceIds: ['food'], moodIds: [happy] }), null, now);
    await store.save(blank({ content: '乙散步', date: '2026-12-30', linkedPeopleIds: ['b'], linkedPlaceIds: ['park'], tagIds: ['trip'] }), null, now);
    await store.save(blank({ content: '丙', details: 'Hot Pot 火鍋', date: '2025-12-30', linkedPeopleIds: ['c'] }), null, now);
    const { notes } = await store.load();
    const find = (query: Partial<NoteQuery>) => searchNotes(notes, { ...blankNoteQuery(), ...query }, '2026-12-30').map((note) => note.content[0]).sort().join('');
    expect(find({})).toBe('');
    expect(find({ peopleIds: ['a', 'b'] })).toBe('乙甲');
    expect(find({ peopleIds: ['a', 'b'], moodIds: [happy] })).toBe('甲');
    expect(find({ placeIds: ['food', 'park'], tagIds: ['trip'] })).toBe('乙');
    expect(find({ text: '火鍋' })).toBe('丙甲');
    expect(find({ text: ' 火鍋  hot ' })).toBe('丙');
    expect(find({ text: '火鍋', preset: 'month' })).toBe('甲');
    expect(find({ preset: 'today' })).toBe('乙');
    expect(find({ preset: 'year' })).toBe('乙甲');
    expect(find({ preset: 'custom', end: '2026-12-01' })).toBe('丙甲');
    expect(find({ preset: 'custom', start: '2026-12-01', end: '2026-12-01' })).toBe('甲');
    expect(hasNoteQuery({ ...blankNoteQuery(), preset: 'custom', text: '  ' })).toBe(false);
    expect(noteQueryRange({ preset: 'week', start: '', end: '' }, '2026-12-30')).toEqual({ start: '2026-12-27', end: '2027-01-02' });
  });
});
