import { afterEach, expect, it, vi } from 'vitest';
import { blankAsset, InvestStore, memoryStorage, RETIRED_INVEST_PASTE_SHEETS, SCHEMA_VERSION, SheetsBackend, TABLES, tablesOfFile, UsageStore, type GoogleAuth } from '../src';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

function oldCalendarSheet(failWrite = false) {
  const storage = memoryStorage();
  storage.setItem('life.sheetId.calendar', 'test-id');
  storage.setItem('life.folderId', 'test-folder');
  storage.setItem('life.marked.test-id', '1');
  storage.setItem('life.filed.test-id', '1');
  vi.stubGlobal('localStorage', storage);
  const calls: { operation: string; body: any }[] = [];
  const tables = tablesOfFile('calendar');
  const eventColumns = TABLES.calendarEvents.columns.map(({ name }) => name);
  const initialColumns = 34;
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const operation = url.pathname.split('/test-id').at(-1)!;
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    if (url.hostname !== 'sheets.googleapis.com') return Response.json({ id: 'test-folder', trashed: false });
    if (operation === '') return Response.json({ sheets: [
      ...tables.map((title, sheetId) => ({ properties: { title, sheetId,
        gridProperties: { columnCount: title === 'calendarEvents' ? initialColumns : 26 } } })),
      { properties: { title: '說明', sheetId: 20, gridProperties: { columnCount: 26 } } },
    ] });
    if (operation === '/values:batchGet') return Response.json({ valueRanges: tables.map((name) => ({
      values: [name === 'calendarEvents' ? eventColumns.slice(0, initialColumns) : TABLES[name].columns.map(({ name }) => name)],
    })) });
    calls.push({ operation, body });
    if (failWrite && operation === '/values:batchUpdate') {
      return Response.json({ error: { message: 'Invalid data[0]: Range exceeds grid limits' } }, { status: 400 });
    }
    return Response.json({});
  }));
  const backend = new SheetsBackend({ getToken: () => 'test-token' } as GoogleAuth);
  return { backend, calls, eventColumns, initialColumns, sheetId: tables.indexOf('calendarEvents') };
}

it('舊行事曆工作表先擴充欄數，再寫入缺漏的欄名', async () => {
  const { backend, calls, eventColumns, initialColumns, sheetId } = oldCalendarSheet();
  await backend.init(['calendar']);
  expect(calls[0]).toEqual({ operation: ':batchUpdate', body: { requests: [
    { appendDimension: { sheetId, dimension: 'COLUMNS', length: eventColumns.length - initialColumns } },
  ] } });
  const result = calls.find(({ operation }) => operation === '/values:batchUpdate');
  expect(result?.body.data[0]).toEqual({ range: "'calendarEvents'!AI1", values: [eventColumns.slice(initialColumns)] });
});

it('使用追蹤讀取記帳前，會先補上舊記帳試算表缺少的連結欄位', async () => {
  const storage = memoryStorage();
  storage.setItem('life.sheetId.money', 'test-id');
  vi.stubGlobal('localStorage', storage);
  const tables = tablesOfFile('money'), written: { range: string; values: unknown[][] }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input);
    if (url.hostname !== 'sheets.googleapis.com') return Response.json({ id: 'test-folder', trashed: false, parents: [] });
    const operation = url.pathname.split('/test-id').at(-1)!;
    if (operation === '') return Response.json({ sheets: [...tables, '說明'].map((title, sheetId) => ({ properties: { title, sheetId, gridProperties: { columnCount: 60 } } })) });
    if (operation === '/values:batchGet') return Response.json({ valueRanges: url.searchParams.getAll('ranges').map((range) => {
      const table = tables.find((name) => range.includes(`'${name}'`))!;
      return { values: [TABLES[table].columns.map(({ name }) => name).filter((name) => name !== 'usageItemId')] };
    }) });
    if (operation === '/values:batchUpdate') written.push(...JSON.parse(String(init.body)).data);
    return Response.json({});
  }));
  const ledger = await new UsageStore(new SheetsBackend({ getToken: () => 'test-token' } as GoogleAuth)).loadLedger();
  expect(ledger.available).toBe(true);
  expect(written.filter(({ range }) => range.startsWith("'moneyLines'"))).toEqual([{ range: expect.any(String), values: [['usageItemId']] }]);
});

it('Google 只回傳寫入索引時，也會顯示試算表與工作表名稱', async () => {
  const { backend } = oldCalendarSheet(true);
  await expect(backend.init(['calendar'])).rejects.toThrow('生活APP-行事曆／calendarEvents');
});

it('投資初始化只移除舊貼上區，重試可沿用原交易表', async () => {
  const storage = memoryStorage();
  storage.setItem('life.sheetId.invest', 'test-invest');
  storage.setItem('life.folderId', 'test-folder');
  storage.setItem('life.marked.test-invest', '1');
  storage.setItem('life.filed.test-invest', '1');
  storage.setItem('life.dateFormats.test-invest.23', '1');
  vi.stubGlobal('localStorage', storage);
  const active = tablesOfFile('invest');
  const titles = [...active, '說明', '我的備份', ...RETIRED_INVEST_PASTE_SHEETS];
  const retired = new Set(titles.flatMap((title, sheetId) => title.startsWith('investPaste') ? [sheetId] : []));
  const removed = new Set<number>();
  const writes: { operation: string; body: any }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input);
    if (url.hostname !== 'sheets.googleapis.com') return Response.json({ id: 'test-folder', trashed: false });
    const operation = url.pathname.split('/test-invest').at(-1)!;
    if (operation === '') return Response.json({ sheets: titles.flatMap((title, sheetId) => removed.has(sheetId) ? [] : [{ properties: { title, sheetId } }]) });
    if (operation === '/values:batchGet') return Response.json({ valueRanges: active.map((name) => ({ values: [TABLES[name].columns.map(({ name }) => name)] })) });
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    writes.push({ operation, body });
    if (operation === ':batchUpdate') for (const { deleteSheet } of body.requests) removed.add(deleteSheet.sheetId);
    return Response.json({});
  }));
  const backend = new SheetsBackend({ getToken: () => 'test-token' } as GoogleAuth);
  await backend.init(['invest']);
  expect(removed).toEqual(retired);
  const info = writes.find(({ operation }) => operation === '/values:batchUpdate');
  expect(info?.body.data[0].values).toContainEqual(['schemaVersion', String(SCHEMA_VERSION)]);
  expect(JSON.stringify(info?.body)).not.toContain('investPaste');
  const count = writes.length;
  await backend.init(['invest']);
  expect(writes).toHaveLength(count);
});

it('人物詳情找不到生活隨記試算表時，不會建立試算表', async () => {
  vi.stubGlobal('localStorage', memoryStorage());
  const requests = vi.fn(async (_input: string, init: RequestInit) => {
    expect(init.method ?? 'GET').toBe('GET');
    return Response.json({ files: [] });
  });
  vi.stubGlobal('fetch', requests);
  const backend = new SheetsBackend({ getToken: () => 'test-token' } as GoogleAuth);
  expect(requests).not.toHaveBeenCalled();
  await expect(backend.openExisting('notes')).resolves.toBe(false);
  expect(requests).toHaveBeenCalledTimes(2);
});

it('試算表原本填公式但顯示空字串時，不覆寫該儲存格', async () => {
  const storage = memoryStorage();
  storage.setItem('life.sheetId.invest', 'test-invest');
  storage.setItem('life.folderId', 'test-folder');
  storage.setItem('life.marked.test-invest', '1');
  storage.setItem('life.filed.test-invest', '1');
  storage.setItem('life.dateFormats.test-invest.23', '1');
  vi.stubGlobal('localStorage', storage);
  const tables = tablesOfFile('invest');
  const original = { kind: 'buy', asset: 'stock', tradeDate: '2020-07-01', quantity: 2, price: 33 };
  const header = (table: typeof tables[number]) => TABLES[table].columns.map(({ name }) => name);
  const values = (table: typeof tables[number], row: Record<string, unknown>) => header(table).map((column) => row[column] ?? '');
  const writes: { range: string }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input);
    if (url.hostname !== 'sheets.googleapis.com') return Response.json({ id: 'test-folder', trashed: false });
    const operation = url.pathname.split('/test-invest').at(-1)!;
    if (operation === '') return Response.json({ sheets: [...tables, '說明'].map((title, sheetId) => ({ properties: { title, sheetId } })) });
    if (operation === '/values:batchUpdate') {
      writes.push(...JSON.parse(String(init.body)).data);
      return Response.json({});
    }
    return Response.json({ valueRanges: url.searchParams.getAll('ranges').map((range) => {
      const table = range.split("'")[1] as typeof tables[number];
      const row = table === 'investAssets'
        ? values(table, { ...blankAsset, id: 'stock', symbol: 'X', createdAt: 44013, updatedAt: 44013 })
        : values(table, url.searchParams.get('valueRenderOption') === 'FORMULA'
          ? { ...original, originalAmount: '=IF(FALSE, 66, "")' } : original);
      if (range.endsWith('!1:1')) return { values: [header(table)] };
      return { values: range.includes('!') ? [row] : [header(table), row] };
    }) });
  }));
  const backend = new SheetsBackend({ getToken: () => 'test-token' } as GoogleAuth);
  await backend.init(['invest']);
  const { events } = await new InvestStore(backend).load();
  expect(events[0]).toMatchObject({ id: expect.any(String), originalAmount: null, fx: 1 });
  expect(writes.some(({ range }) => range === "'investEvents'!L2")).toBe(false);
  expect(writes.length).toBeGreaterThan(0);
});

function readyNotesSheet() {
  const storage = memoryStorage();
  storage.setItem('life.sheetId.notes', 'test-notes');
  storage.setItem('life.folderId', 'test-folder');
  storage.setItem('life.marked.test-notes', '1');
  storage.setItem('life.filed.test-notes', '1');
  vi.stubGlobal('localStorage', storage);
  const tables = tablesOfFile('notes');
  const headers = new Map(tables.map((table) => [table, TABLES[table].columns.map(({ name }) => name)]));
  const checkedRanges: string[] = [];
  const writes: any[] = [];
  const atomicWrites: any[] = [];
  let failure: number | 'network' | null = null;
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input);
    if (url.hostname !== 'sheets.googleapis.com') return Response.json({ id: 'test-folder', trashed: false });
    const operation = url.pathname.split('/test-notes').at(-1)!;
    if (operation === '') return Response.json({ sheets: [...tables, '說明'].map((title, sheetId) => ({
      properties: { title, sheetId, gridProperties: { columnCount: 26 } },
    })) });
    if (operation === '/values:batchGet') {
      const ranges = url.searchParams.getAll('ranges');
      if (ranges.every((range) => range.endsWith('!1:1'))) return Response.json({ valueRanges: ranges.map((range) => {
        const table = range.split("'")[1] as typeof tables[number];
        return { values: [headers.get(table)] };
      }) });
      checkedRanges.push(...ranges);
      return Response.json({ valueRanges: ranges.map((range) => {
        const match = /([A-Z]+)(\d+):[A-Z]+(\d+)$/.exec(range)!;
        return { values: Array.from({ length: Number(match[3]) - Number(match[2]) + 1 }, (_, index) => [`id-${Number(match[2]) + index}`]) };
      }) });
    }
    if (failure === 'network') throw new TypeError('offline');
    if (failure) return Response.json({ error: { message: failure === 413 ? 'Request payload too large' : 'Quota exceeded' } }, { status: failure });
    if (operation === '/values:batchUpdate') writes.push(JSON.parse(String(init.body)));
    if (operation === ':batchUpdate') atomicWrites.push(JSON.parse(String(init.body)));
    return Response.json({});
  }));
  return { backend: new SheetsBackend({ getToken: () => 'test-token' } as GoogleAuth), checkedRanges, writes, atomicWrites,
    fail: (value: typeof failure) => { failure = value; } };
}

it('大量更新只用連續 id 區間核對，並依共用上限分批寫入', async () => {
  const { backend, checkedRanges, writes } = readyNotesSheet();
  await backend.init(['notes']);
  await backend.update('lifeNotes', Array.from({ length: 1200 }, (_, index) => ({
    rowNumber: index + 2, expectId: `id-${index + 2}`, values: { updatedAt: 1_800_000_000_000 + index },
  })));
  expect(checkedRanges).toHaveLength(1);
  expect(checkedRanges[0]).toMatch(/'lifeNotes'![A-Z]+2:[A-Z]+1201$/);
  expect(writes).toHaveLength(3);
  expect(writes.flatMap(({ data }) => data)).toHaveLength(1200);
});

it('需一次完成的批次寫入超過共用上限時，在寫入前停止，避免部分資料更新', async () => {
  const { backend, atomicWrites } = readyNotesSheet();
  await backend.init(['notes']);
  const before = atomicWrites.length;
  await expect(backend.writeBatch([{ table: 'lifeNotes', update: Array.from({ length: 501 }, (_, index) => ({
    rowNumber: index + 2, expectId: `id-${index + 2}`, values: { updatedAt: 1_800_000_000_000 + index },
  })) }], { atomic: true })).rejects.toThrow('無法一次安全更新');
  expect(atomicWrites).toHaveLength(before);
  await backend.writeBatch([{ table: 'lifeNotes', update: [{ rowNumber: 2, expectId: 'id-2', values: { updatedAt: 1_800_000_000_000 } }],
    append: [{ date: '2026-12-18', content: '測試' }] }], { atomic: true });
  expect(atomicWrites).toHaveLength(before + 1);
  expect(atomicWrites.at(-1).requests).toHaveLength(2);
});

it('Google Sheets 錯誤會區分網路、配額與請求過大', async () => {
  const state = readyNotesSheet();
  await state.backend.init(['notes']);
  state.fail('network');
  await expect(state.backend.append('lifeNotes', [{ date: '2026-12-13', content: '離線' }])).rejects.toThrow('檢查網路連線');

  state.fail(413);
  await expect(state.backend.append('lifeNotes', [{ date: '2026-12-13', content: '太大' }])).rejects.toThrow('請求過大');

  vi.useFakeTimers();
  state.fail(429);
  const quota = state.backend.append('lifeNotes', [{ date: '2026-12-13', content: '配額' }]);
  const quotaResult = expect(quota).rejects.toThrow('配額已超過');
  await vi.runAllTimersAsync();
  await quotaResult;
});
