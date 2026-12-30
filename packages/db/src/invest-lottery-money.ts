import type { Backend } from './backend';
import { newId } from './ids';
import { InvestStore, type InvestAsset } from './invest';
import {
  chargeAmounts, confirmSide, LOTTERY_PARTS, LOTTERY_SIDES, LotteryStore, lotteryTotal, normalizeLottery, sideAccount, sideAmounts, sideDate, sideMode, sideMoneyId, validateLottery, withSideMoney,
  type Lottery, type LotteryAmounts, type LotteryPart, type LotterySide,
} from './invest-lottery';
import { investmentCategoryRoot, isLotteryMoney, LOTTERY_MONEY_REF, withMoneyLock } from './invest-money';
import { MoneyStore, roundMoney, type InvestmentCategoryKey, type LineInput, type MoneySnapshot, type Txn, type TxnInput } from './money';
import { parseDateText, parseDateTimeText, startOfDay, toDateKey } from './time';

// 股票抽籤 ↔ 記帳（2026-12-29 使用者決定：扣款分列價款與兩種費用，退款記負數支出並沿用扣款的分類與預算，都由使用者確認才產生）

const PART_FIELDS: Record<LotteryPart, InvestmentCategoryKey> = {
  principal: 'stockBuyCategoryId', applyFee: 'lotteryApplyFeeCategoryId', noticeFee: 'lotteryNoticeFeeCategoryId',
};
const PART_LABELS = {
  charge: { principal: '抽籤價款', applyFee: '抽籤申購手續費', noticeFee: '中籤通知費' },
  refund: { principal: '退回抽籤價款', applyFee: '退回申購手續費', noticeFee: '退回中籤通知費' },
} as const;
const AUTO_NOTE = /股票抽籤(扣款|退款)$/;

export interface LotteryCashEntry { id: string; amounts: LotteryAmounts }
export interface LotteryCashDetails {
  date: string;
  accountId: string;
  time?: string;
  store?: string | null;
  /** 各明細選的分類與預算（預算名稱），key 為 抽籤編號~項目 */
  lines?: Record<string, { category?: string | null; budget?: string | null }>;
}
export interface LotteryCashLine { key: string; root: string; input: LineInput; missingChargeLine: boolean }

const lineKey = (id: string, part: LotteryPart) => `${id}~${part}`;
const lineId = (moneyId: string, key: string) => `${moneyId}~${key}`;
const partNote = (symbol: string, l: Lottery, side: LotterySide, part: LotteryPart) =>
  `${symbol} ${PART_LABELS[side][part]}${side === 'charge' && part === 'principal' && l.shares && l.price ? `：${l.shares} 股 × 每股 ${l.price}` : ''}`;

export const lotteryMoneySide = (txn: Pick<Txn, 'investmentId'>): LotterySide => txn.investmentId === LOTTERY_MONEY_REF.refund ? 'refund' : 'charge';
export const lotteriesForMoney = (lotteries: Lottery[], moneyId: string, side: LotterySide) =>
  lotteries.filter((l) => sideMoneyId(l, side) === moneyId && !l.removePending);

type Ledger = Pick<MoneySnapshot, 'settings' | 'categories' | 'txns'>;

/** 2026-12-30 使用者決定：扣款與退款預設使用抽籤券商。同次異動有不同券商時由使用者選擇。 */
export function lotteryDefaultStore(rows: Pick<Lottery, 'broker'>[]): string | null {
  const brokers = new Set(rows.map((row) => row.broker.trim()));
  return brokers.size === 1 ? [...brokers][0] || null : null;
}

/** 2026-12-30 使用者決定：逐筆沿用原扣款明細，固定編號優先；舊資料只有能辨認的明細才帶入。 */
function chargeLine(l: Lottery, part: LotteryPart, charge: Txn, lotteries: Lottery[], assets: InvestAsset[]) {
  const spent = charge.lines.filter((line) => line.kind === '支出');
  const exact = spent.find((line) => line.id === lineId(charge.id, lineKey(l.id, part)));
  if (exact) return exact;
  if (l.chargeMoneyMode === 'linked' && spent.length === 1) return spent[0];
  const related = lotteries.filter((row) => row.chargeMoneyId === charge.id && !row.removePending);
  const symbol = (row: Lottery) => assets.find((asset) => asset.id === row.asset)?.symbol;
  const code = symbol(l);
  const note = `${code} ${PART_LABELS.charge[part]}`;
  if (code && related.filter((row) => symbol(row) === code).length === 1) {
    const named = spent.filter((line) => line.note === note || line.note?.startsWith(`${note}：`));
    if (named.length === 1) return named[0];
  }
  const amount = chargeAmounts(l)[part];
  if (!amount) return undefined;
  const matching = spent.filter((line) => line.amount === amount);
  const expected = related.flatMap((row) => Object.values(chargeAmounts(row))).filter((value) => value === amount);
  return matching.length === 1 && expected.length === 1 ? matching[0] : undefined;
}

function lineDefaults(l: Lottery, side: LotterySide, part: LotteryPart, ledger: Ledger, lotteries: Lottery[], assets: InvestAsset[]) {
  const root = investmentCategoryRoot(PART_FIELDS[part], ledger);
  const charge = side === 'refund' && l.chargeMoneyId ? ledger.txns.find((txn) => txn.id === l.chargeMoneyId) : undefined;
  const source = charge ? chargeLine(l, part, charge, lotteries, assets) : undefined;
  return { root, category: source ? source.category : root, budget: source?.budget ?? null, missingChargeLine: side === 'refund' && !!l.chargeMoneyId && !source };
}

/** 產生前的預覽與實際寫入共用同一份內容。 */
export function prepareLotteryCash(side: LotterySide, entries: LotteryCashEntry[], lotteries: Lottery[], assets: InvestAsset[], details: LotteryCashDetails,
  ledger: Pick<MoneySnapshot, 'settings' | 'categories' | 'txns' | 'accounts' | 'budgets'>) {
  if (!entries.length) throw new Error(`請先勾選要處理的${LOTTERY_SIDES[side]}`);
  if (!details.date || parseDateText(details.date) !== details.date) throw new Error(`請選擇實際${LOTTERY_SIDES[side]}日`);
  const account = ledger.accounts.find((item) => item.id === details.accountId && !item.archived);
  if (!account) throw new Error('請選擇記帳帳戶');
  if (account.currency !== 'TWD') throw new Error('股票抽籤請選擇台幣帳戶');
  const time = details.time ? parseDateTimeText(`${details.date} ${details.time}`) : startOfDay(details.date);
  if (time == null) throw new Error('請填有效的 24 小時制時間');
  const symbols: string[] = [], selectedLotteries: Lottery[] = [];
  const lines = entries.flatMap(({ id, amounts }): LotteryCashLine[] => {
    const lottery = lotteries.find((l) => l.id === id);
    const asset = assets.find((item) => item.id === lottery?.asset);
    if (!lottery || !asset) throw new Error('找不到抽籤紀錄，請重新整理');
    if (LOTTERY_PARTS.some((part) => !Number.isFinite(amounts[part]) || amounts[part] < 0)) throw new Error(`${asset.symbol}：金額請填 0 或正數`);
    if (lotteryTotal(amounts) <= 0) throw new Error(`${asset.symbol}：${LOTTERY_SIDES[side]}金額須大於 0`);
    symbols.push(asset.symbol);
    selectedLotteries.push(lottery);
    return LOTTERY_PARTS.flatMap((part) => {
      const amount = roundMoney(amounts[part], 'TWD');
      if (!amount) return [];
      const key = lineKey(id, part), chosen = details.lines?.[key], fallback = lineDefaults(lottery, side, part, ledger, lotteries, assets);
      const category = chosen?.category === undefined ? fallback.category : chosen.category;
      if (category && category !== fallback.root && !ledger.categories.some((item) => item.path === category && item.kind === '支出' && (!item.archived || category === fallback.category))) throw new Error('選取的記帳分類已變更，請重新選擇');
      const budget = chosen && 'budget' in chosen ? chosen.budget ?? null : fallback.budget;
      if (budget && !ledger.budgets.some((item) => item.name === budget)) throw new Error('選取的預算已變更，請重新選擇');
      return [{ key, root: fallback.root, missingChargeLine: fallback.missingChargeLine, input: { kind: '支出', amount: side === 'charge' ? amount : -amount, category, budget, note: partNote(asset.symbol, lottery, side, part) } }];
    });
  });
  const input: TxnInput = {
    time, dateOnly: !details.time, direction: side === 'charge' ? '出' : '入', account: account.name,
    amount: Math.abs(roundMoney(lines.reduce((sum, line) => sum + line.input.amount, 0), 'TWD')), paidBy: null, currency: null, toAccount: null, toAmount: null,
    store: details.store === undefined ? lotteryDefaultStore(selectedLotteries) : details.store?.trim() || null, branch: null, statementText: null, note: `${[...new Set(symbols)].join(', ')} 股票抽籤${LOTTERY_SIDES[side]}`, tagIds: [],
    investmentId: LOTTERY_MONEY_REF[side], investmentGenerated: true, investmentDeferred: false, lines: lines.map((line) => line.input),
  };
  return { input, lines };
}

export function canLinkLotteryCash(side: LotterySide, txn: Txn) {
  return !txn.investmentGenerated && txn.direction === (side === 'charge' ? '出' : '入') && !!txn.account && (!txn.investmentId || txn.investmentId === LOTTERY_MONEY_REF[side]);
}

/** 入帳價款原本等於扣款價款時，扣款確認或修正後跟著更新買進成本。 */
const syncListing = (prior: Lottery, next: Lottery): Lottery =>
  next.listedDate && prior.listedDate && prior.listedPrincipal === next.listedPrincipal && prior.listedPrincipal === chargeAmounts(prior).principal
    ? { ...next, listedPrincipal: chargeAmounts(next).principal } : next;

const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const sameAmounts = (a: LotteryAmounts, b: LotteryAmounts) => LOTTERY_PARTS.every((part) => a[part] === b[part]);
/** 和投資產生記帳共用同一把鎖，避免兩邊同時改同一筆記帳。 */
const lock = <T>(action: () => Promise<T>) => withMoneyLock('batch-generation', action);

export interface LotterySaveResult { id: string; error?: string }

export class LotteryMoney {
  readonly lotteries: LotteryStore;
  private readonly investments: InvestStore;
  constructor(backend: Backend, readonly money = new MoneyStore(backend, 'invest')) {
    this.lotteries = new LotteryStore(backend);
    this.investments = new InvestStore(backend);
  }

  private async find(ids: string[]) {
    const all = await this.lotteries.load();
    const rows = [...new Set(ids)].map((id) => {
      const row = all.find((l) => l.id === id);
      if (!row || row.removePending) throw new Error('抽籤紀錄已變更，請重新整理');
      return row;
    });
    return { all, rows };
  }

  /** 新增或修改；由抽籤建立的買進及產生的記帳一起更新，連到既有記帳的保留原資料。 */
  async save(input: Lottery): Promise<LotterySaveResult> {
    return lock(async () => {
      const assets = await this.investments.loadAssets();
      const draft = normalizeLottery(input);
      validateLottery(draft, assets);
      if (!input.id) {
        const id = newId();
        await this.lotteries.write([{ ...draft, id }], { create: true });
        return { id };
      }
      const all = await this.lotteries.load();
      const current = all.find((l) => l.id === input.id);
      if (!current || current.removePending || current.updatedAt !== input.updatedAt) throw new Error('抽籤紀錄已變更，請重新整理後再修改');
      return { id: draft.id, ...await this.writeChanged([{ prior: current, next: draft }], all) };
    });
  }

  /** 多筆一次確認結果或進度。 */
  async saveMany(inputs: Lottery[]) {
    return lock(async () => {
      const assets = await this.investments.loadAssets();
      const { rows, all } = await this.find(inputs.map((l) => l.id));
      const changes = inputs.map((input) => {
        const prior = rows.find((row) => row.id === input.id)!;
        if (prior.updatedAt !== input.updatedAt) throw new Error('抽籤紀錄已變更，請重新整理後再修改');
        const next = normalizeLottery(input);
        validateLottery(next, assets);
        return { prior, next };
      });
      return this.writeChanged(changes, all);
    });
  }

  private async writeChanged(changes: { prior: Lottery; next: Lottery }[], all: Lottery[]): Promise<{ error?: string }> {
    const touched = new Map<string, LotterySide>();
    const rows = changes.map(({ prior, next }) => {
      let row = next;
      for (const side of ['charge', 'refund'] as const) {
        const moneyId = sideMoneyId(prior, side);
        if (sideMode(prior, side) !== 'generated') continue;
        const moved = sideDate(prior, side) !== sideDate(next, side) || sideAccount(prior, side) !== sideAccount(next, side);
        if (moved && lotteriesForMoney(all, moneyId, side).length > 1) throw new Error(`這筆${LOTTERY_SIDES[side]}和其他股票合併成一筆記帳，請先取消${LOTTERY_SIDES[side]}記帳再改日期或帳戶`);
        if (!moved && prior.asset === next.asset && prior.price === next.price && prior.shares === next.shares && sameAmounts(sideAmounts(prior, side), sideAmounts(next, side))) continue;
        if (lotteryTotal(sideAmounts(next, side)) <= 0) throw new Error(`已有${LOTTERY_SIDES[side]}記帳，金額須大於 0；沒有${LOTTERY_SIDES[side]}請先取消記帳`);
        touched.set(moneyId, side);
        row = withSideMoney(row, side, moneyId, 'generated', true);
      }
      return syncListing(prior, row);
    });
    await this.lotteries.write(rows);
    const errors: string[] = [];
    for (const [moneyId, side] of touched) {
      try { await this.finish(moneyId, side); } catch (error) { errors.push(message(error)); }
    }
    return errors.length ? { error: errors.join('；') } : {};
  }

  /** 確認實際扣款／退款，但先不產生記帳。 */
  async confirm(side: LotterySide, entries: LotteryCashEntry[], details: Pick<LotteryCashDetails, 'date' | 'accountId'>) {
    return lock(async () => {
      const [{ rows }, assets] = await Promise.all([this.find(entries.map((entry) => entry.id)), this.investments.loadAssets()]);
      const next = rows.map((row) => {
        if (sideMoneyId(row, side)) throw new Error('已有記帳，請重新整理');
        const l = syncListing(row, normalizeLottery(confirmSide(row, side, details.date, entries.find((entry) => entry.id === row.id)!.amounts, details.accountId)));
        validateLottery(l, assets);
        return l;
      });
      await this.lotteries.write(next);
    });
  }

  async generate(side: LotterySide, entries: LotteryCashEntry[], details: LotteryCashDetails): Promise<{ moneyId: string; error?: string }> {
    return lock(async () => {
      const [{ rows, all }, assets, ledger] = await Promise.all([this.find(entries.map((entry) => entry.id)), this.investments.loadAssets(), this.money.load()]);
      if (rows.some((row) => sideMoneyId(row, side))) throw new Error('勾選的抽籤已有記帳，請重新整理');
      if (rows.some((row) => row.chargePending || row.refundPending)) throw new Error('請先完成待同步的抽籤記帳');
      const { input, lines } = prepareLotteryCash(side, entries, all, assets, details, ledger);
      const moneyId = `invest-lottery-${newId()}`;
      const cashDraft = JSON.stringify({ ...input, lines: lines.map((line) => ({ ...line.input, id: lineId(moneyId, line.key) })) });
      const next = rows.map((row) => {
        const l = syncListing(row, normalizeLottery(confirmSide(row, side, details.date, entries.find((entry) => entry.id === row.id)!.amounts, details.accountId)));
        validateLottery(l, assets);
        return { ...withSideMoney(l, side, moneyId, 'generated', true), cashDraft };
      });
      // 先記下待同步與固定編號，再寫記帳；中途中斷時重試不會重複入帳。
      await this.lotteries.write(next);
      try { await this.finish(moneyId, side); return { moneyId }; }
      catch (error) { return { moneyId, error: message(error) }; }
    });
  }

  async retry(moneyId: string, side: LotterySide) {
    return lock(() => this.finish(moneyId, side));
  }

  /** 依抽籤資料更新（或補建）由抽籤產生的記帳；重複執行結果相同。 */
  private async finish(moneyId: string, side: LotterySide, excluding = '') {
    const all = await this.lotteries.load();
    const rows = lotteriesForMoney(all, moneyId, side).filter((l) => l.id !== excluding);
    if (rows.some((l) => sideMode(l, side) !== 'generated')) throw new Error('這筆不是由抽籤產生的記帳');
    const [assets, ledger] = await Promise.all([this.investments.loadAssets(), this.money.load()]);
    const txn = ledger.txns.find((item) => item.id === moneyId);
    if (txn && (!txn.investmentGenerated || txn.investmentId !== LOTTERY_MONEY_REF[side])) throw new Error('這筆記帳已連到其他投資紀錄');
    if (!rows.length) { if (txn) await this.money.deleteTxn(txn); return; }
    const draft = rows.find((l) => l.cashDraft)?.cashDraft;
    const base: TxnInput | undefined = txn ?? (draft ? JSON.parse(draft) as TxnInput : undefined);
    if (!base) {
      // 記帳已不存在（例如直接在試算表刪除）：恢復待產生。
      await this.lotteries.write(rows.map((l) => withSideMoney(l, side, '', '', false)));
      return;
    }
    if (base.payments?.length || base.origCurrency) throw new Error('這筆抽籤記帳有拆分付款或外幣資料，請先在記帳 APP 改回單一台幣帳戶');
    const account = ledger.accounts.find((item) => item.id === sideAccount(rows[0], side));
    if (!account) throw new Error('找不到記帳帳戶，請在抽籤紀錄重新選擇');
    const existing = new Map(base.lines.map((line) => [line.id, line]));
    const symbols: string[] = [];
    const lines = rows.flatMap((l) => {
      const symbol = assets.find((item) => item.id === l.asset)?.symbol ?? '';
      if (!symbols.includes(symbol)) symbols.push(symbol);
      const amounts = sideAmounts(l, side);
      return LOTTERY_PARTS.flatMap((part): LineInput[] => {
        const id = lineId(moneyId, lineKey(l.id, part)), old = existing.get(id);
        if (!amounts[part]) return [];
        const defaults = lineDefaults(l, side, part, ledger, all, assets), auto = partNote(symbol, l, side, part);
        const amount = side === 'charge' ? amounts[part] : -amounts[part];
        if (!old) return [{ id, kind: '支出', amount, category: defaults.category, budget: defaults.budget, note: auto }];
        return [{ ...old, amount, note: !old.note || old.note.includes(PART_LABELS[side][part]) ? auto : old.note }];
      });
    });
    const date = sideDate(rows[0], side);
    const input: TxnInput = { ...base, account: account.name, time: startOfDay(date) + (base.dateOnly ? 0 : base.time - startOfDay(toDateKey(base.time))),
      amount: Math.abs(roundMoney(lines.reduce((sum, line) => sum + line.amount, 0), 'TWD')), lines,
      note: !base.note || AUTO_NOTE.test(base.note) ? `${symbols.join(', ')} 股票抽籤${LOTTERY_SIDES[side]}` : base.note,
      investmentId: LOTTERY_MONEY_REF[side], investmentGenerated: true, investmentDeferred: false };
    await this.money.ensureInvestmentCategories(lines.flatMap((line) => line.category ? [{ path: line.category, kind: '支出' as const, invested: true }] : []));
    await this.money.saveTxn(input, undefined, moneyId);
    const pending = rows.filter((l) => l.cashDraft || (side === 'charge' ? l.chargePending : l.refundPending));
    if (pending.length) await this.lotteries.write(pending.map((l) => ({ ...withSideMoney(l, side, moneyId, 'generated', false), cashDraft: '' })));
  }

  async link(side: LotterySide, entries: LotteryCashEntry[], moneyId: string) {
    return lock(async () => {
      const [{ rows }, assets, ledger] = await Promise.all([this.find(entries.map((entry) => entry.id)), this.investments.loadAssets(), this.money.load()]);
      const txn = ledger.txns.find((item) => item.id === moneyId);
      if (!rows.length || !txn || !canLinkLotteryCash(side, txn)) throw new Error('請選擇可連結的記帳交易');
      if (rows.some((row) => sideMoneyId(row, side))) throw new Error('勾選的抽籤已有記帳，請重新整理');
      const accountId = ledger.accounts.find((item) => item.name === txn.account)?.id ?? '';
      const next = rows.map((row) => {
        const l = syncListing(row, normalizeLottery(confirmSide(row, side, txn.date, entries.find((entry) => entry.id === row.id)!.amounts, accountId)));
        validateLottery(l, assets);
        return withSideMoney(l, side, moneyId, 'linked', true);
      });
      await this.lotteries.write(next);
      await this.finishLink(moneyId, side);
    });
  }

  private async finishLink(moneyId: string, side: LotterySide) {
    const txn = (await this.money.load()).txns.find((item) => item.id === moneyId);
    const rows = lotteriesForMoney(await this.lotteries.load(), moneyId, side);
    if (!txn) { await this.lotteries.write(rows.map((l) => withSideMoney(l, side, '', '', false))); return; }
    if (!txn.investmentId) await this.money.setInvestmentLink(moneyId, LOTTERY_MONEY_REF[side], null);
    const pending = rows.filter((l) => side === 'charge' ? l.chargePending : l.refundPending);
    if (pending.length) await this.lotteries.write(pending.map((l) => withSideMoney(l, side, moneyId, 'linked', false)));
  }

  async retryLink(moneyId: string, side: LotterySide) {
    return lock(() => this.finishLink(moneyId, side));
  }

  /** 取消這檔的記帳：產生的只移除這檔明細並重算合計，連結的只解除連結；實際日期與金額保留，可再次產生。 */
  async cancel(id: string, side: LotterySide) {
    return lock(async () => {
      const { rows: [row] } = await this.find([id]);
      if (!sideMoneyId(row, side)) return;
      await this.release(row, side);
      await this.lotteries.write([{ ...withSideMoney(row, side, '', '', false), cashDraft: '' }]);
    });
  }

  private async release(row: Lottery, side: LotterySide) {
    const moneyId = sideMoneyId(row, side);
    if (!moneyId) return;
    if (sideMode(row, side) === 'generated') return this.finish(moneyId, side, row.id);
    const others = lotteriesForMoney(await this.lotteries.load(), moneyId, side).filter((l) => l.id !== row.id);
    if (others.length) return;
    const txn = (await this.money.load()).txns.find((item) => item.id === moneyId);
    if (txn?.investmentId === LOTTERY_MONEY_REF[side]) await this.money.setInvestmentLink(moneyId, null, LOTTERY_MONEY_REF[side]);
  }

  /** 刪除抽籤：先標記待刪除，處理完兩邊記帳後連同自動建立的買進一起刪除。 */
  async remove(id: string) {
    return lock(async () => {
      const row = (await this.lotteries.load()).find((l) => l.id === id);
      if (!row) return;
      const marked = { ...row, removePending: true };
      if (!row.removePending && (row.chargeMoneyId || row.refundMoneyId)) await this.lotteries.write([marked]);
      for (const side of ['refund', 'charge'] as const) await this.release(marked, side);
      await this.lotteries.write([marked], { remove: true });
    });
  }

  /** 從記帳 APP 修改由抽籤產生的扣款／退款，金額、日期與帳戶同步回抽籤。 */
  async saveFromMoney(input: TxnInput, existing: Txn) {
    if (!isLotteryMoney(existing) || !existing.investmentGenerated) throw new Error('找不到這筆連動的抽籤紀錄');
    const side = lotteryMoneySide(existing);
    return lock(async () => {
      const [all, assets, ledger] = await Promise.all([this.lotteries.load(), this.investments.loadAssets(), this.money.load()]);
      const rows = lotteriesForMoney(all, existing.id, side);
      if (!rows.length) throw new Error('找不到這筆連動的抽籤紀錄');
      const account = ledger.accounts.find((item) => item.name === input.account);
      if (!account || account.currency !== 'TWD' || input.origCurrency || input.payments?.length || input.paidBy || input.direction !== existing.direction) {
        throw new Error('抽籤記帳須保留原本的收支方向，並使用單一台幣帳戶');
      }
      const sign = side === 'charge' ? 1 : -1;
      const amounts = new Map(rows.map((l) => [l.id, { principal: 0, applyFee: 0, noticeFee: 0 } as LotteryAmounts]));
      for (const line of input.lines) {
        const [id, part] = line.id?.startsWith(`${existing.id}~`) ? line.id.slice(existing.id.length + 1).split('~') : [];
        const target = id ? amounts.get(id) : undefined;
        if (!target || line.kind !== '支出' || line.amount * sign < 0) throw new Error('抽籤記帳請保留原本的明細項目，只調整金額、分類或預算；其他變更請到投資的股票抽籤修改');
        target[part as LotteryPart] = Math.abs(line.amount);
      }
      const date = toDateKey(input.time);
      const next = rows.map((row) => {
        const value = amounts.get(row.id)!;
        if (lotteryTotal(value) <= 0) throw new Error('要移除其中一檔，請到投資的股票抽籤取消該檔記帳');
        const l = syncListing(row, normalizeLottery(confirmSide(row, side, date, value, account.id)));
        validateLottery(l, assets);
        return l;
      });
      await this.money.saveTxn({ ...input, investmentId: existing.investmentId, investmentGenerated: true, investmentDeferred: false }, existing, existing.id);
      try { await this.lotteries.write(next); }
      catch (error) { throw new Error(`記帳已儲存，抽籤紀錄同步失敗。請再按一次儲存重試。 ${message(error)}`); }
      return existing.id;
    });
  }

  /** 從記帳 APP 刪除抽籤的扣款／退款；抽籤恢復待產生，實際資料保留。 */
  async deleteFromMoney(txn: Txn) {
    const side = lotteryMoneySide(txn);
    return lock(async () => {
      const rows = lotteriesForMoney(await this.lotteries.load(), txn.id, side);
      await this.money.deleteTxn(txn);
      await this.lotteries.write(rows.map((l) => ({ ...withSideMoney(l, side, '', '', false), cashDraft: '' })));
    });
  }
}
