import { ConflictError, type Backend, type RowValues, type RowUpdate, type TableRow, type TableWrite } from './backend';
import { newId } from './ids';
import { readOrganizationRows, type SharedOrganization } from './shared-organizations';
import { SheetsBackend } from './sheets-backend';
import type { FileKey, TableName } from './schema';

export interface OrganizationDetails extends SharedOrganization {
  foreign: boolean;
  address: string;
  phone: string;
  website: string;
  note: string;
  renameTo: string;
}

const text = (value: unknown) => String(value ?? '').trim();
const active = (row: TableRow) => !row.empty && row.values.deletedAt == null;
function details(row: TableRow): OrganizationDetails {
  const v = row.values;
  return { id: text(v.id), name: text(v.name), kind: text(v.kind) || null, archived: v.archived === true,
    foreign: v.foreign === true, address: text(v.address), phone: text(v.phone), website: text(v.website), note: text(v.note), renameTo: text(v.renameTo) };
}

export function blankOrganization(): OrganizationDetails {
  return { id: '', name: '', kind: null, archived: false, foreign: false, address: '', phone: '', website: '', note: '', renameTo: '' };
}

// 跨 APP 只開啟已存在的試算表，沒有使用過的 APP 不會因瀏覽清單而建立資料檔。
export async function openOrganizationFile(backend: Backend, file: FileKey): Promise<boolean> {
  return !(backend instanceof SheetsBackend) || await backend.openExisting(file);
}

/** 2026-12-19 使用者決定：改名同步已存的正式欄位，手填保單名稱及其他文字內容保留。 */
async function renameReferences(backend: Backend, from: string, to: string, now: number) {
  const files: { file: FileKey; tables: { table: TableName; fields: string[] }[] }[] = [
    { file: 'money', tables: [{ table: 'moneyAccounts', fields: ['org'] }, { table: 'moneyTransactions', fields: ['store'] }, { table: 'moneySettings', fields: ['value'] }] },
    { file: 'health', tables: [{ table: 'healthLabReports', fields: ['place'] }] },
    { file: 'calendar', tables: [{ table: 'calendarEvents', fields: ['startPlace', 'endPlace'] }] },
    { file: 'invest', tables: [{ table: 'investAssets', fields: ['account'] }, { table: 'investEvents', fields: [] }, { table: 'investLotteries', fields: ['broker'] }] },
  ];
  for (const { file, tables } of files) {
    if (!await openOrganizationFile(backend, file)) continue;
    // 舊版投資試算表可能還沒有股票抽籤分頁，先補齊再讀。
    if (file === 'invest' && backend instanceof SheetsBackend) await backend.init(['invest']);
    const snapshots = await Promise.all(tables.map(({ table }) => backend.read(table)));
    const writes: TableWrite[] = tables.map(({ table, fields }, index) => ({ table, update: snapshots[index].filter(active).flatMap((row): RowUpdate[] => {
      if (table === 'investAssets' && row.values.kind === 'policy') return [];
      if (table === 'moneySettings') return row.values.key === 'invest.lotteryBroker' && row.values.value === from ? [{ rowNumber: row.rowNumber, values: { value: to } }] : [];
      const values: RowValues = {};
      for (const field of fields) if (row.values[field] === from) values[field] = to;
      if (table === 'investEvents' && typeof row.values.cashBatchDetails === 'string') {
        try {
          const pending = JSON.parse(row.values.cashBatchDetails);
          if (pending?.store === from) values.cashBatchDetails = JSON.stringify({ ...pending, store: to });
        } catch { /* 無法辨識的舊資料由原 APP 處理。 */ }
      }
      if (table === 'investLotteries' && typeof row.values.cashDraft === 'string') {
        try {
          const pending = JSON.parse(row.values.cashDraft);
          if (pending?.store === from) values.cashDraft = JSON.stringify({ ...pending, store: to });
        } catch { /* 無法辨識的舊資料由原 APP 處理。 */ }
      }
      return Object.keys(values).length ? [{ rowNumber: row.rowNumber, expectId: text(row.values.id), values: { ...values, updatedAt: now } }] : [];
    }) })).filter((write) => write.update!.length > 0);
    if (backend.writeBatch) await backend.writeBatch(writes);
    else for (const write of writes) await backend.update(write.table, write.update!);
  }
}

export class OrganizationDirectoryStore {
  constructor(private backend: Backend) {}

  async load(): Promise<OrganizationDetails[]> {
    return (await readOrganizationRows(this.backend, true)).map(details).sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
  }

  async save(draft: OrganizationDetails, original: OrganizationDetails | null): Promise<string> {
    const save = async () => {
      const name = draft.name.trim();
      if (!name) throw new Error('請填店家／機構名稱');
      const rows = await readOrganizationRows(this.backend, true);
      const row = original && rows.find((item) => text(item.values.id) === original.id);
      const current = row ? details(row) : null;
      const next = { ...draft, name, address: draft.address.trim(), phone: draft.phone.trim(), website: draft.website.trim(), note: draft.note.trim(), renameTo: '' };
      const now = Date.now();
      if (original && !current) throw new ConflictError();
      if (current?.renameTo && current.renameTo !== name) throw new Error('請先完成上次的改名同步');
      if (current && JSON.stringify({ ...current, renameTo: '' }) === JSON.stringify({ ...next, id: current.id })) return current.id;
      if (current && original && JSON.stringify({ ...current, renameTo: '' }) !== JSON.stringify({ ...original, renameTo: '' })) throw new ConflictError();
      if (rows.some((item) => item !== row && (text(item.values.name) === name || text(item.values.renameTo) === name))) throw new Error(`已經有「${name}」`);
      const values: RowValues = { name, kind: next.kind, foreign: next.foreign || null, archived: next.archived || null,
        address: next.address || null, phone: next.phone || null, website: next.website || null, note: next.note || null, renameTo: null, updatedAt: now };
      if (!row || !current) {
        const id = newId(now);
        const sort = Math.max(0, ...rows.map((item) => Number(item.values.sort) || 0)) + 1;
        await this.backend.append('hubOrganizations', [{ ...values, id, sort, createdAt: now }]);
        return id;
      }
      if (name !== current.name) {
        // 跨試算表無法在一個請求內完成；先保留改名目標，再分批更新，失敗後可重試而不重複修改。
        if (!current.renameTo) await this.backend.update('hubOrganizations', [{ rowNumber: row.rowNumber, expectId: current.id, values: { renameTo: name, updatedAt: now } }]);
        await renameReferences(this.backend, current.name, name, now);
      }
      await this.backend.update('hubOrganizations', [{ rowNumber: row.rowNumber, expectId: current.id, values }]);
      return current.id;
    };
    const locks = globalThis.navigator?.locks;
    return locks ? locks.request('life-hub-organizations', save) : save();
  }
}
