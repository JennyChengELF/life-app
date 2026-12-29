import type { Backend, RowUpdate, TableRow } from './backend';
import { addSharedOrganization, readOrganizationRows } from './shared-organizations';

/** （2026-12-29 使用者決定：券商機構各設一個共用的預設交割帳戶，折讓比例可留空。） */
export interface BrokerSettings {
  name: string;
  kind: string | null;
  archived: boolean;
  /** 記帳帳戶編號，帳戶改名後仍找得到 */
  accountId: string;
  /** 折讓百分比，例：72 */
  rebateRate: number | null;
}

const text = (value: unknown) => String(value ?? '').trim();

function read(row: TableRow): BrokerSettings {
  const rate = row.values.feeRebateRate;
  return {
    name: text(row.values.name), kind: text(row.values.kind) || null, archived: row.values.archived === true,
    accountId: text(row.values.settlementAccountId),
    rebateRate: typeof rate === 'number' && rate >= 0 && rate <= 100 ? rate : null,
  };
}

export async function loadBrokerSettings(backend: Backend): Promise<BrokerSettings[]> {
  return (await readOrganizationRows(backend)).map(read);
}

export type BrokerSettingsChange = Pick<BrokerSettings, 'name'> & Partial<Pick<BrokerSettings, 'accountId' | 'rebateRate'>>;

/** 只更新有帶入的欄位，多家券商一次寫入。 */
export async function saveBrokerSettings(backend: Backend, changes: BrokerSettingsChange[]) {
  if (changes.some(({ rebateRate: rate }) => rate != null && (!Number.isFinite(rate) || rate < 0 || rate > 100))) {
    throw new Error('折讓比例請填 0 到 100');
  }
  let rows = await readOrganizationRows(backend, true);
  // 標的上手填、還沒有機構資料的券商，第一次設定時補建。
  const missing = changes.filter(({ name }) => !rows.some((row) => text(row.values.name) === name));
  for (const { name } of missing) await addSharedOrganization(backend, name, '證券');
  if (missing.length) rows = await readOrganizationRows(backend, true);
  const now = Date.now();
  const updates = changes.map(({ name, accountId, rebateRate }): RowUpdate => {
    const row = rows.find((item) => text(item.values.name) === name);
    if (!row) throw new Error(`找不到券商「${name}」，請重新整理`);
    return { rowNumber: row.rowNumber, expectId: text(row.values.id), values: {
      ...(accountId !== undefined ? { settlementAccountId: accountId || null } : {}),
      ...(rebateRate !== undefined ? { feeRebateRate: rebateRate } : {}), updatedAt: now,
    } };
  });
  if (updates.length) await backend.update('hubOrganizations', updates);
}
