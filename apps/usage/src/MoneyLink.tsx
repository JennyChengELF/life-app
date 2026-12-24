import { useState } from 'react';
import { fmtMoney, todayKey, usageAmountLabel, usageAmounts, usageGross, usageRemovedWithMoney, usageSources, type UsageItem, type UsageSource } from '@life/db';
import type { UsageApi } from './useUsage';

export function moneyHref(id: string) {
  const url = new URL(import.meta.env.DEV ? `${location.protocol}//${location.hostname}:5176/` : '../money/', location.href);
  if (new URLSearchParams(location.search).has('local')) url.searchParams.set('local', '');
  url.hash = `edit/money/${encodeURIComponent(id)}`;
  return url.href;
}

const summary = (source: UsageSource) => `${source.date.replaceAll('-', '/')} · ${source.name}${source.store ? ` · ${source.store}` : ''} · ${fmtMoney(source.amount, source.currency)}${
  source.currency !== 'TWD' && source.twdAmount != null ? `（${fmtMoney(source.twdAmount)}）` : ''}`;

/** 物品頁的已連結記帳 */
export function LinkedMoney({ item, api, onLink }: { item: UsageItem; api: UsageApi; onLink: () => void }) {
  const sources = usageSources(api.ledger, item.id);
  const { ledger } = api;
  return <section className="card">
    <h2>記帳</h2>
    {sources.map((source) => <div className="usage-money-row" key={source.lineId}>
      <a href={moneyHref(source.transactionId)} target="_blank" rel="noreferrer">{summary(source)}</a>
      {!item.endDate && <button type="button" disabled={api.busy} onClick={() => {
        const last = sources.length === 1;
        if (confirm(last && usageRemovedWithMoney(item) ? `這是最後一筆記帳，取消後「${item.name}」也會從使用追蹤移除。確定嗎？（記帳本身會保留）`
          : last ? '取消後，目前的金額會留成手動金額。確定嗎？' : '確定取消這筆記帳的連結？成本會重新計算。'))
          void api.save(() => api.store.unlink(item, ledger!, source.lineId), '已取消記帳連結');
      }}>取消連結</button>}
    </div>)}
    {!sources.length && <p className="muted">{item.endDate && item.moneyCount ? '來源記帳已刪除或取消，成本保留結束時的金額。' : '還沒有連結記帳。'}</p>}
    {!item.moneyCount && item.moneyAmounts.length > 0 && <p>原記帳金額 {usageAmountLabel(item.moneyAmounts)} <button type="button" className="link" disabled={api.busy} onClick={() => {
      if (confirm('確定移除這些金額？')) void api.save(() => api.store.clearMoneyAmounts(item), '已移除原記帳金額');
    }}>移除</button></p>}
    {item.endDate ? <p className="field-help">已結束的物品要先恢復使用中，才能調整記帳。</p>
      : ledger?.available ? <button type="button" disabled={api.busy} onClick={onLink}>＋ 連結記帳</button> : <p className="field-help">目前沒有可用的記帳資料。</p>}
  </section>;
}

/** 選日期 → 選當天支出明細，可換日期繼續選 */
export function MoneyPicker({ item, api, onClose }: { item: UsageItem; api: UsageApi; onClose: () => void }) {
  const [date, setDate] = useState(item.purchaseDate || todayKey());
  const [ids, setIds] = useState<string[]>([]);
  const manual = item.moneyCount ? (item.price == null ? [] : [{ currency: item.currency, amount: item.price }]) : usageGross(item);
  // 第一次連結時，通常是把手動填的金額換成記帳；已有連結時通常是另外加上去。
  const [replace, setReplace] = useState(!item.moneyCount);
  const ledger = api.ledger!;
  const options = ledger.sources.filter((source) => source.eligible && source.date === date && source.usageItemId !== item.id);
  const chosen = ids.flatMap((id) => ledger.sources.find((source) => source.lineId === id) ?? []);
  const toggle = (id: string) => setIds((old) => old.includes(id) ? old.filter((entry) => entry !== id) : [...old, id]);
  const money = usageAmounts([...usageSources(ledger, item.id), ...chosen]);
  const total = manual.length && !replace ? usageGross({ price: item.price, currency: item.currency, moneyAmounts: money }) : money;
  return <section className="card">
    <h2>連結「{item.name}」的記帳</h2>
    <label className="field">記帳日期<input type="date" value={date} onChange={(event) => event.target.value && setDate(event.target.value)} /></label>
    <h3>當天支出明細</h3>
    {options.map((source) => <label className="usage-money-row" key={source.lineId}>
      <input type="checkbox" checked={ids.includes(source.lineId)} disabled={!!source.usageItemId} onChange={() => toggle(source.lineId)} />
      <span>{summary(source)}<small>{source.categoryPath}{source.usageItemId ? ' · 已連到其他物品' : ''}</small></span>
    </label>)}
    {!options.length && <p className="muted">這天沒有可選的支出明細。</p>}
    {chosen.length > 0 && <><h3>已選 {chosen.length} 筆</h3>
      {chosen.map((source) => <div className="usage-money-row" key={source.lineId}><span>{summary(source)}</span><button type="button" onClick={() => toggle(source.lineId)}>移除</button></div>)}
      {manual.length > 0 && <fieldset className="usage-choice"><legend>原本手動填的 {usageAmountLabel(manual)}</legend>
        <label className="check"><input type="radio" name="replace" checked={replace} onChange={() => setReplace(true)} />改用記帳金額（同一筆花費）</label>
        <label className="check"><input type="radio" name="replace" checked={!replace} onChange={() => setReplace(false)} />保留，和記帳金額相加</label>
      </fieldset>}
      <p><strong>連結後總成本 {usageAmountLabel(total)}</strong></p></>}
    <div className="sticky-form-actions">
      <button type="button" className="primary" disabled={api.busy || !chosen.length} onClick={async () => {
        if (await api.save(() => api.store.link(item, ledger, ids, manual.length > 0 && replace), '已連結記帳')) onClose();
      }}>確認連結</button>
      <button type="button" disabled={api.busy} onClick={onClose}>取消</button>
    </div>
  </section>;
}
