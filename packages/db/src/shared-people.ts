import type { Backend } from './backend';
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
