import { useState } from 'react';
import { canLinkInvestmentCash, fmtMoney, LOTTERY_SIDES, lotteryCashCandidates, lotteryTotal, sideAccount, sideAmounts, sideDate, sideDue, investmentCashCandidates, investmentCategoryChoices, INVEST_KINDS, investDate, prepareInvestmentCashBatch,
  recentStores, toHHmm, txnCurrency, type InvestmentCashBatchDetails, type InvestSnapshot, type Lottery, type LotterySide, type MoneySnapshot } from '@life/db';
import { AccountSelect } from '@life/ui/account-select';
import { BudgetSelect } from '@life/ui/budget-select';
import { OrganizationPicker } from '@life/ui/organization-picker';
import { TimeField } from '@life/ui/time-field';
import { formatInvestmentAmount } from './display';
import { LotteryCash, type LotteryCashActions } from './LotteryCash';

export function CashBatch({ snap, money, busy, lotteries, lotteryCash, onOpenLottery, onLoadMoney, onConfirm, onLink, onEdit, onCancel }: {
  snap: InvestSnapshot; money: MoneySnapshot | null; busy: boolean;
  lotteries: Lottery[]; lotteryCash: LotteryCashActions; onOpenLottery: (id: string) => void;
  onLoadMoney: () => void;
  onConfirm: (ids: string[], date: string, account: string, categories: Record<string, string>, details: InvestmentCashBatchDetails) => void;
  onLink: (ids: string[], date: string, moneyId: string) => void;
  onEdit: (id: string) => void;
  onCancel: () => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [lotteryPick, setLotteryPick] = useState<{ side: LotterySide; ids: string[] }>({ side: 'charge', ids: [] });
  const [dateOverride, setDateOverride] = useState<string>();
  const [accountOverride, setAccountOverride] = useState<string>();
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [moneyId, setMoneyId] = useState('');
  const [lineCategories, setLineCategories] = useState<Record<string, string>>({});
  const [time, setTime] = useState('');
  const [store, setStore] = useState<string | null>(null);
  const [budgetIds, setBudgetIds] = useState<Record<string, string>>({});
  const budgets = money?.budgets.filter((budget) => !budget.archived) ?? [];
  const candidates = investmentCashCandidates(snap.events);
  const rows = candidates.filter((row) => selected.includes(row.id));
  const first = rows[0];
  const lotteryRows = lotteryCashCandidates(lotteries, lotteryPick.side).filter((l) => lotteryPick.ids.includes(l.id));
  const dividend = rows.length === 1 && first.kind === 'dividend' ? first : undefined;
  const details: InvestmentCashBatchDetails = { time, store, lineCategories,
    budgetIds: Object.fromEntries(Object.entries(budgetIds).filter(([, id]) => budgets.some((budget) => budget.id === id))) };
  const date = dateOverride ?? rows.find((row) => row.cashDate)?.cashDate ?? (mode === 'existing' && first ? investDate(first) : '');
  const accountName = accountOverride ?? rows.find((row) => row.cashAccount)?.cashAccount ?? '';
  const accounts = money?.accounts.filter((account) => !account.archived) ?? [];
  const account = accounts.find((item) => item.name === accountName);
  const matching = mode === 'existing' && date
    ? money?.txns.filter((txn) => txn.date === date && canLinkInvestmentCash(rows, txn)) ?? [] : [];
  const existing = matching.find((txn) => txn.id === moneyId);
  let preview: ReturnType<typeof prepareInvestmentCashBatch> | undefined;
  let problem = '';
  if (rows.length && mode === 'new') {
    try {
      preview = prepareInvestmentCashBatch(rows, snap.assets, date, accountName, account?.currency ?? '', details, budgets, money ?? undefined);
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
  }

  return <section className="card">
    <h2>產生記帳</h2>
    <p className="hint">勾選同一次銀行扣款的投資，或選一筆實際入帳；券商同一次退回的手續費折讓可一起勾選。已手動記過的交易請使用「連到既有記帳」。</p>
    {candidates.length ? <ul className="invest-list invest-cash-list">
      {candidates.map((row) => {
        const asset = snap.assets.find((item) => item.id === row.asset);
        const amount = row.kind === 'switch' ? row.externalFee : row.cashAmount;
        const checked = selected.includes(row.id);
        const source = row.kind === 'rebate' ? snap.events.find((item) => item.id === row.sourceEvent) : undefined;
        return <li key={row.id}>
          <label>
            <input type="checkbox" checked={checked} disabled={busy} onChange={() => {
              setLotteryPick((current) => ({ ...current, ids: [] }));
              setSelected((current) => checked ? current.filter((id) => id !== row.id) : [...current, row.id]);
            }} />
            <span><strong>{asset?.symbol} {asset?.name} · {INVEST_KINDS[row.kind]}</strong>
              <small>{row.cashDate || `${investDate(row)} · 扣款／入帳日未填`} · {row.cashAccount || '帳戶未填'}
                {amount != null && ` · ${formatInvestmentAmount(amount, row.cashCurrency)}`}</small>
              {source && <small>原交易 {investDate(source)} {INVEST_KINDS[source.kind]}</small>}
            </span>
          </label>
          <button className="link" type="button" disabled={busy} onClick={() => onEdit(row.id)}>編輯</button>
        </li>;
      })}
    </ul> : <p className="hint">目前沒有待產生記帳的投資紀錄。</p>}
    {/* （2026-12-29 使用者決定：到了預計日的抽籤扣款／退款自動列入，確認銀行實際異動後才產生。） */}
    {(['charge', 'refund'] as const).map((side) => {
      const list = lotteryCashCandidates(lotteries, side);
      return list.length > 0 && <section key={side}><h3>股票抽籤{LOTTERY_SIDES[side]}</h3><ul className="invest-list invest-cash-list">{list.map((l) => {
        const asset = snap.assets.find((item) => item.id === l.asset), checked = lotteryPick.side === side && lotteryPick.ids.includes(l.id);
        const account = money?.accounts.find((item) => item.id === sideAccount(l, side))?.name;
        return <li key={l.id}><label><input type="checkbox" checked={checked} disabled={busy} onChange={() => {
          setSelected([]);
          setLotteryPick((current) => ({ side, ids: current.side !== side ? [l.id] : checked ? current.ids.filter((id) => id !== l.id) : [...current.ids, l.id] }));
        }} /><span><strong>{asset?.symbol} {asset?.name !== asset?.symbol && asset?.name} · 抽籤{LOTTERY_SIDES[side]}</strong>
          <small>{sideDate(l, side) ? `${sideDate(l, side)} 已確認` : `預計 ${sideDue(l, side)}，尚未確認`} · {account ?? '帳戶未填'} · {fmtMoney(lotteryTotal(sideAmounts(l, side)))}</small></span></label>
          <button className="link" type="button" disabled={busy} onClick={() => onOpenLottery(l.id)}>查看</button></li>;
      })}</ul></section>;
    })}
    {lotteryRows.length > 0 && <LotteryCash key={lotteryPick.side} side={lotteryPick.side} rows={lotteryRows} lotteries={lotteries} assets={snap.assets} money={money} busy={busy}
      onLoadMoney={onLoadMoney} onCancel={onCancel} {...lotteryCash} />}
    {rows.length > 0 && <>
      <div className="invest-actions" role="group" aria-label="記帳方式">
        <button type="button" className={mode === 'new' ? 'btn primary' : 'btn'} aria-pressed={mode === 'new'} disabled={busy}
          onClick={() => setMode('new')}>產生新記帳</button>
        <button type="button" className={mode === 'existing' ? 'btn primary' : 'btn'} aria-pressed={mode === 'existing'} disabled={busy}
          onClick={() => setMode('existing')}>連到既有記帳</button>
      </div>
      <div className="invest-grid invest-cash-fields">
        <label className="field">{mode === 'existing' ? '記帳日期' : '扣款／入帳日'}<input type="date" value={date} disabled={busy}
          onChange={(e) => { setDateOverride(e.currentTarget.value); setMoneyId(''); }} /></label>
        {mode === 'new' && <TimeField allowEmpty value={time} onChange={setTime} disabled={busy} label="時間（選填，24 小時制）" />}
        {mode === 'new' ? <AccountSelect label="記帳帳戶" accounts={money?.accounts ?? []} value={account?.name ?? null}
          disabled={busy || !money} onChange={(name) => setAccountOverride(name ?? '')} /> : <label className="field">既有記帳交易
          <select value={existing?.id ?? ''} disabled={busy || !matching.length} onChange={(e) => setMoneyId(e.currentTarget.value)}>
            <option value="">{!date ? '請先選日期' : busy ? '讀取中…' : !money ? '無法讀取記帳資料'
              : matching.length ? '選擇已入帳的紀錄' : '這一天沒有可連結的記帳交易'}</option>
            {matching.map((txn) => <option key={txn.id} value={txn.id}>
              {[txn.dateOnly ? '' : toHHmm(txn.time), txn.account, formatInvestmentAmount(txn.amount, txnCurrency(txn, accounts)),
                txn.store, txn.note || txn.lines[0]?.category].filter(Boolean).join(' · ')}
            </option>)}
          </select>
        </label>}
      </div>
      {mode === 'new' && money && <OrganizationPicker label="店家 / 對象（選填）" value={store} organizations={money.orgs}
        recent={recentStores(money.txns)} busy={busy} onSelect={(org) => setStore(org?.name ?? null)}
        onCreate={(name) => { setStore(name); return true; }} />}
      {problem && <p role="status" className="msg warn">{problem}</p>}
      {preview && <section aria-label="記帳預覽">
        <h3>記帳預覽</h3>
        <p><strong>{dividend ? '帳戶實收' : preview.input.direction === '入' ? '收入' : '支出'} {formatInvestmentAmount(preview.input.amount, account?.currency)}</strong>
          {' · '}{[date, time, accountName, store].filter(Boolean).join(' · ')}</p>
        <p>{preview.input.note}</p>
        <ul className="invest-cash-lines">{preview.input.lines.map((line, i) => {
          const key = preview.lineKeys[i];
          const root = preview.lineCategoryRoots[i];
          const choices = money && (line.kind === '收入' || line.kind === '支出') ? investmentCategoryChoices(money, root, line.kind) : [];
          return <li key={key}>
            <span>{line.note}{root ? <select aria-label={`${line.note} 的記帳分類`} value={line.category ?? root} disabled={busy}
              onChange={(e) => {
                const category = e.currentTarget.value;
                setLineCategories((previous) => ({ ...previous, [key]: category }));
              }}>
              <option value={root}>{root.replaceAll(' / ', '／')}</option>
              {choices.map((item) => <option value={item.path} key={item.id}>{item.path.replaceAll(' / ', '／')}</option>)}
            </select> : <small>{line.category?.replaceAll(' / ', '／')}</small>}
            {money && (line.kind === '支出' || line.kind === '收入') && <BudgetSelect snap={money} kind={line.kind}
              value={line.budget ?? null} disabled={busy} label={`${line.note} 的預算`}
              onChange={(name) => setBudgetIds((previous) => ({ ...previous, [key]: money.budgets.find((budget) => budget.name === name)?.id ?? '' }))} />}
            </span>
            <strong>{dividend && line.kind === '支出' ? '−' : ''}{formatInvestmentAmount(line.amount, account?.currency)}</strong>
          </li>;
        })}</ul>
      </section>}
      <div className="sticky-form-actions">
        {mode === 'new' ? <button className="btn primary" type="button" disabled={busy || !preview}
          onClick={() => {
            if (!preview) return;
            const confirmed = Object.fromEntries(preview.input.lines.map((line, index) => [preview.lineKeys[index], line.category ?? '']));
            onConfirm(rows.map((row) => row.id), date, accountName, {}, { ...details, lineCategories: confirmed });
          }}>確認產生一筆記帳</button>
          : <button className="btn primary" type="button" disabled={busy || !existing}
            onClick={() => { if (existing) onLink(rows.map((row) => row.id), date, existing.id); }}>確認連結</button>}
        <button className="btn" type="button" onClick={onCancel} disabled={busy}>取消</button>
        {!money && <button className="btn" type="button" onClick={onLoadMoney} disabled={busy}>重試讀取帳戶</button>}
      </div>
    </>}
  </section>;
}
