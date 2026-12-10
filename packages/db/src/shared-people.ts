import type { Backend, TableWrite } from './backend';
import { newId } from './ids';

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
