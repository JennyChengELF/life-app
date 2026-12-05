import { expect, it, vi } from 'vitest';
import { BowelStore, ConditionStore, LocalBackend, bowelNoSpecialObservation, conditionCounts, conditionGroupKey, conditionTimelineTime, judgeBowel, memoryStorage, previewBowelObservationMigration, sortEntries } from '../src';

const date = '2026-12-05';
const time = (value: string) => new Date(`${date}T${value}`).getTime();
const draft = (symptom: string, newId: string, time: number | null = null) => ({ symptom, newId, time, severity: null, note: null });

it('同分鐘或沒填時間仍分組，只修改指定組別，且本人與家人的次數各自計算', async () => {
  const backend = new LocalBackend(memoryStorage());
  const health = new ConditionStore(backend, 'health');
  await health.load();
  const first = [draft('頭痛', 'a', time('08:00')), draft('頭暈', 'b', time('08:15'))];
  await health.saveLogs(date, first, [], { groupId: 'one', groupTime: time('08:00') });
  await health.saveLogs(date, first, [], { groupId: 'one', groupTime: time('08:00') });
  await health.saveLogs(date, [draft('頭痛', 'c', time('08:00'))], [], { groupId: 'two', groupTime: time('08:00') });
  await health.saveLogs(date, [draft('頭痛', 'd')], [], { groupId: 'three' });
  await health.saveLogs(date, [draft('頭痛', 'e')], [], { groupId: 'four' });
  await health.saveLogs(date, [draft('頭痛', 'f')], [], { groupId: 'five', personId: 'family' });
  const rows = (await health.load()).logs;
  expect(rows).toHaveLength(6);
  expect(new Set(rows.map(conditionGroupKey)).size).toBe(5);
  expect(conditionCounts(rows, null).get('頭痛')).toBe(4);
  expect(conditionCounts(rows, 'family').get('頭痛')).toBe(1);
  const period = new ConditionStore(backend, 'period');
  const visible = (await period.load()).logs;
  expect(visible.some((row) => row.personId === 'family')).toBe(false);
  const editedGroup = rows.filter((row) => row.groupId === 'one');
  await health.saveLogs(date, [{ ...editedGroup[0], severity: '中等' }], editedGroup);
  expect((await health.load()).logs.map((row) => row.id).sort()).toEqual(['a', 'c', 'd', 'e', 'f']);
});

it('單次如廁連結可重試、搬到另一天與刪除，舊排便觀察不受共用項目影響', async ({ onTestFinished }) => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(time('12:00'));
  onTestFinished(() => { clock.mockRestore(); });
  const backend = new LocalBackend(memoryStorage());
  const bowel = new BowelStore(backend);
  const conditions = new ConditionStore(backend, 'bowel');
  await conditions.load();
  await bowel.addLog({ symptoms: ['衛生紙有血'] }, time('08:00'), 'bowel-one');
  const context = { bowelId: 'bowel-one' };
  const changes = [
    { ...draft('腹脹', 'a', time('08:00')), useBowelTime: true },
    draft('脹氣', 'b', time('08:15')),
    draft('腸鳴', 'c'),
  ];
  await conditions.saveLogs(date, changes, [], context);
  await conditions.saveLogs(date, changes, [], context);
  const previousDate = '2026-12-04';
  const moved = new Date(`${previousDate}T10:00`).getTime();
  await conditions.moveBowelLogs('bowel-one', moved);
  const rows = (await conditions.load()).logs;
  expect(rows).toHaveLength(3);
  expect(rows.every((row) => row.date === previousDate)).toBe(true);
  expect(rows.find((row) => row.id === 'a')?.time).toBe(moved);
  expect(rows.find((row) => row.id === 'b')?.time).toBe(new Date(`${previousDate}T08:15`).getTime());
  expect(rows.find((row) => row.id === 'c')?.time).toBeNull();
  expect((await bowel.load()).logs[0].symptoms).toEqual(['衛生紙有血']);
  await conditions.deleteBowelLogs('bowel-one');
  expect((await conditions.load()).logs).toEqual([]);
  expect((await bowel.load()).logs).toHaveLength(1);
});

it('舊清單升級保留自訂開關與空白分類，既有症狀列不需有關聯欄位', async () => {
  const backend = new LocalBackend(memoryStorage());
  await backend.appendRaw('healthSettings', { key: 'health.conditionSeedVersion', value: 1 });
  await backend.appendRaw('healthConditionItems', { name: '頭痛', showInPeriod: true, sort: 5 });
  await backend.appendRaw('healthConditionLogs', { date, symptom: '頭痛' });
  const store = new ConditionStore(backend, 'health');
  const first = await store.load();
  expect(first.items.find((item) => item.name === '頭痛')).toMatchObject({ category: null, showInHealth: false, showInPeriod: true, sort: 5 });
  expect(first.items.find((item) => item.name === '暈眩')).toMatchObject({ category: '頭部與神經', showInHealth: true });
  expect(first.items.some((item) => item.name === '腰痛')).toBe(false);
  expect(first.logs).toMatchObject([{ date, symptom: '頭痛', groupId: null, bowelId: null }]);
  expect((await store.load()).items).toHaveLength(first.items.length);
});

it('健康時間軸按本次時間、最早症狀時間排序，無時間置於最後', async () => {
  const store = new ConditionStore(new LocalBackend(memoryStorage()), 'health');
  await store.load();
  await store.saveLogs(date, [draft('頭痛', 'a', time('09:30'))], [], { groupId: 'first', groupTime: time('08:00') });
  await store.saveLogs(date, [draft('腰痛', 'b', time('19:40')), draft('頭暈', 'c', time('19:30'))], [], { groupId: 'second' });
  await store.saveLogs(date, [draft('頭痛', 'd')], [], { groupId: 'untimed' });
  const { logs } = await store.load();
  const entries = ['first', 'second', 'untimed'].map((id) => ({
    id, time: conditionTimelineTime(logs.filter((row) => row.groupId === id)) ?? Number.POSITIVE_INFINITY,
  }));
  expect(entries.map((entry) => entry.time)).toEqual([time('08:00'), time('19:30'), Number.POSITIVE_INFINITY]);
  expect(sortEntries([...entries, { id: 'glucose', time: time('19:27') }]).map((entry) => entry.id))
    .toEqual(['first', 'glucose', 'second', 'untimed']);
});

it('共用排便觀察維持出血提示，預覽合併放屁多並保留既有明細', async () => {
  const backend = new LocalBackend(memoryStorage());
  const bowel = new BowelStore(backend);
  const conditions = new ConditionStore(backend, 'bowel');
  await backend.appendRaw('healthSettings', { key: 'health.conditionSeedVersion', value: 2 });
  await backend.appendRaw('healthConditionItems', { name: '頻繁排氣', showInBowel: true, showInHealth: true, note: '舊提示' });
  await conditions.load();
  await bowel.addLog({ symptoms: ['排氣多', '衛生紙有血'] }, time('08:00'), 'old');
  await bowel.addLog({ symptoms: ['無特殊狀況'] }, time('08:30'), 'normal');
  await bowel.addLog({}, time('09:00'), 'new');
  await conditions.saveLogs(date, [{ ...draft('放屁多', 'a', time('08:00')), severity: '中等', note: '原備註' }], [], { bowelId: 'old' });
  await conditions.saveLogs(date, [draft('衛生紙有血', 'b', time('09:00'))], [], { bowelId: 'new' });
  const before = await conditions.load();
  const snap = await bowel.load();
  expect(before.items.find((item) => item.name === '衛生紙有血')).toMatchObject({ category: '排便觀察', showInHealth: false, showInPeriod: false, showInBowel: true });
  expect(before.items.find((item) => item.name === '放屁多')).toMatchObject({ note: '舊提示' });
  expect(before.items.some((item) => item.name === '頻繁排氣')).toBe(false);
  expect(judgeBowel(snap.logs.find((row) => row.id === 'old')!)?.seeDoctor).toBe(true);
  expect(judgeBowel(snap.logs.find((row) => row.id === 'new')!)?.seeDoctor).toBe(true);
  expect(bowelNoSpecialObservation(snap.logs.find((row) => row.id === 'normal')!)).toBe(true);
  expect(bowelNoSpecialObservation(snap.logs.find((row) => row.id === 'new')!)).toBe(false);
  const preview = previewBowelObservationMigration(snap, before);
  expect(preview.rows).toMatchObject([{ id: 'old', add: ['衛生紙有血'], keep: ['放屁多'] }, { id: 'normal', setNoSpecial: true }]);
  expect((await conditions.load()).logs.find((row) => row.id === 'a')).toMatchObject({ severity: '中等', note: '原備註' });
  expect((await backend.read('bowelLogs'))[0].values.symptoms).toBe('衛生紙有血、排氣多');
});
