import { useState } from 'react';
import {
  allocateRebate, blankInvestEvent, INVEST_KINDS, investDate, parseDateText, rebateCandidates, rebatedAmount, rebateEstimate, rebateFee, rebateRate, rebatesOf, rebateSourceDate,
  roundMoney, todayKey, type BrokerSettings, type BrokerSettingsChange, type InvestAsset, type InvestEvent, type MoneySnapshot,
} from '@life/db';
import { AccountSelect } from '@life/ui/account-select';
import { WeekDateStrip } from '@life/ui/week-date-strip';
import { formatInvestmentAmount } from './display';

const number = (text: string) => text.trim() === '' ? null : Number(text);
const describe = (event: InvestEvent) => `${investDate(event)} ${INVEST_KINDS[event.kind]}${event.quantity != null ? ` ${event.quantity} 股` : ''}`;
const describeLine = ({ event, asset }: { event: InvestEvent; asset: InvestAsset }) =>
  `${rebateSourceDate(event)} ${asset.symbol} ${asset.name} ${INVEST_KINDS[event.kind]}${event.quantity != null ? ` ${event.quantity} 股` : ''}`;

/** 原交易上的折讓摘要與新增入口。 */
export function RebateSummary({ source, asset, events, busy, onOpen, onAdd }: {
  source: InvestEvent; asset: InvestAsset; events: InvestEvent[]; busy: boolean; onOpen: (event: InvestEvent) => void; onAdd: () => void;
}) {
  const rows = rebatesOf(events, source.id);
  const fee = rebateFee(source, asset, asset.currency);
  const total = rebatedAmount(events, source, asset, asset.currency);
  return <section className="card">
    <h2>手續費折讓</h2>
    {rows.length > 0 && <>
      <p className="hint">原手續費 {formatInvestmentAmount(fee, asset.currency)} · 累計折讓 {formatInvestmentAmount(total, asset.currency)} ·
        實際手續費 {formatInvestmentAmount(fee == null || total == null ? null : fee - total, asset.currency)}</p>
      <ul className="invest-list">{rows.map((row) => <li key={row.id}><button type="button" onClick={() => onOpen(row)}>
        <strong>{row.cashDate} 入帳 · {formatInvestmentAmount(row.cashAmount, row.cashCurrency)}</strong>
        <small>{row.cashAccount || '帳戶未填'} · {row.pending ? '待同步' : row.moneyId ? '已連結記帳' : '尚未連結記帳'}</small>
      </button></li>)}</ul>
    </>}
    <button type="button" className="btn" disabled={busy} onClick={onAdd}>＋ 新增折讓</button>
  </section>;
}

export function RebateForm({ source, initial, asset, assets, events, money, brokers, busy, onSave, onOpenSource, onCancel, onUnlink, onRemove }: {
  source: InvestEvent; initial?: InvestEvent; asset: InvestAsset; assets: InvestAsset[]; events: InvestEvent[]; money: MoneySnapshot | null; brokers: BrokerSettings[]; busy: boolean;
  onSave: (rows: InvestEvent[], broker?: BrokerSettingsChange) => void; onOpenSource: () => void; onCancel: () => void;
  onUnlink: (event: InvestEvent) => void; onRemove: (event: InvestEvent) => void;
}) {
  const [date, setDate] = useState(initial?.cashDate || todayKey());
  const [accountName, setAccountName] = useState<string | null>(initial ? initial.cashAccount : null);
  const [note, setNote] = useState(initial?.note ?? '');
  const [picked, setPicked] = useState([source.id]);
  // （2026-12-29 使用者決定：候選交易預設只列原交易當天，可自行調整起訖日期。）
  const [from, setFrom] = useState(rebateSourceDate(source));
  const [to, setTo] = useState(rebateSourceDate(source));
  // 最後填的是金額或比例，另一欄跟著試算。
  const [amountText, setAmountText] = useState<string | null>(initial?.cashAmount != null ? String(initial.cashAmount) : null);
  const [rateText, setRateText] = useState<string | null>(null);
  const [manual, setManual] = useState<Record<string, string>>({});
  const [updateDefault, setUpdateDefault] = useState(false);
  const [error, setError] = useState('');

  const broker = brokers.find((item) => item.name === asset.account);
  const accounts = money?.accounts ?? [];
  const usual = accounts.find((item) => item.id === broker?.accountId && !item.archived)?.name ?? source.cashAccount;
  const cashAccount = accountName ?? usual;
  const account = accounts.find((item) => item.name === cashAccount);
  const currency = account?.currency || initial?.cashCurrency || (cashAccount && source.cashCurrency) || asset.currency || 'TWD';
  const show = (value: number | null) => formatInvestmentAmount(value, currency);

  const others = initial ? events.filter((event) => event.id !== initial.id) : events;
  const lines = rebateCandidates(assets, others, source, currency, from, to, picked);
  const selected = lines.filter(({ event }) => picked.includes(event.id));
  const known = selected.filter(({ fee }) => fee != null);
  const totalFee = known.length === selected.length ? known.reduce((sum, { fee }) => sum + fee!, 0) : null;
  const priorTotal = selected.reduce((sum, { prior }) => sum + (prior ?? 0), 0);
  const remaining = totalFee == null ? null : Math.max(0, totalFee - priorTotal);

  const shownRate = amountText != null ? null : rateText ?? (broker?.rebateRate == null ? '' : String(broker.rebateRate));
  const rate = shownRate == null ? null : number(shownRate);
  const amount = amountText != null ? number(amountText) : rebateEstimate(totalFee, rate, currency, remaining);
  const actualRate = amountText != null ? rebateRate(amount, totalFee) : rate;
  const canUpdate = amountText != null && !!asset.account && actualRate != null && actualRate > 0 && actualRate <= 100 && actualRate !== (broker?.rebateRate ?? null);

  const fixed = selected.reduce((sum, { event }) => sum + (manual[event.id] === undefined ? 0 : number(manual[event.id]) || 0), 0);
  const automatic = selected.filter(({ event }) => manual[event.id] === undefined);
  const shares = allocateRebate(roundMoney((amount ?? 0) - fixed, currency), automatic.map(({ fee }) => fee ?? 0), currency);
  const allocated = selected.map((line) => {
    const value = selected.length === 1 ? amount : manual[line.event.id] !== undefined ? number(manual[line.event.id]) : shares[automatic.indexOf(line)];
    return { ...line, amount: value };
  });
  const allocatedTotal = roundMoney(allocated.reduce((sum, line) => sum + (line.amount ?? 0), 0), currency);
  const difference = amount == null ? 0 : roundMoney(amount - allocatedTotal, currency);

  function submit() {
    if (parseDateText(date) !== date) return setError('請填折讓入帳日期');
    if (amount == null || !Number.isFinite(amount) || amount <= 0) return setError('請填大於 0 的折讓金額');
    if (roundMoney(amount, currency) !== amount) return setError(currency === 'TWD' ? '台幣折讓金額請填整數' : '折讓金額的小數位數太多');
    if (difference) return setError(`各筆分配合計 ${show(allocatedTotal)}，與折讓總額 ${show(amount)} 不同`);
    if (allocated.some((line) => !(line.amount! > 0))) return setError('有交易分配到 0 元，請調整金額或取消勾選');
    if (allocated.some((line) => roundMoney(line.amount!, currency) !== line.amount)) return setError('分配金額的小數位數太多');
    setError('');
    const cash = { cashDate: date, cashAccount, cashCurrency: currency, note: note.trim() };
    onSave(initial ? [{ ...initial, ...cash, cashAmount: amount }] : allocated.map((line) => ({
      ...blankInvestEvent('rebate', ''), ...cash, asset: line.asset.id, sourceEvent: line.event.id, cashAmount: line.amount,
    })), canUpdate && updateDefault ? { name: asset.account, rebateRate: actualRate } : undefined);
  }

  return <form className="card" onSubmit={(event) => { event.preventDefault(); submit(); }}>
    <WeekDateStrip selected={date || todayKey()} setDate={setDate} />
    <h2>{initial ? '修改手續費折讓' : '新增手續費折讓'}</h2>
    <p className="hint">{asset.symbol} {asset.name}{asset.account && ` · ${asset.account}`} · 原交易 {describe(source)}
      {' '}{initial && <button type="button" className="link" onClick={onOpenSource}>查看原交易</button>}</p>
    {!initial && <details className="invest-trade-month">
      <summary>同時分配到其他交易{selected.length > 1 && `（已選 ${selected.length} 筆）`}</summary>
      <p className="hint">券商合計退回時，勾選{asset.account ? `「${asset.account}」` : '同一標的'}的其他股票交易，會依原手續費比例分配。</p>
      <div className="invest-grid">
        <label className="field">扣款／入帳日從<input type="date" value={from} disabled={busy} onChange={(event) => setFrom(event.currentTarget.value)} /></label>
        <label className="field">到<input type="date" value={to} disabled={busy} onChange={(event) => setTo(event.currentTarget.value)} /></label>
      </div>
      {!from || !to || from > to ? <p className="msg warn">請填正確的起訖日期。</p>
        : lines.length === 1 && <p className="hint">這段日期沒有其他可分配的交易，可調整起訖日期。</p>}
      <ul className="invest-rebate-sources">{lines.map(({ event, asset: target, fee, prior }) => <li key={event.id}><label>
        <input type="checkbox" checked={picked.includes(event.id)} disabled={busy || event.id === source.id} onChange={() => {
          setPicked((current) => current.includes(event.id) ? current.filter((id) => id !== event.id) : [...current, event.id]);
          setManual({});
        }} />
        <span>{describeLine({ event, asset: target })}<small>手續費 {show(fee)}{!!prior && ` · 已折讓 ${show(prior)}`}
          {!event.cashDate && ' · 扣款／入帳日未填，以成交日列出'}</small></span>
      </label></li>)}</ul>
    </details>}
    <div className="invest-grid">
      <label className="field">折讓入帳日期<input type="date" required value={date} disabled={busy} onChange={(event) => setDate(event.currentTarget.value)} /></label>
      <label className="field">原手續費（{currency}）<input readOnly value={totalFee ?? ''} placeholder="未填或缺匯率" /></label>
      <label className="field">折讓金額（{currency}）<input inputMode="decimal" value={amountText ?? amount ?? ''} disabled={busy}
        onChange={(event) => setAmountText(event.currentTarget.value)}
        onBlur={() => { if (amountText?.trim() === '') { setAmountText(null); setRateText(null); } }} /></label>
      <label className="field">折讓比例（%）<input inputMode="decimal" value={shownRate ?? actualRate ?? ''} disabled={busy || totalFee == null}
        onChange={(event) => { setRateText(event.currentTarget.value); setAmountText(null); }} /></label>
      <label className="field">實際手續費（{currency}）<input readOnly value={totalFee == null ? '' : roundMoney(totalFee - priorTotal - (amount || 0), currency)} /></label>
    </div>
    {totalFee == null && <p className="hint">原手續費未填或缺匯率，無法試算比例，仍可直接填折讓金額。</p>}
    {priorTotal > 0 && <p className="hint">先前已折讓 {show(priorTotal)}，實際手續費為扣除累計折讓後的金額。</p>}
    {selected.length > 1 && <section className="invest-trade-group" aria-label="各筆分配">
      <h3>各筆分配</h3>
      <ul className="invest-rebate-shares">{allocated.map((line) => <li key={line.event.id}><label>
        <span>{describeLine(line)}<small>手續費 {show(line.fee)}</small></span>
        <input inputMode="decimal" aria-label={`${describeLine(line)} 的折讓金額`} disabled={busy} value={manual[line.event.id] ?? line.amount ?? ''}
          onChange={(event) => { const value = event.currentTarget.value; setManual((current) => ({ ...current, [line.event.id]: value })); }} />
      </label></li>)}</ul>
      <p className={difference ? 'msg warn' : 'hint'}>分配合計 {show(allocatedTotal)}{difference !== 0 && `，與折讓總額相差 ${show(difference)}`}</p>
      {Object.keys(manual).length > 0 && <button type="button" className="link small" onClick={() => setManual({})}>重新依手續費比例分配</button>}
    </section>}
    {canUpdate && <label className="check"><input type="checkbox" checked={updateDefault} disabled={busy}
      onChange={(event) => setUpdateDefault(event.currentTarget.checked)} />
      更新券商預設折讓比例（{broker?.rebateRate == null ? '未設定' : `${broker.rebateRate}%`} → {actualRate}%）</label>}
    {money ? <AccountSelect label="入帳帳戶" accounts={accounts} value={cashAccount || null} disabled={busy} onChange={(name) => setAccountName(name ?? '')} />
      : <p className="hint">{busy ? '讀取帳戶中…' : '無法讀取帳戶，可先儲存折讓，產生記帳時再選帳戶。'}</p>}
    <label className="field">補充備註<input value={note} disabled={busy} onChange={(event) => setNote(event.currentTarget.value)} /></label>
    {error && <p role="alert" className="msg error">{error}</p>}
    <div className="sticky-form-actions">
      <button type="submit" className="btn primary" disabled={busy}>{initial?.moneyMode === 'generated' ? '儲存並同步記帳' : '儲存折讓'}</button>
      <button type="button" className="btn" disabled={busy} onClick={onCancel}>取消</button>
      {initial?.moneyMode === 'linked' && <button type="button" className="btn" disabled={busy} onClick={() => onUnlink(initial)}>解除連結</button>}
      {initial && <button type="button" className="btn danger" disabled={busy} onClick={() => onRemove(initial)}>刪除</button>}
    </div>
  </form>;
}
