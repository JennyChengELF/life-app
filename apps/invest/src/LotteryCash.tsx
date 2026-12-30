import { useState } from 'react';
import {
  canLinkLotteryCash, fmtMoney, investmentCategoryChoices, LOTTERY_PARTS, LOTTERY_SIDES, lotteryDefaultStore, lotteryTotal, prepareLotteryCash, recentStores, sideAccount, sideAmounts, sideDate, sideDue, todayKey, toHHmm,
  type InvestAsset, type Lottery, type LotteryAmounts, type LotteryCashDetails, type LotteryCashEntry, type LotterySide, type MoneySnapshot,
} from '@life/db';
import { AccountSelect } from '@life/ui/account-select';
import { BudgetSelect } from '@life/ui/budget-select';
import { OrganizationPicker } from '@life/ui/organization-picker';
import { TimeField } from '@life/ui/time-field';

export interface LotteryCashActions {
  onGenerate: (side: LotterySide, entries: LotteryCashEntry[], details: LotteryCashDetails) => void;
  onConfirm: (side: LotterySide, entries: LotteryCashEntry[], details: Pick<LotteryCashDetails, 'date' | 'accountId'>) => void;
  onLink: (side: LotterySide, entries: LotteryCashEntry[], moneyId: string) => void;
}
type Mode = 'new' | 'existing' | 'later';
const AMOUNT_LABELS = { principal: '價款', applyFee: '申購手續費', noticeFee: '中籤通知費' } as const;
const toNumber = (text: string) => text.trim() === '' ? 0 : Number(text);

/** 確認實際扣款／退款並記帳；同一次銀行異動的多檔股票可合併成一筆。 */
export function LotteryCash({ side, rows, lotteries, assets, money, busy, initialMode = 'new', onLoadMoney, onCancel, onGenerate, onConfirm, onLink }: LotteryCashActions & {
  side: LotterySide; rows: Lottery[]; lotteries: Lottery[]; assets: InvestAsset[]; money: MoneySnapshot | null; busy: boolean; initialMode?: Mode;
  onLoadMoney: () => void; onCancel: () => void;
}) {
  const word = LOTTERY_SIDES[side], today = todayKey();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [dateOverride, setDate] = useState<string>();
  const [accountOverride, setAccount] = useState<string>();
  const [edits, setEdits] = useState<Record<string, Partial<Record<keyof LotteryAmounts, string>>>>({});
  const [lines, setLines] = useState<NonNullable<LotteryCashDetails['lines']>>({});
  const [time, setTime] = useState('');
  const [storeOverride, setStore] = useState<string | null>();
  const store = storeOverride === undefined ? lotteryDefaultStore(rows) : storeOverride;
  const [moneyId, setMoneyId] = useState('');
  const planned = rows.map((l) => sideDate(l, side) || sideDue(l, side)).find(Boolean) ?? '';
  const date = dateOverride ?? (planned && planned <= today ? planned : today);
  const accountId = accountOverride ?? rows.map((l) => sideAccount(l, side)).find(Boolean) ?? '';
  const account = money?.accounts.find((item) => item.id === accountId && !item.archived);
  const entries = rows.map((l) => {
    const amounts = sideAmounts(l, side), edit = edits[l.id] ?? {};
    return { id: l.id, amounts: Object.fromEntries(LOTTERY_PARTS.map((part) => [part, edit[part] == null ? amounts[part] : toNumber(edit[part]!)])) as unknown as LotteryAmounts };
  });
  const invalid = entries.some(({ amounts }) => LOTTERY_PARTS.some((part) => !Number.isFinite(amounts[part]) || amounts[part] < 0));
  const total = entries.reduce((sum, entry) => sum + lotteryTotal(entry.amounts), 0);
  const matching = mode === 'existing' ? money?.txns.filter((txn) => txn.date === date && canLinkLotteryCash(side, txn)) ?? [] : [];
  const existing = matching.find((txn) => txn.id === moneyId);
  const details: LotteryCashDetails = { date, accountId: account?.id ?? '', time, store: storeOverride, lines };
  let preview: ReturnType<typeof prepareLotteryCash> | undefined, problem = '';
  if (mode === 'new' && money) {
    try { preview = prepareLotteryCash(side, entries, lotteries, assets, details, money); }
    catch (error) { problem = error instanceof Error ? error.message : String(error); }
  }
  const future = date > today;
  const confirmed = rows.every((l) => sideDate(l, side));
  const name = (l: Lottery) => { const asset = assets.find((item) => item.id === l.asset); return `${asset?.symbol ?? ''} ${asset?.name ?? ''}`.trim(); };
  return <>
    <div className="invest-actions" role="group" aria-label="記帳方式">
      {([['new', '產生新記帳'], ['existing', '連到既有記帳'], ...(confirmed ? [] : [['later', '只確認，稍後記帳']])] as [Mode, string][]).map(([key, label]) =>
        <button type="button" key={key} className={mode === key ? 'btn primary' : 'btn'} aria-pressed={mode === key} disabled={busy} onClick={() => setMode(key)}>{label}</button>)}
    </div>
    <div className="invest-grid invest-cash-fields">
      <label className="field">實際{word}日<input type="date" max={today} value={date} disabled={busy} onChange={(e) => { setDate(e.currentTarget.value); setMoneyId(''); }} /></label>
      {mode === 'new' && <TimeField allowEmpty value={time} onChange={setTime} disabled={busy} label="時間（選填，24 小時制）" />}
      {mode === 'existing' && <label className="field">既有記帳交易
        <select value={existing?.id ?? ''} disabled={busy || !matching.length} onChange={(e) => setMoneyId(e.currentTarget.value)}>
          <option value="">{!money ? busy ? '讀取中…' : '無法讀取記帳資料' : matching.length ? `選擇已入帳的${word}` : `這一天沒有可連結的${word}`}</option>
          {matching.map((txn) => <option key={txn.id} value={txn.id}>{[txn.dateOnly ? '' : toHHmm(txn.time), txn.account, fmtMoney(txn.amount), txn.store, txn.note || txn.lines[0]?.category].filter(Boolean).join(' · ')}</option>)}
        </select>
        {existing && existing.amount !== total && <small className="field-help warn">記帳金額 {fmtMoney(existing.amount)} 和{word}合計 {fmtMoney(total)} 不同，仍可連結。</small>}</label>}
    </div>
    {mode !== 'existing' && money && <AccountSelect label={`${word}帳戶`} accounts={money.accounts.filter((item) => item.currency === 'TWD')} value={account?.name ?? null}
      disabled={busy} onChange={(value) => setAccount(money.accounts.find((item) => item.name === value)?.id ?? '')} />}
    {rows.map((l, index) => <fieldset className="lottery-amounts" key={l.id}>
      <legend>{name(l)}{l.broker && <small className="muted"> · {l.broker}</small>}</legend>
      <div className="lottery-amount-grid">{LOTTERY_PARTS.map((part) => <label className="field" key={part}>{side === 'refund' ? '退回' : ''}{AMOUNT_LABELS[part]}
        <input type="number" inputMode="decimal" min="0" step="1" value={edits[l.id]?.[part] ?? sideAmounts(l, side)[part]} disabled={busy}
          onChange={(e) => { const value = e.currentTarget.value; setEdits((previous) => ({ ...previous, [l.id]: { ...previous[l.id], [part]: value } })); }} /></label>)}</div>
      <small className="muted">合計 {fmtMoney(lotteryTotal(entries[index].amounts))}</small>
    </fieldset>)}
    {mode === 'new' && money && <OrganizationPicker label="店家 / 對象（選填）" value={store} organizations={money.orgs} recent={recentStores(money.txns)} busy={busy}
      onSelect={(org) => setStore(org?.name ?? null)} onCreate={(value) => { setStore(value); return true; }} />}
    {future && <p role="status" className="msg warn">實際{word}日不能晚於今天，尚未{word}請先保留。</p>}
    {problem && <p role="status" className="msg warn">{problem}</p>}
    {preview && <section aria-label="記帳預覽">
      <h3>記帳預覽</h3>
      <p><strong>{side === 'charge' ? '支出' : '退款'} {fmtMoney(total)}</strong> · {[date, time, account?.name, store].filter(Boolean).join(' · ')}</p>
      {side === 'refund' && <p className="hint">退款記為負數支出，會減少原分類的支出並補回原預算。</p>}
      <ul className="invest-cash-lines">{preview.lines.map(({ key, root, input: line, missingChargeLine }) => {
        const choices = investmentCategoryChoices(money!, root, '支出').map((item) => item.path);
        const category = line.category ?? '';
        // 只保存使用者實際修改的欄位；產生時其餘欄位依最新原扣款資料補入（2026-12-30）。
        const update = (value: { category?: string | null; budget?: string | null }) => setLines((previous) => ({ ...previous, [key]: { ...previous[key], ...value } }));
        return <li key={key}><span>{line.note}
          {missingChargeLine && <small className="field-help warn">找不到可唯一對應的原扣款明細，請確認分類及預算。</small>}
          <select aria-label={`${line.note} 的記帳分類`} value={category} disabled={busy} onChange={(e) => update({ category: e.currentTarget.value || null })}>
            {[...new Set([root, category, ...choices])].map((path) => <option key={path} value={path}>{path ? path.replaceAll(' / ', '／') : '尚未選分類'}</option>)}
          </select>
          <BudgetSelect snap={money!} kind="支出" value={line.budget ?? null} disabled={busy} label={`${line.note} 的預算`} onChange={(budget) => update({ budget })} />
        </span><strong>{fmtMoney(line.amount)}</strong></li>;
      })}</ul>
    </section>}
    <div className="sticky-form-actions">
      {mode === 'new' && <button type="button" className="btn primary" disabled={busy || !preview || future} onClick={() => {
        if (!preview) return;
        onGenerate(side, entries, details);
      }}>確認產生一筆記帳</button>}
      {mode === 'existing' && <button type="button" className="btn primary" disabled={busy || !existing || future || invalid} onClick={() => existing && onLink(side, entries, existing.id)}>確認連結</button>}
      {mode === 'later' && <button type="button" className="btn primary" disabled={busy || future || invalid || !date} onClick={() => onConfirm(side, entries, { date, accountId: account?.id ?? '' })}>確認已{word}</button>}
      <button type="button" className="btn" disabled={busy} onClick={onCancel}>取消</button>
      {!money && <button type="button" className="btn" disabled={busy} onClick={onLoadMoney}>重試讀取帳戶</button>}
    </div>
  </>;
}
