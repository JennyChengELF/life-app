import { describe, expect, it } from 'vitest';
import {
  BODY_TIMINGS,
  bmiInfo,
  bodyTrendAverages,
  mismatchFields,
  pctKgMismatches,
  computeBmi,
  DEFAULT_BODY_FIELDS,
  ConditionStore,
  healthDayCounts,
  healthEntries,
  healthForPerson,
  HealthStore,
  heightAt,
  LocalBackend,
  memoryStorage,
  parseBodyFields,
  parseDateTimeText,
  previousBodyValue,
  WaterStore,
} from '../src';

const at = (s: string) => parseDateTimeText(s)!;
const setup = () => {
  const storage = memoryStorage();
  const b = new LocalBackend(storage);
  return { storage, b, store: new HealthStore(b) };
};

describe('健康家人紀錄', () => {
  it('沿用共用人物；另存顏色，停用仍保留舊紀錄', async () => {
    const { b, store } = setup();
    await b.appendRaw('hubPeople', { name: '媽媽' });
    await b.appendRaw('hubPeople', { name: '本人', isSelf: true });
    const first = await store.load();
    expect(first.availablePeople).toEqual([{ id: expect.any(String), name: '媽媽', fullName: null }]);
    expect(first.people.map((person) => person.name)).toEqual(['我自己']);
    const person = { id: first.availablePeople[0].id, name: '媽媽', color: '#ff9dbd', enabled: true };
    await store.saveRecordPerson(person);
    await store.addBody({ kg: 60 }, at('2026-11-17 08:00'), null, '起床後', person.id);
    const active = await store.load();
    expect(active.people[1]).toEqual(person);

    const [shared] = await b.read('hubPeople');
    await b.update('hubPeople', [{ rowNumber: shared.rowNumber, expectId: person.id, values: { name: '母親' } }]);
    await store.saveRecordPerson({ ...person, enabled: false });
    const stopped = await store.load();
    expect(stopped.people[1]).toEqual({ ...person, name: '母親', enabled: false });
    expect(healthForPerson(stopped, person.id).body[0].kg).toBe(60);
  });

  it('依人物分開日曆、各項量測與報告，也保護綜合、喝水和生理期的個人資料', async () => {
    const { b, store } = setup();
    const date = '2026-11-17';
    const time = at(`${date} 07:00`);
    const later = at(`${date} 08:00`);
    const family = 'family-id';
    await b.appendRaw('healthBodyMeasurements', { time, kg: 50 });
    const familyBodyId = await store.addBody({ kg: 72 }, later, null, '起床後', family);
    await store.addOcc([{ item: '身高', value: 150 }], time);
    await store.addOcc([{ item: '身高', value: 180 }, { item: '腰圍', value: 80 }], time, null, family);
    await store.addBp({ systolic: 121, diastolic: 77, pulse: null }, time, null, family);
    await store.addGlucose({ timing: '空腹', mgdl: 92 }, time, null, family);
    await store.addTemp({ kind: '一般', site: '耳溫', celsius: 36.5 }, time, null, family);
    const { labItems } = await store.load();
    await store.saveLabReport({ date, kind: '健檢', place: null, note: null, personId: family },
      [{ item: '尿酸', value: 5, text: null, refLow: null, refHigh: null }], labItems);
    await b.appendRaw('healthConditionLogs', { date, symptom: '頭暈', note: '我的紀錄' });
    await b.appendRaw('healthConditionLogs', { date, symptom: '頭暈', personId: family, note: '代記' });

    const all = await store.load();
    const own = healthForPerson(all, null);
    const other = healthForPerson(all, family);
    expect(own.body.map(({ kg }) => kg)).toEqual([50]);
    expect(other.body.map(({ kg }) => kg)).toEqual([72]);
    expect(bmiInfo(own.body[0], all).height).toBe(150);
    expect(bmiInfo(other.body[0], all).height).toBe(180);
    expect(own.labResults).toHaveLength(0);
    expect(other.labResults).toHaveLength(1);
    expect(healthDayCounts(own).get(date)).toBe(2);
    expect(healthDayCounts(other).get(date)).toBe(7);
    const calendarEntries = healthEntries(other, date, { separateSizes: true });
    expect(calendarEntries).toHaveLength(7);
    expect(calendarEntries.filter(({ ref }) => ref.kind === 'occ').map(({ ref }) => ref.id))
      .toEqual(other.occ.map(({ id }) => id));
    expect(healthEntries(other, date)).toHaveLength(6);
    expect((await new HealthStore(b, 'hub').load()).body.map(({ kg }) => kg)).toEqual([50]);
    expect((await new WaterStore(b).load()).weights.map(({ kg }) => kg)).toEqual([50]);
    const period = await new ConditionStore(b).load();
    expect(period.weights.map(({ kg }) => kg)).toEqual([50]);
    expect(period.logs.map(({ note }) => note)).toEqual(['我的紀錄']);

    await store.updateBody(other.body[0], { personId: null });
    await store.updateBp(other.bp[0], { systolic: 125, diastolic: 78, pulse: null }, time, null);
    await store.updateOcc(other.occ[0], { personId: null });
    const edited = await store.load();
    expect(healthForPerson(edited, null).body.at(-1)?.id).toBe(familyBodyId);
    expect(healthForPerson(edited, family).bp[0].systolic).toBe(125);
    expect(healthForPerson(edited, family).occ).toHaveLength(1);
  });
});

describe('BMI', () => {
  it('體重 ÷ 身高²，取到小數一位', () => {
    expect(computeBmi(55, 160)).toBe(21.5);
  });

  it('用那個時間點以前最新的身高；之前沒量過就用最早的一筆', async () => {
    const { store } = setup();
    await store.load();
    await store.addOcc([{ item: '身高', value: 160 }], at('2026-01-01 08:00'));
    await store.addOcc([{ item: '身高', value: 158 }], at('2026-06-01 08:00'));
    const s = await store.load();
    expect(heightAt(s, at('2025-12-01 08:00'))).toBe(160);
    expect(heightAt(s, at('2026-03-01 08:00'))).toBe(160);
    expect(heightAt(s, at('2026-07-01 08:00'))).toBe(158);
  });

  it('體重計 BMI 和自動算的差 ≥ 0.2 才提醒；確認不用改後不再提醒', async () => {
    const { store } = setup();
    await store.load();
    await store.addOcc([{ item: '身高', value: 160 }], at('2026-01-01 08:00'));
    await store.addBody({ kg: 55, bmiScale: 21.6 }, at('2026-11-16 07:00'));
    await store.addBody({ kg: 55, bmiScale: 21.8 }, at('2026-11-17 07:00'));
    let s = await store.load();
    expect(bmiInfo(s.body[0], s)).toMatchObject({ computed: 21.5, scale: 21.6, mismatch: false });
    expect(bmiInfo(s.body[1], s).mismatch).toBe(true);
    await store.updateBody(s.body[1], { bmiOk: true });
    s = await store.load();
    expect(bmiInfo(s.body[1], s).mismatch).toBe(false);
    // 改了體重計 BMI → 重新比對
    await store.updateBody(s.body[1], { bmiScale: 22.5 });
    s = await store.load();
    expect(bmiInfo(s.body[1], s).mismatch).toBe(true);
    // 只改備註、數值沒變（畫面儲存會把所有值一起送）→ 不用改的確認要保留
    await store.updateBody(s.body[1], { bmiOk: true });
    s = await store.load();
    await store.updateBody(s.body[1], { kg: 55, bmiScale: 22.5, note: '補備註' });
    s = await store.load();
    expect(bmiInfo(s.body[1], s).mismatch).toBe(false);
    // 改了體重 → 重新比對
    await store.updateBody(s.body[1], { kg: 56 });
    s = await store.load();
    expect(bmiInfo(s.body[1], s).mismatch).toBe(true);
  });

  it('體重 × % 和 kg 差 ≥ 0.3 kg 才提醒；體脂肪、骨骼肌各自確認', async () => {
    const { store } = setup();
    await store.load();
    // 55 × 28% = 15.4
    await store.addBody({ kg: 55, bodyFatPct: 28, bodyFatKg: 15.5, skeletalMusclePct: 25, skeletalMuscleKg: 13.8 }, at('2026-11-16 07:00'));
    await store.addBody({ kg: 55, bodyFatPct: 28, bodyFatKg: 18, skeletalMusclePct: 25, skeletalMuscleKg: 20 }, at('2026-11-17 07:00'));
    let s = await store.load();
    expect(pctKgMismatches(s.body[0])).toEqual([]);
    expect(pctKgMismatches(s.body[1]).map((x) => x.pair.key)).toEqual(['bodyFat', 'skeletalMuscle']);
    expect(pctKgMismatches(s.body[1])[0]).toMatchObject({ kgFromPct: 15.4, pctFromKg: 32.7 });
    expect(mismatchFields(s.body[1], s)).toEqual(['bodyFatPct', 'bodyFatKg', 'skeletalMusclePct', 'skeletalMuscleKg']);
    await store.updateBody(s.body[1], { bodyFatOk: true });
    await store.updateBody(s.body[1], { skeletalMuscleKg: 13.75 });
    s = await store.load();
    expect(pctKgMismatches(s.body[1])).toEqual([]);
    // 改了體脂肪 % → 重新比對
    await store.updateBody(s.body[1], { bodyFatPct: 27 });
    s = await store.load();
    expect(pctKgMismatches(s.body[1]).map((x) => x.pair.key)).toEqual(['bodyFat']);
  });
});

describe('HealthStore', () => {
  it('第一次使用建立預設項目（身高＋11 個圍度）', async () => {
    const { store } = setup();
    const s = await store.load();
    expect(s.items.map((i) => i.name)).toEqual([
      '身高', '胸圍', '上腹圍', '下腹圍', '腰圍', '臀圍', '右大腿', '左大腿', '右小腿', '左小腿', '右手臂', '左手臂',
    ]);
    expect(s.settings.bodyFields).toEqual(DEFAULT_BODY_FIELDS);
  });

  it('記身體量測，小數依項目整理；數值不合理擋下', async () => {
    const { store } = setup();
    await store.addBody({ kg: 55.24, bodyFatPct: 28.15, bodyAge: 40.4, bmrKcal: 1180 }, at('2026-11-17 07:00'));
    const s = await store.load();
    expect(s.body[0]).toMatchObject({ kg: 55.2, bodyFatPct: 28.2, bodyAge: 40, bmrKcal: 1180, date: '2026-11-17', timing: '起床後' });
    await expect(store.addBody({ kg: 55, bodyFatPct: 150 })).rejects.toThrow('體脂肪');
  });

  it('在試算表直接新增的列補上 id；格式錯誤的列入需要補齊', async () => {
    const { b, store } = setup();
    await store.load();
    await b.appendRaw('healthBodyMeasurements', { time: at('2026-11-17 07:00'), kg: 55 });
    await b.appendRaw('healthBodyMeasurements', { time: at('2026-11-17 08:00') });
    await b.appendRaw('healthOccasionalMeasurements', { time: at('2026-11-17 08:00'), item: '腰圍', value: 70 });
    await b.appendRaw('healthOccasionalMeasurements', { time: at('2026-11-17 08:00'), item: '頸圍', value: 30 });
    const s = await store.load();
    expect(s.body).toHaveLength(1);
    expect(s.body[0]).toMatchObject({ createdVia: 'sheet', date: '2026-11-17', timing: '起床後' });
    expect(s.occ.map((o) => o.item)).toEqual(['腰圍']);
    expect(s.issues.map((i) => i.problems[0])).toEqual(['沒有填體重', expect.stringContaining('頸圍')]);
  });

  it('直接在試算表新增身體尺寸項目時補上系統欄位，並接受使用該項目的紀錄', async () => {
    const { b, store } = setup();
    await store.load();
    await b.appendRaw('healthOccasionalItems', { name: '頸圍', unit: 'cm', sort: 12 });
    await b.appendRaw('healthOccasionalItems', { name: '胸圍(下方)', unit: 'cm', sort: 13 });
    await b.appendRaw('healthOccasionalItems', { name: '左手腕', unit: 'cm', sort: 14 });
    await b.appendRaw('healthOccasionalMeasurements', { time: at('2026-01-02 09:00'), item: '頸圍', value: 35 });
    await b.appendRaw('healthOccasionalMeasurements', { time: at('2026-01-02 09:00'), item: '胸圍(下方)', value: 81 });
    await b.appendRaw('healthOccasionalMeasurements', { time: at('2026-01-02 09:00'), item: '左手腕', value: 17 });

    const s = await store.load();

    expect(s.items.slice(-3).map((i) => i.name)).toEqual(['頸圍', '胸圍(下方)', '左手腕']);
    expect(s.items.slice(-3).every((i) => !!i.id)).toBe(true);
    expect(s.occ.map((o) => o.item)).toEqual(['頸圍', '胸圍(下方)', '左手腕']);
    expect(s.issues).toEqual([]);
    const rows = await b.read('healthOccasionalItems');
    expect(rows.slice(-3).every((r) => !!r.values.id && !!r.values.createdAt && !!r.values.updatedAt)).toBe(true);
  });

  it('項目改名，紀錄一起改；有紀錄的項目、身高不能刪', async () => {
    const { store } = setup();
    let s = await store.load();
    const waist = s.items.find((i) => i.name === '腰圍')!;
    await store.addOcc([{ item: '腰圍', value: 70 }], at('2026-11-17 08:00'));
    await store.updateItem(waist, { name: '腰' }, s.items);
    s = await store.load();
    expect(s.occ[0].item).toBe('腰');
    await expect(store.deleteItem(s.items.find((i) => i.name === '腰')!, s.occ)).rejects.toThrow('已經有紀錄');
    await expect(store.deleteItem(s.items[0], s.occ)).rejects.toThrow('身高');
  });

  it('顯示項目設定：體重一定要有、去掉重複和看不懂的', async () => {
    expect(parseBodyFields('bodyFatPct,xx,bodyFatPct,bmi')).toEqual(['kg', 'bodyFatPct', 'bmi']);
    const { store } = setup();
    await store.saveBodyFields(['bmi', 'kg']);
    expect((await store.load()).settings.bodyFields).toEqual(['bmi', 'kg']);
  });
});

describe('身體量測時段與趨勢', () => {
  it('新增與修改都可以選擇量測時段', async () => {
    const { store } = setup();
    await store.load();
    await store.addBody({ kg: 60 }, at('2026-11-01 07:00'), null, '起床後');
    await store.addBody({ kg: 62 }, at('2026-11-01 13:00'), null, '日間');
    await store.addBody({ kg: 59 }, at('2026-11-02 07:00'), null, '起床後');
    let s = await store.load();

    expect(s.body.map((m) => m.timing)).toEqual(['起床後', '日間', '起床後']);
    await store.updateBody(s.body[2], { timing: '日間' });
    s = await store.load();
    expect(s.body[2].timing).toBe('日間');
  });

  it('既有空白時段自動補成起床後，未知時段放入需要補齊', async () => {
    const { b, store } = setup();
    await store.load();
    await b.appendRaw('healthBodyMeasurements', { time: at('2026-11-17 07:00'), kg: 55 });
    await b.appendRaw('healthBodyMeasurements', { time: at('2026-11-17 22:00'), timing: '晚上', kg: 56 });
    const s = await store.load();

    expect(s.body).toHaveLength(1);
    expect(s.body[0].timing).toBe('起床後');
    expect(s.issues.some((issue) => issue.problems.some((problem) => problem.includes('量測時段')))).toBe(true);
  });

  it('升降只比較前一筆相同時段；修改分類後立即重新找前一筆', async () => {
    const { store } = setup();
    await store.load();
    await store.addBody({ kg: 60, bodyFatPct: 30 }, at('2026-11-01 07:00'), null, '起床後');
    await store.addBody({ kg: 62, bodyFatPct: 32 }, at('2026-11-01 13:00'), null, '日間');
    await store.addBody({ kg: 59, bodyFatPct: 29 }, at('2026-11-02 07:00'), null, '起床後');
    let s = await store.load();

    expect(previousBodyValue(s, s.body[2], 'kg')).toBe(60);
    expect(previousBodyValue(s, s.body[2], 'bodyFatPct')).toBe(30);
    expect(previousBodyValue(s, s.body[1], 'kg')).toBeNull();

    await store.updateBody(s.body[2], { timing: '日間' });
    s = await store.load();
    expect(previousBodyValue(s, s.body[2], 'kg')).toBe(62);
    expect(previousBodyValue(s, s.body[2], 'bodyFatPct')).toBe(32);
  });

  it('週平均先算每日平均，只除以有資料的天數，並以星期日至星期六分週', () => {
    const points = [
      { time: at('2026-11-01 07:00'), date: '2026-11-01', timing: '起床後' as const, value: 60 },
      { time: at('2026-11-01 08:00'), date: '2026-11-01', timing: '起床後' as const, value: 62 },
      { time: at('2026-11-07 07:00'), date: '2026-11-07', timing: '起床後' as const, value: 59 },
      { time: at('2026-11-07 22:00'), date: '2026-11-07', timing: '睡前' as const, value: 63 },
      { time: at('2026-11-08 07:00'), date: '2026-11-08', timing: '起床後' as const, value: 58 },
    ];
    const result = bodyTrendAverages(points, 'week');

    expect(result).toEqual([
      expect.objectContaining({ startDate: '2026-11-01', endDate: '2026-11-07', timing: '起床後', value: 60, days: 2 }),
      expect.objectContaining({ startDate: '2026-11-01', endDate: '2026-11-07', timing: '睡前', value: 63, days: 1 }),
      expect.objectContaining({ startDate: '2026-11-08', endDate: '2026-11-14', timing: '起床後', value: 58, days: 1 }),
    ]);
  });

  it('月平均也只除以有資料的天數，且三種時段不混合', () => {
    const points = BODY_TIMINGS.flatMap((timing, index) => [
      { time: at('2026-11-01 07:00'), date: '2026-11-01', timing, value: 60 + index },
      { time: at('2026-11-20 07:00'), date: '2026-11-20', timing, value: 58 + index },
    ]);
    const result = bodyTrendAverages(points, 'month');

    expect(result.map(({ startDate, endDate, timing, value, days }) => ({ startDate, endDate, timing, value, days }))).toEqual([
      { startDate: '2026-11-01', endDate: '2026-11-30', timing: '起床後', value: 59, days: 2 },
      { startDate: '2026-11-01', endDate: '2026-11-30', timing: '日間', value: 60, days: 2 },
      { startDate: '2026-11-01', endDate: '2026-11-30', timing: '睡前', value: 61, days: 2 },
    ]);
  });
});

describe('舊的體重表改名', () => {
  it('healthWeights 的資料搬到身體量測，喝水 APP 也讀得到', async () => {
    const { storage, store } = setup();
    storage.setItem('life.local.healthWeights', JSON.stringify([{ time: at('2026-11-16 07:00'), kg: 60, id: 'OLD1', date: '2026-11-16' }]));
    const s = await store.load();
    expect(s.body.map((m) => m.kg)).toEqual([60]);
    const water = await new WaterStore(new LocalBackend(storage)).load(at('2026-11-17 08:00'));
    expect(water.weights.map((w) => w.kg)).toEqual([60]);
  });
});
