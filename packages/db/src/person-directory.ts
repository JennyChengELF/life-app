import { ConflictError, type Backend, type RowValues, type TableRow, type TableWrite } from './backend';
import { newId } from './ids';
import { personAnniversaryValues, readPersonAnniversaries, type PersonAnniversarySettings } from './person-anniversaries';
import { renameMoneyPersonReferences } from './shared-people';
import type { CalendarSnapshot } from './calendar';
import { roundMoney, txnCurrency, validAgreedRate, type Line, type MoneySnapshot, type PersonBalance, type Txn } from './money';
import { agreedDebtRate, openRepaymentDebts, repaymentQuote } from './debt-repayment';

const tables = [
  'hubPeople', 'hubPersonGroups', 'hubPersonGroupMembers', 'hubPersonInfoItems',
  'hubPersonInfoValues', 'hubPersonRelationTypes', 'hubPersonRelations',
] as const;
type DirectoryTable = typeof tables[number];
type ChoiceTable = 'hubPersonGroups' | 'hubPersonInfoItems' | 'hubPersonRelationTypes';
type LinkTable = 'hubPersonGroupMembers' | 'hubPersonInfoValues' | 'hubPersonRelations';
const choiceTables = { groups: 'hubPersonGroups', items: 'hubPersonInfoItems', relationTypes: 'hubPersonRelationTypes' } as const;
export type PersonDirectoryChoiceKind = keyof typeof choiceTables;

export interface PersonDirectoryChoice { id: string; name: string; sort?: number; archived?: boolean }
export interface DirectoryPerson {
  id: string;
  nickname: string;
  fullName: string;
  archived: boolean;
  note: string;
  anniversaries: PersonAnniversarySettings;
}
export interface PersonRelationEndpoint { id: string; name: string }
export interface PersonDirectoryRelation {
  id: string;
  a: PersonRelationEndpoint;
  b: PersonRelationEndpoint;
  type: PersonDirectoryChoice;
}
export interface PersonDirectorySnapshot {
  people: DirectoryPerson[];
  groups: PersonDirectoryChoice[];
  items: PersonDirectoryChoice[];
  relationTypes: PersonDirectoryChoice[];
  members: { personId: string; group: PersonDirectoryChoice }[];
  info: { personId: string; item: PersonDirectoryChoice; content: string }[];
  relations: PersonDirectoryRelation[];
}
export interface PersonDirectoryDraft extends DirectoryPerson {
  groups: PersonDirectoryChoice[];
  info: Omit<PersonDirectorySnapshot['info'][number], 'personId'>[];
  relations: PersonDirectoryRelation[];
}

const value = (row: TableRow, field: string) => String(row.values[field] ?? '').trim();
const active = (row: TableRow) => !row.empty && row.values.deletedAt == null;
const byOrder = (a: PersonDirectoryChoice, b: PersonDirectoryChoice) =>
  (a.sort ?? Infinity) === (b.sort ?? Infinity) ? a.name.localeCompare(b.name, 'zh-Hant') : (a.sort ?? Infinity) - (b.sort ?? Infinity);

export function personDirectoryDraft(snap: PersonDirectorySnapshot, id: string): PersonDirectoryDraft {
  const person = snap.people.find((p) => p.id === id);
  return {
    ...(person ?? { id, nickname: '', fullName: '', archived: false, note: '', anniversaries: readPersonAnniversaries({}) }),
    groups: snap.members.filter((m) => m.personId === id).map((m) => m.group),
    info: snap.info.filter((i) => i.personId === id).map(({ item, content }) => ({ item, content })).sort((a, b) => byOrder(a.item, b.item)),
    relations: snap.relations.filter((r) => r.a.id === id || r.b.id === id),
  };
}

function decode(rows: Record<DirectoryTable, TableRow[]>): PersonDirectorySnapshot {
  const choices = (table: ChoiceTable) => rows[table].filter((r) => value(r, 'id') && value(r, 'name'))
    .map(readChoice).sort(byOrder);
  const groups = choices('hubPersonGroups');
  const items = choices('hubPersonInfoItems');
  const relationTypes = choices('hubPersonRelationTypes');
  const index = (list: PersonDirectoryChoice[]) => new Map(list.map((c) => [c.id, c]));
  const groupById = index(groups), itemById = index(items), typeById = index(relationTypes);
  const endpoint = (row: TableRow, side: 'A' | 'B') => ({
    id: value(row, `person${side}Id`), name: value(row, `person${side}Name`),
  });
  return {
    people: rows.hubPeople.filter((r) => value(r, 'id') && value(r, 'name')).map((r) => ({
      id: value(r, 'id'), nickname: value(r, 'name'), fullName: value(r, 'fullName'),
      archived: r.values.archived === true, note: value(r, 'note'), anniversaries: readPersonAnniversaries(r.values),
    })).sort((a, b) => a.nickname.localeCompare(b.nickname, 'zh-Hant')),
    groups, items, relationTypes,
    members: rows.hubPersonGroupMembers.flatMap((r) => {
      const group = groupById.get(value(r, 'groupId'));
      return group ? [{ personId: value(r, 'personId'), group }] : [];
    }),
    info: rows.hubPersonInfoValues.flatMap((r) => {
      const item = itemById.get(value(r, 'itemId'));
      return item ? [{ personId: value(r, 'personId'), item, content: value(r, 'content') }] : [];
    }),
    relations: rows.hubPersonRelations.flatMap((r) => {
      const type = typeById.get(value(r, 'typeId'));
      return type && value(r, 'id') ? [{ id: value(r, 'id'), a: endpoint(r, 'A'), b: endpoint(r, 'B'), type }] : [];
    }),
  };
}

function readChoice(r: TableRow): PersonDirectoryChoice {
  return { id: value(r, 'id'), name: value(r, 'name'), sort: typeof r.values.sort === 'number' ? r.values.sort : undefined, archived: r.values.archived === true };
}

function syncLinks(table: LinkTable, existing: TableRow[], key: string, desired: Map<string, RowValues>, now: number): TableWrite {
  const append: RowValues[] = [];
  const update: NonNullable<TableWrite['update']> = [];
  for (const row of existing) {
    const id = value(row, 'id');
    const target = desired.get(value(row, key));
    desired.delete(value(row, key));
    if (!target) {
      update.push({ rowNumber: row.rowNumber, expectId: id, values: { deletedAt: now, updatedAt: now } });
    } else {
      const changes = Object.fromEntries(Object.entries(target).filter(([field, next]) => (row.values[field] ?? null) !== next));
      if (Object.keys(changes).length) update.push({ rowNumber: row.rowNumber, expectId: id, values: { ...changes, updatedAt: now } });
    }
  }
  for (const target of desired.values()) append.push({ id: newId(now), ...target, createdAt: now, updatedAt: now });
  return { table, append, update };
}

export class PersonDirectoryStore {
  constructor(private backend: Backend) {}

  private async readRows() {
    const results = await Promise.all(tables.map((table) => this.backend.read(table)));
    return Object.fromEntries(tables.map((table, i) => [table, results[i].filter(active)])) as Record<DirectoryTable, TableRow[]>;
  }

  async load(): Promise<PersonDirectorySnapshot> {
    const rows = await this.readRows();
    const now = Date.now();
    const writes = tables.flatMap((table): TableWrite[] => {
      const update = rows[table].filter((r) => !value(r, 'id') && (table === 'hubPersonRelations'
        ? value(r, 'typeId') : table === 'hubPersonGroupMembers' || table === 'hubPersonInfoValues'
          ? value(r, 'personId') : value(r, 'name'))).map((r) => {
        const values = { id: newId(now), createdAt: r.values.createdAt ?? now, updatedAt: r.values.updatedAt ?? now };
        Object.assign(r.values, values);
        return { rowNumber: r.rowNumber, expectId: '', values };
      });
      return update.length ? [{ table, update }] : [];
    });
    if (writes.length) await this.backend.writeBatch!(writes);
    return decode(rows);
  }

  // （2026-12-10 使用者決定：自訂清單、人物資料及關係按「儲存人物」一起寫入。）
  async save(draft: PersonDirectoryDraft, original: PersonDirectoryDraft | null) {
    const rows = await this.readRows();
    const snap = decode(rows);
    const id = draft.id;
    const existing = rows.hubPeople.find((r) => value(r, 'id') === id);
    if (original ? !existing || JSON.stringify(personDirectoryDraft(snap, id)) !== JSON.stringify(original) : existing) throw new ConflictError();
    const nickname = draft.nickname.trim();
    if (!nickname) throw new Error('請填暱稱');
    if (rows.hubPeople.some((r) => value(r, 'id') !== id && value(r, 'name') === nickname)) throw new Error(`已經有暱稱「${nickname}」`);
    const now = Date.now();
    const values: RowValues = {
      name: nickname, fullName: draft.fullName.trim() || null, archived: draft.archived || null,
      note: draft.note.trim() || null, updatedAt: now,
    };
    if (!original || JSON.stringify(draft.anniversaries) !== JSON.stringify(original.anniversaries)) {
      Object.assign(values, personAnniversaryValues(draft.anniversaries));
    }
    const writes: TableWrite[] = [existing
      ? { table: 'hubPeople', update: [{ rowNumber: existing.rowNumber, expectId: id, values }] }
      : { table: 'hubPeople', append: [{ ...values, id, createdAt: now,
        sort: rows.hubPeople.reduce((max, r) => Math.max(max, Number(r.values.sort) || 0), 0) + 1 }] }];

    const appendChoices = new Map<ChoiceTable, RowValues[]>();
    const resolve = (table: ChoiceTable, choice: PersonDirectoryChoice) => {
      const name = choice.name.trim();
      if (!name) throw new Error('請完成選填項目');
      if (choice.id) {
        if (rows[table].some((r) => value(r, 'id') === choice.id)) return choice.id;
        throw new ConflictError();
      }
      const saved = rows[table].find((r) => value(r, 'name') === name && value(r, 'id'));
      if (saved?.values.archived === true) throw new Error(`「${name}」已停用，請到共用清單管理重新啟用`);
      if (saved) return value(saved, 'id');
      const pending = appendChoices.get(table) ?? [];
      const found = pending.find((r) => r.name === name);
      if (found) return String(found.id);
      const choiceId = newId(now);
      pending.push({ id: choiceId, name, createdAt: now, updatedAt: now });
      appendChoices.set(table, pending);
      return choiceId;
    };
    const members = new Map(draft.groups.map((group) => {
      const groupId = resolve('hubPersonGroups', group);
      return [groupId, { personId: id, groupId }];
    }));
    const info = new Map<string, RowValues>();
    for (const { item, content } of draft.info) {
      const itemId = resolve('hubPersonInfoItems', item);
      if (!content.trim()) throw new Error(`請填寫「${item.name}」的內容`);
      if (info.has(itemId)) throw new Error(`「${item.name}」已經填寫`);
      info.set(itemId, { personId: id, itemId, content: content.trim() });
    }
    const ownRelations = rows.hubPersonRelations.filter((r) => value(r, 'personAId') === id || value(r, 'personBId') === id);
    const ownRelationIds = new Set(original?.relations.map((r) => r.id));
    const relationRows = new Map<string, RowValues>();
    const relationKeys = new Set<string>();
    const validEndpoint = (side: PersonRelationEndpoint) => side.id
      ? side.id === id || snap.people.some((p) => p.id === side.id) : !!side.name.trim();
    // （2026-12-10 使用者決定：A 是 B 的某個關係稱呼；兩邊讀取同一列。）
    for (const { id: relationId, a, b, type } of draft.relations) {
      if ((a.id !== id && b.id !== id) || a.id === b.id) throw new Error('請選擇另一個人物');
      if (!validEndpoint(a) || !validEndpoint(b)) throw new Error('請填寫關係人物');
      if (relationRows.has(relationId) || (!ownRelationIds.has(relationId) && rows.hubPersonRelations.some((r) => value(r, 'id') === relationId))) throw new ConflictError();
      const typeId = resolve('hubPersonRelationTypes', type);
      const key = JSON.stringify([a.id || a.name.trim(), b.id || b.name.trim(), typeId]);
      if (relationKeys.has(key)) throw new Error('同一段人物關係已經填寫');
      relationKeys.add(key);
      relationRows.set(relationId, {
        id: relationId, personAId: a.id || null, personAName: a.id ? null : a.name.trim(),
        personBId: b.id || null, personBName: b.id ? null : b.name.trim(), typeId,
      });
    }
    writes.push(...[...appendChoices].map(([table, append]) => ({ table, append })));
    writes.push(
      syncLinks('hubPersonGroupMembers', rows.hubPersonGroupMembers.filter((r) => value(r, 'personId') === id && hasKnownChoice(r, 'groupId', snap.groups)), 'groupId', members, now),
      syncLinks('hubPersonInfoValues', rows.hubPersonInfoValues.filter((r) => value(r, 'personId') === id && hasKnownChoice(r, 'itemId', snap.items)), 'itemId', info, now),
      syncLinks('hubPersonRelations', ownRelations.filter((r) => ownRelationIds.has(value(r, 'id'))), 'id', relationRows, now),
    );
    if (existing && value(existing, 'name') !== nickname) {
      await renameMoneyPersonReferences(this.backend, value(existing, 'name'), nickname, now);
    }
    await this.backend.writeBatch!(writes);
  }

  async updateChoice(kind: PersonDirectoryChoiceKind, original: PersonDirectoryChoice, draft: PersonDirectoryChoice) {
    const table = choiceTables[kind];
    const rows = (await this.backend.read(table)).filter(active);
    const row = rows.find((r) => value(r, 'id') === original.id);
    if (!row || JSON.stringify(readChoice(row)) !== JSON.stringify(original)) throw new ConflictError();
    const name = draft.name.trim();
    if (!name) throw new Error('請填名稱');
    if (rows.some((r) => r !== row && value(r, 'name') === name)) throw new Error(`已經有「${name}」`);
    await this.backend.update(table, [{ rowNumber: row.rowNumber, expectId: original.id, values: {
      name, sort: draft.sort ?? null, archived: draft.archived || null, updatedAt: Date.now(),
    } }]);
  }
}

function hasKnownChoice(row: TableRow, key: string, choices: PersonDirectoryChoice[]) {
  return choices.some((choice) => choice.id === value(row, key));
}

export function personRelatedCalendar(snap: CalendarSnapshot, id: string) {
  return [...snap.events, ...snap.recurrenceMasters].filter((e) => e.peopleIds?.includes(id))
    .sort((a, b) => b.startDate.localeCompare(a.startDate) || b.id.localeCompare(a.id));
}

export interface PersonMoneyRow {
  txn: Txn;
  line: Line | null;
  currency: string;
  remaining: number | null;
  rate: number | null;
  converted: number | null;
  status: '未結清' | '部分結清' | '已結清' | '已指定' | '尚未指定' | null;
}

/** （2026-12-14 使用者決定）人際頁沿用記帳逐筆結清及約定匯率；舊還款不猜對應的欠款。 */
export function personRelatedMoney(snap: MoneySnapshot, nickname: string, repaymentCurrency = 'TWD') {
  const transactions = snap.txns.filter((t) => t.paidBy === nickname || t.lines.some((l) => l.person === nickname))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.time ?? 0) - (a.time ?? 0));
  const debts = openRepaymentDebts(snap, nickname);
  const open = new Map(debts.map((debt) => [debt.line.id, debt]));
  const totals = new Map<string, number>();
  const addBalance = (currency: string, amount: number) => totals.set(currency, (totals.get(currency) ?? 0) + amount);
  let unassignedNet = 0;
  const rows: PersonMoneyRow[] = transactions.flatMap((txn): PersonMoneyRow[] => {
    const currency = txnCurrency(txn, snap.accounts);
    const lines = txn.lines.filter((line) => line.person === nickname);
    if (!lines.length) return [{ txn, line: null, currency, remaining: null, rate: null, converted: null, status: null }];
    return lines.map((line): PersonMoneyRow => {
      const base = { txn, line, currency, remaining: null, rate: null, converted: null };
      if (line.kind === '我欠他' || line.kind === '他欠我') {
        const remaining = open.get(line.id)?.remaining ?? 0;
        const status = remaining === 0 ? '已結清' : remaining < line.amount ? '部分結清' : '未結清';
        if (remaining) addBalance(currency, line.kind === '他欠我' ? remaining : -remaining);
        const rate = agreedDebtRate({ txn, line, currency }, repaymentCurrency);
        return { ...base, remaining, rate, status, converted: validAgreedRate(rate) ? roundMoney(line.amount * rate, repaymentCurrency) : null };
      }
      if (line.kind === '我還他' || line.kind === '他還我') {
        const assigned = !!txn.debtRepayment || !!txn.settles?.length;
        if (!assigned) {
          const amount = line.kind === '我還他' ? line.amount : -line.amount;
          addBalance(currency, amount);
          if (currency === repaymentCurrency) unassignedNet += amount;
        }
        return { ...base, rate: currency === repaymentCurrency ? 1 : null,
          converted: currency === repaymentCurrency ? line.amount : null, status: assigned ? '已指定' : '尚未指定' };
      }
      return { ...base, status: null };
    });
  });
  const missingRates = rows.filter((row) => (row.remaining ?? 0) > 0 && !validAgreedRate(row.rate));
  const unassigned = rows.filter((row) => row.status === '尚未指定');
  let net: number | null = null;
  let quoteError: string | null = null;
  if (!missingRates.length && !unassigned.some((row) => row.currency !== repaymentCurrency)) {
    try {
      const quote = repaymentQuote(debts, debts.map((debt) => ({ line: debt.line.id, rate: null })), repaymentCurrency);
      net = roundMoney((quote.side === '他還我' ? quote.expected : -quote.expected) + unassignedNet, repaymentCurrency);
    } catch (error) { quoteError = error instanceof Error ? error.message : String(error); }
  }
  const balances: PersonBalance[] = [...totals].map(([currency, amount]) => ({ person: nickname, currency, net: roundMoney(amount, currency) }))
    .filter((balance) => balance.net !== 0);
  return { transactions, balances, rows, net, missingRates, unassigned, quoteError };
}
