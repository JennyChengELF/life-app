import { describe, expect, it } from 'vitest';
import { addSharedOrganization, blankOrganization, LocalBackend, memoryStorage, ORG_KINDS, OrganizationDirectoryStore, TABLES } from '../src';

describe('店家／機構清單', () => {
  it('類別共 20 種、不重複、「其他」在最後，試算表欄位說明同步（2026-12-23、12-30 使用者決定）', () => {
    expect(ORG_KINDS).toHaveLength(20);
    expect(new Set(ORG_KINDS).size).toBe(20);
    expect(ORG_KINDS.slice(9)).toEqual(['交通', '藝文場館', '運動場館', '教育機構', '宗教團體', '旅遊服務', '售票平台', '數位服務', '美容美髮', '地點', '其他']);
    expect(TABLES.hubOrganizations.columns.find((column) => column.name === 'kind')?.label).toBe(`類別（${ORG_KINDS.join('、')}）`);
  });

  it('儲存選填資訊、停用及恢復，保留同一機構編號與原始資料', async () => {
    const backend = new LocalBackend(memoryStorage());
    const directory = new OrganizationDirectoryStore(backend);
    const id = await directory.save({ ...blankOrganization(), name: '測試機構', kind: '餐飲', address: '測試地址', phone: '012345', website: 'https://example.com', foreign: true }, null);
    const original = (await directory.load())[0];
    expect(original).toMatchObject({ id, name: '測試機構', phone: '012345', address: '測試地址', foreign: true });
    await directory.save({ ...original, archived: true, note: '暫停營業' }, original);
    const archived = (await directory.load())[0];
    expect(archived).toMatchObject({ id, archived: true, note: '暫停營業', website: 'https://example.com' });
    await directory.save({ ...archived, archived: false }, archived);
    expect((await directory.load())[0]).toMatchObject({ id, archived: false });
    await expect(directory.save({ ...blankOrganization(), name: '測試機構' }, null)).rejects.toThrow('已經有');
  });

  it('改名同步正式關聯，保留分店、機構編號、非完全相符的文字與保單名稱；部分失敗可以重試', async () => {
    const backend = new LocalBackend(memoryStorage());
    const directory = new OrganizationDirectoryStore(backend);
    const id = await directory.save({ ...blankOrganization(), name: '舊機構', kind: '銀行' }, null);
    await backend.append('moneyAccounts', [{ id: 'account', name: '測試帳戶', org: '舊機構' }]);
    await backend.append('moneyTransactions', [{ id: 'txn', store: '舊機構', branch: '分店', note: '舊機構' }]);
    await backend.append('healthLabReports', [{ id: 'report', place: '舊機構' }]);
    await backend.append('calendarEvents', [{ id: 'event', startPlace: '舊機構', endPlace: '舊機構附近' }, { id: 'route', startPlace: '其他', endPlace: '舊機構' }]);
    await backend.append('investAssets', [{ id: 'asset', account: '舊機構', kind: 'stock' }, { id: 'policy', account: '舊機構', kind: 'policy' }]);
    await backend.append('investEvents', [{ id: 'pending', cashBatchDetails: JSON.stringify({ store: '舊機構', time: 10 }) }]);
    await backend.append('investLotteries', [{ id: 'lottery', asset: 'asset', broker: '舊機構', cashDraft: JSON.stringify({ store: '舊機構' }) }]);
    await backend.append('moneySettings', [{ key: 'invest.lotteryBroker', value: '舊機構' }]);
    await backend.append('bujoTasks', [{ id: 'task', organizationId: id }]);
    const original = (await directory.load())[0];
    const draft = { ...original, name: '新機構' };
    const write = backend.writeBatch.bind(backend);
    let failed = false;
    backend.writeBatch = async (writes) => {
      if (!failed && writes.some((item) => item.table === 'calendarEvents')) { failed = true; throw new Error('連線中斷'); }
      return write(writes);
    };
    await expect(directory.save(draft, original)).rejects.toThrow('連線中斷');
    expect((await directory.load())[0]).toMatchObject({ id, name: '舊機構', renameTo: '新機構' });
    await expect(addSharedOrganization(backend, '新機構')).rejects.toThrow('同步改名');
    await directory.save(draft, original);
    expect(await directory.load()).toEqual([expect.objectContaining({ id, name: '新機構', renameTo: '' })]);
    expect((await backend.read('moneyAccounts'))[0].values.org).toBe('新機構');
    expect((await backend.read('moneyTransactions'))[0].values).toMatchObject({ store: '新機構', branch: '分店', note: '舊機構' });
    expect((await backend.read('healthLabReports'))[0].values.place).toBe('新機構');
    expect((await backend.read('calendarEvents')).map((row) => [row.values.startPlace, row.values.endPlace])).toEqual([['新機構', '舊機構附近'], ['其他', '新機構']]);
    expect((await backend.read('investAssets')).map((row) => row.values.account)).toEqual(['新機構', '舊機構']);
    expect(JSON.parse(String((await backend.read('investEvents'))[0].values.cashBatchDetails))).toEqual({ store: '新機構', time: 10 });
    expect((await backend.read('investLotteries'))[0].values).toMatchObject({ broker: '新機構', cashDraft: JSON.stringify({ store: '新機構' }) });
    expect((await backend.read('moneySettings'))[0].values.value).toBe('新機構');
    expect((await backend.read('bujoTasks'))[0].values.organizationId).toBe(id);
  });
});
