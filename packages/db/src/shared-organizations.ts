import type { Backend, RowUpdate, TableRow } from './backend';
import { newId } from './ids';

export interface SharedOrganization {
  id: string;
  name: string;
  kind: string | null;
  archived: boolean;
}

const live = (row: TableRow) => !row.empty && row.values.deletedAt == null;
const nameOf = (row: TableRow) => String(row.values.name ?? '').trim();

function organizationOf(row: TableRow, id = String(row.values.id ?? '').trim()): SharedOrganization {
  return { id, name: nameOf(row), kind: String(row.values.kind ?? '').trim() || null, archived: row.values.archived === true };
}

export async function loadSharedOrganizations(backend: Backend, ensureIds = false): Promise<SharedOrganization[]> {
  const rows = (await backend.read('hubOrganizations')).filter((row) => live(row) && nameOf(row));
  const fixes: RowUpdate[] = [];
  const now = Date.now();
  const organizations = rows.map((row) => {
    const existing = String(row.values.id ?? '').trim();
    if (existing || !ensureIds) return organizationOf(row, existing);
    const id = newId(now);
    fixes.push({ rowNumber: row.rowNumber, expectId: '', values: { id, createdAt: row.values.createdAt ?? now, updatedAt: now } });
    return organizationOf(row, id);
  });
  if (fixes.length) await backend.update('hubOrganizations', fixes);
  return organizations.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
}

export async function addSharedOrganization(backend: Backend, rawName: string, kind: string | null = null, foreign = false): Promise<SharedOrganization> {
  const name = rawName.trim();
  if (!name) throw new Error('請填店家／機構名稱');
  const create = async () => {
    const rows = (await backend.read('hubOrganizations')).filter(live);
    const existing = rows.find((row) => nameOf(row) === name);
    const now = Date.now();
    if (existing) {
      const org = organizationOf(existing);
      if (org.id) return org;
      const id = newId(now);
      await backend.update('hubOrganizations', [{ rowNumber: existing.rowNumber, expectId: '', values: { id, createdAt: existing.values.createdAt ?? now, updatedAt: now } }]);
      return { ...org, id };
    }
    const id = newId(now);
    const sort = rows.reduce((max, row) => Math.max(max, Number(row.values.sort) || 0), 0) + 1;
    await backend.append('hubOrganizations', [{ id, name, kind, sort, foreign: foreign || null, createdAt: now, updatedAt: now }]);
    return { id, name, kind, archived: false };
  };
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request('life-hub-organizations', create) : create();
}
