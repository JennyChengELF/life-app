import type { Backend, RowUpdate, TableWrite } from './backend';
import type { CalendarPerson } from './calendar';
import { newId } from './ids';
import { readPersonAnniversaries } from './person-anniversaries';

export async function loadSharedPeople(backend: Backend, now = Date.now(), report?: (rowNumber: number, message: string) => void): Promise<CalendarPerson[]> {
  const people: CalendarPerson[] = [];
  const fixes: RowUpdate[] = [];
  const seen = new Set<string>();
  for (const row of await backend.read('hubPeople')) {
    if (row.empty || row.values.deletedAt != null) continue;
    // （2026-11-25 使用者決定：既有 name 為唯一暱稱，姓名另存，關聯使用 id。）
    const nickname = String(row.values.name ?? '').trim();
    if (!nickname || seen.has(nickname)) report?.(row.rowNumber, nickname ? `人物暱稱「${nickname}」重複` : '人物缺少暱稱');
    if (!nickname) continue;
    seen.add(nickname);
    const currentId = String(row.values.id ?? '').trim();
    const id = currentId || newId(now);
    if (!currentId) fixes.push({ rowNumber: row.rowNumber, expectId: '', values: { id, createdAt: now, updatedAt: now } });
    people.push({
      id, nickname, fullName: String(row.values.fullName ?? '').trim() || null,
      archived: String(row.values.archived).toLowerCase() === 'true', anniversaries: readPersonAnniversaries(row.values),
    });
  }
  if (fixes.length) await backend.update('hubPeople', fixes);
  return people.sort((a, b) => a.nickname.localeCompare(b.nickname, 'zh-Hant'));
}

export async function addSharedPerson(backend: Backend, nickname: string, fullName = ''): Promise<string> {
  const name = nickname.trim();
  if (!name) throw new Error('請填暱稱');
  const rows = (await backend.read('hubPeople')).filter((row) => !row.empty && row.values.deletedAt == null);
  if (rows.some(({ values }) => String(values.name ?? '').trim() === name)) throw new Error(`已經有暱稱「${name}」`);
  const now = Date.now();
  const id = newId(now);
  const sort = rows.reduce((max, { values }) => Math.max(max, Number(values.sort) || 0), 0) + 1;
  await backend.append('hubPeople', [{ id, name, fullName: fullName.trim() || null, sort, createdAt: now, updatedAt: now }]);
  return id;
}

/** 記帳仍以暱稱參照人物，兩張記帳表一次更新，可用相同舊暱稱重試。 */
export async function renameMoneyPersonReferences(backend: Backend, from: string, to: string, now: number) {
  const fields = [['moneyTransactions', 'paidBy'], ['moneyLines', 'person']] as const;
  const rows = await Promise.all(fields.map(([table]) => backend.read(table)));
  const writes: TableWrite[] = fields.map(([table, field], i) => ({
    table,
    update: rows[i].filter((r) => !r.empty && r.values.deletedAt == null && String(r.values[field] ?? '').trim() === from)
      .map(({ rowNumber, values }) => ({ rowNumber, expectId: String(values.id ?? ''), values: { [field]: to, updatedAt: now } })),
  }));
  if (writes.some((w) => w.update?.length)) await backend.writeBatch!(writes);
}
