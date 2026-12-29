/** Google 試算表後端：透過 Sheets API / Drive API 讀寫使用者自己的試算表。 */
import type { Backend, RowUpdate, RowValues, TableRow, TableWrite } from './backend';
import { ConflictError, GoogleNetworkError, GoogleQuotaError, GoogleRequestError, matchesRawRow } from './backend';
import { decodeCell, encodeCell, type CellValue } from './codec';
import type { GoogleAuth } from './google-auth';
import { AuthError } from './google-auth';
import type { ColumnDef, FileKey, TableDef, TableName } from './schema';
import { FILES, RETIRED_INVEST_PASTE_SHEETS, SCHEMA_VERSION, TABLES, tablesOfFile } from './schema';

const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const INFO_SHEET = '說明';
const ID_KEY = (f: FileKey) => `life.sheetId.${f}`;
/** 放所有試算表的資料夾（💡 名稱暫定） */
const FOLDER_NAME = '生活APP';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const FOLDER_PROP = 'lifeAppFolder';
const FOLDER_KEY = 'life.folderId';
/** 試算表已經搬進資料夾過（存在檔案的 appProperties，換裝置也知道） */
const FILED_PROP = 'lifeAppFiled';
const FILED_KEY = 'life.filed';
/** 試算表是哪個 APP 的（存在檔案的 appProperties，值是 FileKey）；用來找檔案，改檔名也找得到 */
const FILE_PROP = 'lifeAppFile';
const MARKED_KEY = 'life.marked';
/** 429 重試前等待的毫秒數（每分鐘額度，最多等約 1 分鐘） */
const RETRY_DELAYS = [2000, 5000, 10000, 20000, 30000];
const READ_PARAMS = 'valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER';
/** Google 建議避免太大的單次內容；集中控管，不能由各 APP 自行逐列呼叫。 */
const MAX_BATCH_RANGES = 20;
export const MAX_WRITE_ITEMS = 500;
export const MAX_WRITE_BODY_CHARS = 1_500_000;
const MAX_APPEND_ROWS = 200;
export const WRITE_BATCH_DELAY_MS = 250;

/** A1 表示法中的工作表名稱（加單引號） */
const q = (title: string) => `'${title.replace(/'/g, "''")}'`;
type SheetGrid = { sheetId: number; columnCount: number };
const gridForTable = (table: TableName) => ({ frozenRowCount: 1, columnCount: Math.max(26, TABLES[table].columns.length) });
const activeColumns = (table: TableName) => (TABLES[table].columns as ColumnDef[]).filter((column) => !column.legacyRead);

/** 0 → A、25 → Z、26 → AA */
export function colLetter(index: number): string {
  let s = '';
  let n = index + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

class ApiError extends GoogleRequestError {}

const chunks = <T>(items: T[], size: number) => Array.from(
  { length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size),
);
const sizedChunks = <T>(items: T[], maxItems: number, maxChars: number) => {
  const groups: T[][] = [];
  let current: T[] = [];
  let size = 0;
  for (const item of items) {
    const itemSize = JSON.stringify(item).length;
    if (current.length && (current.length >= maxItems || size + itemSize > maxChars)) {
      groups.push(current); current = []; size = 0;
    }
    current.push(item); size += itemSize;
  }
  if (current.length) groups.push(current);
  return groups;
};

export class SheetsBackend implements Backend {
  readonly kind = 'sheets' as const;
  private ids: Partial<Record<FileKey, string>> = {};
  /** 每張工作表第一列的欄位名稱 */
  private headers = new Map<TableName, string[]>();

  constructor(private auth: GoogleAuth) {}

  private async api<T = any>(url: string, init: RequestInit = {}): Promise<T> {
    let res: Response;
    // 超過每分鐘讀寫次數（429）→ 等一下自動重試（Google 被擋的請求不會執行，重送是安全的）
    for (let attempt = 0; ; attempt++) {
      const token = this.auth.getToken();
      try {
        res = await fetch(url, {
          ...init,
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
        });
      } catch {
        throw new GoogleNetworkError();
      }
      if (res.status !== 429 || attempt >= RETRY_DELAYS.length) break;
      await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt] + Math.random() * 1000));
    }
    if (res.status === 401) {
      this.auth.invalidate();
      throw new AuthError('Google 連線已過期，請重新連線');
    }
    if (res.status === 429) throw new GoogleQuotaError();
    if (!res.ok) {
      let msg = `${res.status}`;
      try {
        msg = (await res.json())?.error?.message ?? msg;
      } catch {
        /* ignore */
      }
      // （2026-11-27 使用者決定：試算表錯誤要另外指出涉及的試算表與工作表。）
      const file = (Object.keys(this.ids) as FileKey[]).find((key) => url.startsWith(`${SHEETS}/${this.ids[key]}`)
        && /^(?:$|[/:?])/.test(url.slice(`${SHEETS}/${this.ids[key]}`.length)));
      const location = file ? this.errorLocation(file, url, init, msg) : '';
      const tooLarge = res.status === 413 || res.status === 414 || /(?:too large|request.*size|url.*long|exceeds.*limit)/i.test(msg);
      throw new ApiError(res.status, tooLarge
        ? `Google Sheets 請求過大${location}，請縮小單批資料後再試`
        : `Google Sheets 請求失敗${location}（${res.status}）：${msg}`, tooLarge);
    }
    return res.status === 204 ? (undefined as T) : res.json();
  }

  private errorLocation(file: FileKey, url: string, init: RequestInit, message: string) {
    const titles = [...tablesOfFile(file), INFO_SHEET];
    const fromRange = (range: string) => titles.find((title) => range.includes(`${q(title)}!`) || range.includes(`${title}!`));
    const requestUrl = new URL(url);
    const table = fromRange(message)
      ?? fromRange(decodeURI(requestUrl.pathname))
      ?? (() => {
        const index = /\bdata\[(\d+)\]/.exec(message)?.[1];
        if (index !== undefined && typeof init.body === 'string') {
          const range = JSON.parse(init.body)?.data?.[Number(index)]?.range;
          if (typeof range === 'string') return fromRange(range);
        }
        const ranges = requestUrl.searchParams.getAll('ranges');
        return ranges.length === 1 ? fromRange(ranges[0]) : undefined;
      })();
    return `（${FILES[file].title}${table ? `／${table}` : ''}）`;
  }

  private sid(file: FileKey): string {
    const id = this.ids[file];
    if (!id) throw new Error('試算表還沒準備好');
    return id;
  }

  fileUrl(file: FileKey) {
    const id = this.ids[file];
    return id ? `https://docs.google.com/spreadsheets/d/${id}/edit` : null;
  }

  async init(files: readonly FileKey[] = (Object.keys(FILES) as FileKey[]).filter((file) => file !== 'meds' && file !== 'bujo' && file !== 'invest' && file !== 'notes' && file !== 'expiry' && file !== 'usage')) {
    const folder = await this.safely(() => this.ensureFolder());
    for (const file of files) {
      const sheetTitles = await this.ensureFile(file);
      await this.ensureTables(file, sheetTitles);
      await this.safely(() => this.ensureDateFormats(file));
      if (folder) await this.safely(() => this.fileIntoFolder(this.sid(file), folder));
      await this.safely(() => this.ensureMarked(file));
    }
  }

  /** 新增版本的日期欄套用一致格式；每個 schema 版本每份檔案只做一次。 */
  private async ensureDateFormats(file: FileKey) {
    const id = this.sid(file);
    const formatVersion = file === 'money' ? 37 : file === 'usage' ? 39 : file === 'expiry' ? 36 : file === 'notes' ? 31 : file === 'invest' ? 23 : file === 'bujo' ? 22 : file === 'meds' ? 20 : 19;
    const done = `life.dateFormats.${id}.${formatVersion}`;
    if (localStorage.getItem(done)) return;
    // 只處理本輪新增的表，不覆蓋使用者在既有 APP 試算表自行選的日期顯示格式。
    const formatTables: TableName[] = file === 'period' || file === 'meds' || file === 'invest' || file === 'notes' || file === 'usage' ? tablesOfFile(file)
      : file === 'bujo' ? ['bujoCalendarCompletions', 'bujoSchedules'] : file === 'health' ? ['healthConditionLogs'] : [];
    if (!formatTables.length) {
      localStorage.setItem(done, '1');
      return;
    }
    const meta = await this.api(`${SHEETS}/${id}?fields=sheets.properties(title,sheetId)`);
    const sheetIds = new Map<string, number>((meta.sheets ?? []).map((s: any) => [s.properties.title, s.properties.sheetId]));
    const requests: object[] = [];
    for (const table of formatTables) {
      const sheetId = sheetIds.get(table);
      if (sheetId == null) continue;
      const header = this.header(table);
      for (const col of TABLES[table].columns as ColumnDef[]) {
        const symbol = file === 'invest' && col.name === 'symbol';
        if (!symbol && col.type !== 'date' && col.type !== 'datetime') continue;
        const index = header.indexOf(col.name);
        if (index < 0) continue;
        requests.push({
          repeatCell: {
            range: { sheetId, startRowIndex: 1, startColumnIndex: index, endColumnIndex: index + 1 },
            cell: { userEnteredFormat: { numberFormat: symbol ? { type: 'TEXT' }
              : { type: col.type === 'date' ? 'DATE' : 'DATE_TIME', pattern: col.type === 'date' ? 'yyyy-mm-dd' : 'yyyy-mm-dd hh:mm' } } },
            fields: 'userEnteredFormat.numberFormat',
          },
        });
      }
    }
    if (requests.length) await this.api(`${SHEETS}/${id}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests }) });
    localStorage.setItem(done, '1');
  }

  /** 整理資料夾失敗不影響使用（檔案留在原處，下次再試）；登入過期照常往外丟 */
  private async safely<T>(fn: () => Promise<T>): Promise<T | null> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof AuthError) throw e;
      console.warn('整理資料夾失敗', e);
      return null;
    }
  }

  /**
   * 所有試算表放在同一個資料夾（2026-11-18 使用者要求，比較好找）。
   * 用 appProperties 認資料夾，使用者改名或移動資料夾都找得到。
   */
  private async ensureFolder(): Promise<string> {
    const cached = localStorage.getItem(FOLDER_KEY);
    if (cached) {
      try {
        const f = await this.api(`${DRIVE}/${cached}?fields=id,trashed`);
        if (!f.trashed) return cached;
      } catch (e) {
        if (!(e instanceof ApiError) || (e.status !== 404 && e.status !== 403)) throw e;
      }
      localStorage.removeItem(FOLDER_KEY);
    }
    const query = `mimeType='${FOLDER_MIME}' and appProperties has { key='${FOLDER_PROP}' and value='1' } and trashed=false`;
    const found = await this.api(`${DRIVE}?q=${encodeURIComponent(query)}&fields=files(id)&orderBy=createdTime`);
    let id: string | undefined = found.files?.[0]?.id;
    if (!id) {
      const created = await this.api(`${DRIVE}?fields=id`, {
        method: 'POST',
        body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER_MIME, appProperties: { [FOLDER_PROP]: '1' } }),
      });
      id = created.id as string;
    }
    localStorage.setItem(FOLDER_KEY, id);
    return id;
  }

  /** 試算表第一次被看到時搬進資料夾；只搬一次（之後使用者自己移到別處就不再搬） */
  private async fileIntoFolder(fileId: string, folderId: string) {
    const doneKey = `${FILED_KEY}.${fileId}`;
    if (localStorage.getItem(doneKey)) return;
    const f = await this.api(`${DRIVE}/${fileId}?fields=parents,appProperties`);
    if (!f.appProperties?.[FILED_PROP]) {
      const parents: string[] = f.parents ?? [];
      const remove = parents.filter((p) => p !== folderId);
      const params = new URLSearchParams({ fields: 'id' });
      if (!parents.includes(folderId)) params.set('addParents', folderId);
      if (remove.length) params.set('removeParents', remove.join(','));
      await this.api(`${DRIVE}/${fileId}?${params}`, { method: 'PATCH', body: JSON.stringify({ appProperties: { [FILED_PROP]: '1' } }) });
    }
    localStorage.setItem(doneKey, '1');
  }

  /** 找到（或建立）這個 APP 的試算表，回傳現有工作表的欄數。 */
  private async ensureFile(file: FileKey): Promise<Map<string, SheetGrid>>;
  private async ensureFile(file: FileKey, create: false): Promise<Map<string, SheetGrid> | null>;
  private async ensureFile(file: FileKey, create = true): Promise<Map<string, SheetGrid> | null> {
    const fields = 'fields=spreadsheetId,sheets.properties(title,sheetId,gridProperties(columnCount))';
    const toMap = (s: any) => new Map<string, SheetGrid>(s.sheets.map(({ properties }: any) => [
      properties.title, { sheetId: properties.sheetId, columnCount: properties.gridProperties?.columnCount ?? 0 },
    ]));
    const cached = localStorage.getItem(ID_KEY(file));
    if (cached) {
      try {
        const s = await this.api(`${SHEETS}/${cached}?${fields}`);
        this.ids[file] = cached;
        await this.safely(() => this.renameFormerFileTitle(cached, file));
        return toMap(s);
      } catch (e) {
        if (!(e instanceof ApiError) || (e.status !== 404 && e.status !== 403)) throw e;
        localStorage.removeItem(ID_KEY(file));
      }
    }
    // 換裝置時：在雲端硬碟找這個 APP 之前建立的檔案。
    // 先用標記找（使用者改檔名也找得到，2026-11-18 使用者決定）；舊檔案還沒有標記 → 用檔名找，找到就補上標記
    const sheetMime = `mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`;
    const search = async (cond: string) => {
      const query = `${cond} and ${sheetMime}`;
      const found = await this.api(`${DRIVE}?q=${encodeURIComponent(query)}&fields=files(id)&orderBy=createdTime`);
      return found.files?.[0]?.id as string | undefined;
    };
    let id = await search(`appProperties has { key='${FILE_PROP}' and value='${file}' }`);
    if (!id) {
      id = await search(`name='${FILES[file].title.replace(/'/g, "\\'")}'`);
      for (const former of FILES[file].formerTitles ?? []) {
        if (id) break;
        id = await search(`name='${former.replace(/'/g, "\\'")}'`);
      }
      if (id && create) await this.safely(() => this.markFile(id!, file));
    }
    let titles: Map<string, SheetGrid>;
    if (id) {
      const s = await this.api(`${SHEETS}/${id}?${fields}`);
      titles = toMap(s);
    } else {
      if (!create) return null;
      id = await this.createFile(file);
      await this.safely(() => this.markFile(id!, file));
      titles = new Map([[INFO_SHEET, { sheetId: -1, columnCount: 26 }],
        ...tablesOfFile(file).map((t) => [t, { sheetId: -1, columnCount: gridForTable(t).columnCount }] as const)]);
    }
    this.ids[file] = id;
    localStorage.setItem(ID_KEY(file), id);
    await this.safely(() => this.renameFormerFileTitle(id!, file));
    return titles;
  }

  /** 跨 APP 查看資料時，尚未使用該 APP 就顯示空結果。 */
  async openExisting(file: FileKey): Promise<boolean> {
    return this.ids[file] != null || (await this.ensureFile(file, false)) != null;
  }

  /** APP 改名時只改仍使用舊預設名稱的檔案；使用者自行改過的名稱保持不動。 */
  private async renameFormerFileTitle(fileId: string, file: FileKey) {
    const former = FILES[file].formerTitles;
    if (!former?.length) return;
    const current = await this.api(`${DRIVE}/${fileId}?fields=name`);
    if (!former.includes(current.name)) return;
    await this.api(`${DRIVE}/${fileId}?fields=id`, {
      method: 'PATCH',
      body: JSON.stringify({ name: FILES[file].title }),
    });
  }

  /** 在檔案上加標記（appProperties），之後用標記找；失敗沒關係，下次再補 */
  private async markFile(fileId: string, file: FileKey) {
    await this.api(`${DRIVE}/${fileId}?fields=id`, { method: 'PATCH', body: JSON.stringify({ appProperties: { [FILE_PROP]: file } }) });
    localStorage.setItem(`${MARKED_KEY}.${fileId}`, '1');
  }

  /** 這台裝置已經記得檔案 id（不會再搜尋）的舊檔案，也補上標記，換裝置時才找得到 */
  private async ensureMarked(file: FileKey) {
    const id = this.ids[file];
    if (!id || localStorage.getItem(`${MARKED_KEY}.${id}`)) return;
    const f = await this.api(`${DRIVE}/${id}?fields=appProperties`);
    if (f.appProperties?.[FILE_PROP] === file) localStorage.setItem(`${MARKED_KEY}.${id}`, '1');
    else await this.markFile(id, file);
  }

  private async createFile(file: FileKey): Promise<string> {
    const tables = tablesOfFile(file);
    const created = await this.api(SHEETS, {
      method: 'POST',
      body: JSON.stringify({
        properties: {
          title: FILES[file].title,
          locale: 'zh_TW',
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
        sheets: [
          { properties: { title: INFO_SHEET } },
          ...tables.map((t) => ({ properties: { title: t, gridProperties: gridForTable(t) } })),
        ],
      }),
    });
    const id: string = created.spreadsheetId;
    // 寫入欄位名稱與說明
    await this.api(`${SHEETS}/${id}/values:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: [
          { range: `${q(INFO_SHEET)}!A1`, values: this.infoRows(file) },
          ...tables.map((t) => ({ range: `${q(t)}!A1`, values: [activeColumns(t).map((c) => c.name)] })),
        ],
      }),
    });
    for (const t of tables) this.headers.set(t, activeColumns(t).map((c) => c.name));
    return id;
  }

  private infoRows(file: FileKey): string[][] {
    const rows: string[][] = [
      ['項目', '內容'],
      ['schemaVersion', String(SCHEMA_VERSION)],
      ['說明', FILES[file].description],
      ['注意', '每張工作表的第一列是欄位名稱，請不要修改或刪除；欄位順序可以調整。刪除資料請在 APP 裡操作。'],
      [],
    ];
    for (const t of tablesOfFile(file)) {
      rows.push([`【${t}】`, TABLES[t].description]);
      for (const c of activeColumns(t)) rows.push([c.name, c.label]);
      rows.push([]);
    }
    return rows;
  }

  /** 補上缺少的工作表、缺少的欄位（資料格式升級時用） */
  private async ensureTables(file: FileKey, existingSheets: Map<string, SheetGrid>) {
    const id = this.sid(file);
    const tables = tablesOfFile(file);
    const existing = [...existingSheets.keys()];
    const retire = file === 'invest' ? RETIRED_INVEST_PASTE_SHEETS.flatMap((title) => {
      const grid = existingSheets.get(title);
      return grid ? [{ deleteSheet: { sheetId: grid.sheetId } }] : [];
    }) : [];
    const requests: object[] = [];
    for (const t of tables) {
      if (existing.includes(t)) continue;
      // 舊名稱的工作表 → 改名（資料保留）
      const former = ((TABLES[t] as TableDef).formerNames ?? []).find((n) => existingSheets.has(n));
      if (former) {
        const grid = existingSheets.get(former)!;
        requests.push({ updateSheetProperties: { properties: { sheetId: grid.sheetId, title: t }, fields: 'title' } });
        existingSheets.set(t, grid);
      } else requests.push({ addSheet: { properties: { title: t, gridProperties: gridForTable(t) } } });
    }
    if (!existing.includes(INFO_SHEET)) requests.push({ addSheet: { properties: { title: INFO_SHEET } } });
    if (requests.length) {
      await this.api(`${SHEETS}/${id}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests }) });
    }
    const ranges = tables.map((t) => `ranges=${encodeURIComponent(`${q(t)}!1:1`)}`).join('&');
    const res = await this.api(`${SHEETS}/${id}/values:batchGet?${ranges}`);
    const writes: { range: string; values: string[][] }[] = [];
    const expand: object[] = [];
    tables.forEach((t, i) => {
      const header: string[] = (res.valueRanges?.[i]?.values?.[0] ?? []).map((h: unknown) => String(h).trim());
      const add = activeColumns(t).map((c) => c.name).filter((n) => !header.includes(n));
      if (add.length) {
        const grid = existingSheets.get(t);
        const needed = header.length + add.length;
        if (grid && grid.sheetId >= 0 && needed > grid.columnCount) {
          expand.push({ appendDimension: { sheetId: grid.sheetId, dimension: 'COLUMNS', length: needed - grid.columnCount } });
        }
        writes.push({ range: `${q(t)}!${colLetter(header.length)}1`, values: [add] });
        header.push(...add);
      }
      this.headers.set(t, header);
    });
    if (expand.length) await this.api(`${SHEETS}/${id}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests: expand }) });
    // 結構有變（新增工作表或欄位）→ 重寫「說明」工作表
    if (requests.length || writes.length || retire.length) {
      await this.api(`${SHEETS}/${id}/values/${encodeURIComponent(q(INFO_SHEET))}:clear`, { method: 'POST', body: '{}' });
      writes.push({ range: `${q(INFO_SHEET)}!A1`, values: this.infoRows(file) });
    }
    if (writes.length) {
      await this.api(`${SHEETS}/${id}/values:batchUpdate`, {
        method: 'POST',
        body: JSON.stringify({ valueInputOption: 'RAW', data: writes }),
      });
    }
    // 先更新說明再移除舊表，失敗時下次初始化仍可重試。
    if (retire.length) await this.api(`${SHEETS}/${id}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests: retire }) });
  }

  private header(table: TableName): string[] {
    const h = this.headers.get(table);
    if (!h) throw new Error('試算表還沒準備好');
    return h;
  }

  /**
   * 同一時間（同一輪）要讀的工作表先收集起來，同一份試算表合成一次 batchGet。
   * 例：記帳開啟時讀 13 張表 → 只發 2 次讀取（記帳、綜合），避免超過每分鐘讀取上限。
   */
  private pendingReads = new Map<string, { table: TableName; resolve: (r: TableRow[]) => void; reject: (e: unknown) => void }[]>();

  async read(table: TableName): Promise<TableRow[]> {
    const id = this.sid(TABLES[table].file);
    return new Promise((resolve, reject) => {
      let list = this.pendingReads.get(id);
      if (!list) {
        list = [];
        this.pendingReads.set(id, list);
        queueMicrotask(() => void this.flushReads(id));
      }
      list.push({ table, resolve, reject });
    });
  }

  private async flushReads(id: string) {
    const list = this.pendingReads.get(id) ?? [];
    this.pendingReads.delete(id);
    const tables = [...new Set(list.map((x) => x.table))];
    try {
      const ranges = tables.map((t) => `ranges=${encodeURIComponent(q(t))}`).join('&');
      const res = await this.api(`${SHEETS}/${id}/values:batchGet?${ranges}&${READ_PARAMS}`);
      const byTable = new Map<TableName, unknown[][]>(tables.map((t, i) => [t, res.valueRanges?.[i]?.values ?? []]));
      // 每次各自解析（呼叫端可能會改資料內容，不共用同一份）
      for (const x of list) x.resolve(this.parseRows(x.table, byTable.get(x.table)!));
    } catch (e) {
      for (const x of list) x.reject(e);
    }
  }

  private parseRows(table: TableName, values: unknown[][]): TableRow[] {
    const header = (values[0] ?? []).map((h) => String(h).trim());
    this.headers.set(table, header);
    const cols = TABLES[table].columns as ColumnDef[];
    const rows: TableRow[] = [];
    for (let i = 1; i < values.length; i++) {
      const line = values[i] ?? [];
      const row: TableRow = { rowNumber: i + 1, values: {}, errors: [], raw: {}, empty: true };
      for (const c of cols) {
        const idx = header.indexOf(c.name);
        const cell = idx >= 0 ? line[idx] : undefined;
        row.raw[c.name] = cell;
        const d = decodeCell(c.type, cell);
        if (d.ok) {
          row.values[c.name] = d.value;
          if (d.value !== null) row.empty = false;
        } else {
          row.values[c.name] = null;
          row.errors.push(c.name);
          row.empty = false;
        }
      }
      rows.push(row);
    }
    return rows;
  }

  async append(table: TableName, rows: RowValues[]): Promise<number[]> {
    if (!rows.length) return [];
    const id = this.sid(TABLES[table].file);
    const header = this.header(table);
    const cols = TABLES[table].columns as ColumnDef[];
    const values = rows.map((r) =>
      header.map((h) => {
        const c = cols.find((x) => x.name === h);
        return c && h in r ? encodeCell(c.type, r[h]) : '';
      }),
    );
    const rowNumbers: number[] = [];
    const groups = sizedChunks(values, MAX_APPEND_ROWS, MAX_WRITE_BODY_CHARS);
    for (const [groupIndex, group] of groups.entries()) {
      const res = await this.api(
        `${SHEETS}/${id}/values/${encodeURIComponent(`${q(table)}!A1`)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
        { method: 'POST', body: JSON.stringify({ values: group }) },
      );
      const match = String(res.updates?.updatedRange ?? '').match(/![A-Z]+(\d+)/);
      const start = match ? Number(match[1]) : NaN;
      rowNumbers.push(...group.map((_, index) => start + index));
      if (groupIndex < groups.length - 1) await this.pause();
    }
    return rowNumbers;
  }

  private async batchGet(id: string, ranges: string[], params = READ_PARAMS) {
    const results: any[] = [];
    for (const [index, group] of chunks(ranges, MAX_BATCH_RANGES).entries()) {
      const query = group.map((range) => `ranges=${encodeURIComponent(range)}`).join('&');
      const res = await this.api(`${SHEETS}/${id}/values:batchGet?${query}&${params}`);
      results.push(...(res.valueRanges ?? []));
      if (index < Math.ceil(ranges.length / MAX_BATCH_RANGES) - 1) await this.pause();
    }
    return results;
  }

  /**
   * （2026-12-13 使用者決定：禁止把大量單格組成 batchGet。）
   * 每張工作表最多使用一個連續區間核對；大量隨記／用藥補欄也不會拉長網址。
   */
  private async checkExpectedUpdates(writes: TableWrite[]) {
    const groups = writes.flatMap(({ table, update = [] }) => update.length ? [{ table, updates: update }] : []);
    if (!groups.length) return;
    const file = TABLES[groups[0].table].file;
    const id = this.sid(file);
    const rawGroups = groups.flatMap(({ table, updates }) => {
      const checks = updates.filter((update) => update.expectRaw);
      if (!checks.length) return [];
      const rows = checks.map(({ rowNumber }) => rowNumber);
      const header = this.header(table);
      return [{ table, checks, start: Math.min(...rows), end: Math.max(...rows), header,
        range: `${q(table)}!A${Math.min(...rows)}:${colLetter(header.length - 1)}${Math.max(...rows)}` }];
    });
    if (rawGroups.length) {
      const ranges = rawGroups.map(({ range }) => range);
      const [rendered, formulas] = await Promise.all([
        this.batchGet(id, ranges),
        this.batchGet(id, ranges, 'valueRenderOption=FORMULA&dateTimeRenderOption=SERIAL_NUMBER'),
      ]);
      rawGroups.forEach(({ checks, start, header }, groupIndex) => {
        const values: unknown[][] = rendered[groupIndex]?.values ?? [];
        const formulaValues: unknown[][] = formulas[groupIndex]?.values ?? [];
        for (const update of checks) {
          const row = values[update.rowNumber - start] ?? [];
          const formulaRow = formulaValues[update.rowNumber - start] ?? [];
          const actual = Object.fromEntries(Object.keys(update.expectRaw!).map((name) => [name, row[header.indexOf(name)]]));
          if (!matchesRawRow(actual, update.expectRaw!)) throw new ConflictError();
          // 有些公式顯示空字串，這種欄位仍視為使用者已填寫。
          for (const name of Object.keys(update.values)) {
            if (String(formulaRow[header.indexOf(name)] ?? '').startsWith('=')) delete update.values[name];
          }
        }
      });
    }
    const idGroups = groups.flatMap(({ table, updates }) => {
      const checks = updates.filter((update) => update.expectId !== undefined && !update.expectRaw);
      const idIndex = this.header(table).indexOf('id');
      if (!checks.length || idIndex < 0) return [];
      const rows = checks.map(({ rowNumber }) => rowNumber);
      const start = Math.min(...rows), end = Math.max(...rows), column = colLetter(idIndex);
      return [{ checks, start, range: `${q(table)}!${column}${start}:${column}${end}` }];
    });
    if (idGroups.length) {
      const values = await this.batchGet(id, idGroups.map(({ range }) => range), 'valueRenderOption=UNFORMATTED_VALUE');
      idGroups.forEach(({ checks, start }, groupIndex) => checks.forEach((update) => {
        const actual = String(values[groupIndex]?.values?.[update.rowNumber - start]?.[0] ?? '');
        if (actual !== update.expectId) throw new ConflictError();
      }));
    }
  }

  private pause() {
    return new Promise((resolve) => setTimeout(resolve, WRITE_BATCH_DELAY_MS));
  }

  private async sendValueUpdates(id: string, data: object[]) {
    const groups = sizedChunks(data, MAX_WRITE_ITEMS, MAX_WRITE_BODY_CHARS);
    for (const [index, group] of groups.entries()) {
      await this.api(`${SHEETS}/${id}/values:batchUpdate`, {
        method: 'POST', body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: group }),
      });
      if (index < groups.length - 1) await this.pause();
    }
  }

  private async sendBatchRequests(id: string, requests: object[], atomic = false) {
    const groups = sizedChunks(requests, MAX_WRITE_ITEMS, MAX_WRITE_BODY_CHARS);
    if (atomic && groups.length > 1) throw new Error('資料量太大，無法一次安全更新全部分期，請減少明細或期數');
    for (const [index, group] of groups.entries()) {
      await this.api(`${SHEETS}/${id}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests: group }) });
      if (index < groups.length - 1) await this.pause();
    }
  }

  async update(table: TableName, updates: RowUpdate[]) {
    if (!updates.length) return;
    await this.checkExpectedUpdates([{ table, update: updates }]);
    const id = this.sid(TABLES[table].file);
    const header = this.header(table);
    const cols = TABLES[table].columns as ColumnDef[];
    const data = updates.flatMap((u) =>
      Object.entries(u.values).map(([name, v]) => {
        const idx = header.indexOf(name);
        const c = cols.find((x) => x.name === name);
        if (idx < 0 || !c) throw new Error(`欄位不存在：${table}.${name}`);
        return { range: `${q(table)}!${colLetter(idx)}${u.rowNumber}`, values: [[encodeCell(c.type, v)]] };
      }),
    );
    if (!data.length) return;
    await this.sendValueUpdates(id, data);
  }

  /** 只建立公開股票代號的估值公式；報價進試算表後由 APP 再讀取。 */
  async readInvestmentMarketQuotes(tickers: string[]) {
    const valid = [...new Set(tickers.filter((ticker) =>
      /^(?:(?:NASDAQ|NYSE|NYSEARCA|AMEX):)?[A-Z][A-Z0-9.-]{0,14}$/.test(ticker) || /^(?:TPE|TWO):\d{4,6}[A-Z]?$/.test(ticker)))];
    const table = 'investMarketQuotes';
    const first = await this.read(table);
    const present = new Set(first.map((row) => row.values.ticker));
    const missing = valid.filter((ticker) => !present.has(ticker));
    if (missing.length) {
      const id = this.sid('invest');
      const values = missing.map((ticker) => this.header(table).map((field) => {
        if (field === 'ticker') return ticker;
        if (field === 'price') return `=IFERROR(GOOGLEFINANCE("${ticker}","price"),"")`;
        if (field === 'priceDate') return `=IFERROR(TEXT(GOOGLEFINANCE("${ticker}","tradetime"),"yyyy-mm-dd"),"")`;
        return '';
      }));
      await this.api(`${SHEETS}/${id}/values/${encodeURIComponent(`${q(table)}!A1`)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
        { method: 'POST', body: JSON.stringify({ values }) });
    }
    const rows = missing.length ? await this.read(table) : first;
    return rows.flatMap(({ values }) => typeof values.ticker === 'string' && valid.includes(values.ticker)
      && typeof values.price === 'number' && values.price > 0 && typeof values.priceDate === 'string'
      ? [{ ticker: values.ticker, price: values.price, date: values.priceDate }] : []);
  }

  async readInvestmentFundQuotes(items: { key: string; url: string; xpath: string }[]) {
    const valid = items.filter(({ url, xpath, key }) => {
      try {
        const u = new URL(url);
        return key.length < 1200 && xpath.length < 700 && u.protocol === 'https:' && !u.username && !u.password &&
          ['www.anuefund.com', 'am.jpmorgan.com', 'www.eastspring.com.tw'].includes(u.hostname);
      } catch { return false; }
    });
    const table = 'investFundQuotes';
    const rows = await this.read(table);
    const known = new Set(rows.map(({ values }) => values.key));
    const newRows = valid.filter((item) => !known.has(item.key));
    const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;
    if (newRows.length) {
      const id = this.sid('invest');
      const values = newRows.map(({ key, url, xpath }) => this.header(table).map((field) => {
        if (field === 'key') return encodeCell('text', key);
        if (field === 'value') return `=LET(result,IMPORTXML(${quote(url)},${quote(xpath)}),IF(ROWS(result)=1,INDEX(result,1,1),""))`;
        return '';
      }));
      await this.api(`${SHEETS}/${id}/values/${encodeURIComponent(`${q(table)}!A1`)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
        { method: 'POST', body: JSON.stringify({ values }) });
    }
    return new Map((newRows.length ? await this.read(table) : rows).flatMap(({ values }) =>
      typeof values.key === 'string' && typeof values.value === 'string' && !values.value.startsWith('#') ? [[values.key, values.value] as const] : []));
  }

  /** 同份試算表的補貨、批次與服用紀錄一次寫入。 */
  async writeBatch(writes: TableWrite[], options?: { atomic?: boolean }) {
    if (!writes.length) return;
    const file = TABLES[writes[0].table].file;
    if (writes.some(({ table }) => TABLES[table].file !== file)) throw new Error('批次寫入需要使用同一份試算表');
    await this.checkExpectedUpdates(writes);
    const id = this.sid(file);
    const meta = await this.api(`${SHEETS}/${id}?fields=sheets.properties(title,sheetId)`);
    const ids = new Map<string, number>((meta.sheets ?? []).map((s: any) => [s.properties.title, s.properties.sheetId]));
    const cell = (type: ColDefType, value: CellValue) => {
      if (value == null) return {};
      if (type === 'datetime') {
        const utc = Date.parse(String(encodeCell(type, value)).replace(' ', 'T') + 'Z');
        return { userEnteredValue: { numberValue: utc / 86400000 + 25569 } };
      }
      if (typeof value === 'number') return { userEnteredValue: { numberValue: value } };
      if (typeof value === 'boolean') return { userEnteredValue: { boolValue: value } };
      return { userEnteredValue: { stringValue: value } };
    };
    const requests: object[] = [];
    for (const { table, append = [], update = [] } of writes) {
      const sheetId = ids.get(table);
      if (sheetId == null) throw new Error(`找不到工作表：${table}`);
      const header = this.header(table);
      const columns = new Map((TABLES[table].columns as ColumnDef[]).map(({ name, type }) => [name, type]));
      const field = (name: string, value: CellValue) => {
        const type = columns.get(name);
        if (!type || !header.includes(name)) throw new Error(`欄位不存在：${table}.${name}`);
        return cell(type, value);
      };
      for (const appendGroup of sizedChunks(append, MAX_APPEND_ROWS, MAX_WRITE_BODY_CHARS / 2)) {
        const rows = appendGroup.map((row) => {
          for (const name of Object.keys(row)) if (!columns.has(name) || !header.includes(name)) throw new Error(`欄位不存在：${table}.${name}`);
          return { values: header.map((name) => Object.hasOwn(row, name) ? field(name, row[name]) : {}) };
        });
        requests.push({ appendCells: { sheetId, rows, fields: 'userEnteredValue' } });
      }
      for (const { rowNumber, values } of update) {
        for (const [name, value] of Object.entries(values)) {
          const entry = field(name, value);
          requests.push({ updateCells: {
            start: { sheetId, rowIndex: rowNumber - 1, columnIndex: header.indexOf(name) },
            rows: [{ values: [entry] }], fields: 'userEnteredValue',
          } });
        }
      }
    }
    if (requests.length) await this.sendBatchRequests(id, requests, options?.atomic);
  }
}

type ColDefType = ColumnDef['type'];
