import { useEffect, useRef, useState } from 'react';
import { expiryAmountLabel, expiryBatchAmountLabel, expiryDateLabel, expiryDisplayName, fmtMoney, primaryExpirySource, sourceAmounts, todayKey,
  type ExpiryAmount, type ExpiryBatch, type ExpirySnapshot, type ExpirySource } from '@life/db';
import type { ExpiryApi } from './useExpiry';

function useLedger(api: ExpiryApi) {
  const started = useRef(false);
  useEffect(() => {
    if (!started.current && !api.ledger && !api.busy) { started.current = true; void api.loadLedger(); }
  }, [api.ledger, api.busy, api.loadLedger]);
}

export function moneyHref(id: string) {
  const url = new URL(import.meta.env.DEV ? `${location.protocol}//${location.hostname}:5176/` : '../money/', location.href);
  if (new URLSearchParams(location.search).has('local')) url.searchParams.set('local', '');
  url.hash = `edit/money/${encodeURIComponent(id)}`;
  return url.href;
}

const summary = (source: ExpirySource) => <>{source.date.replaceAll('-', '/')} · {source.name}{source.store ? ` · ${source.store}` : ''} · {fmtMoney(source.amount, source.currency)}</>;

export function MoneyLink({ api, batches, initialDate, manualAmount, onSave, onCancel, title = '連結記帳' }: {
  api: ExpiryApi; batches: ExpiryBatch[]; initialDate?: string; manualAmount?: ExpiryAmount[];
  onSave: (lineIds: string[], sources: ExpirySource[]) => void; onCancel: () => void; title?: string;
}) {
  useLedger(api);
  const [date, setDate] = useState(initialDate || batches[0]?.recordDate || todayKey());
  const [ids, setIds] = useState<string[]>([]);
  const groupId = batches.find((item) => item.expiryGroupId)?.expiryGroupId;
  const existing = groupId ? api.ledger?.sources.filter((source) => source.tracking?.groupId === groupId) ?? [] : [];
  const chosen = ids.flatMap((id) => api.ledger?.sources.find((source) => source.lineId === id) ?? []);
  const all = [...new Map([...existing, ...chosen].map((source) => [source.lineId, source])).values()];
  const selectedExistingGroups = new Set(all.flatMap((source) => source.tracking ? [source.tracking.groupId] : []));
  const options = api.ledger?.sources.filter((source) => source.eligible && source.date === date && !existing.some((item) => item.lineId === source.lineId)) ?? [];
  const original = manualAmount ?? batches.filter((item) => !item.expiryGroupId && item.amount != null).map((item) => ({ amount: item.amount!, currency: item.currency }));
  const originalTotals = new Map<string, number>();
  for (const item of original) originalTotals.set(item.currency, (originalTotals.get(item.currency) ?? 0) + item.amount);
  const total = sourceAmounts(all);
  const mismatch = originalTotals.size > 0 && (originalTotals.size !== total.length || total.some((item) => originalTotals.get(item.currency) !== item.amount));
  const toggle = (id: string) => setIds((old) => old.includes(id) ? old.filter((item) => item !== id) : [...old, id]);
  return <section className="card expiry-money-link">
    <h2>{title}</h2>
    {!api.ledger && <p className="muted">{api.busy ? '讀取記帳資料中⋯' : '尚未載入記帳資料。'}</p>}
    {!api.ledger && !api.busy && <button type="button" onClick={() => void api.loadLedger()}>載入記帳資料</button>}
    <label className="field">選擇記帳日期<input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
    <h3>當天支出明細</h3>
    {options.map((source) => {
      const incompatible = !!source.tracking && ((!!groupId && source.tracking.groupId !== groupId) || (selectedExistingGroups.size > 0 && !selectedExistingGroups.has(source.tracking.groupId)));
      return <label className="expiry-money-row" key={source.lineId}><input type="checkbox" checked={ids.includes(source.lineId)} disabled={incompatible} onChange={() => toggle(source.lineId)} />
        <span>{summary(source)}<small>{source.categoryPath}{source.tracking ? ' · 已加入效期追蹤' : ''}</small></span>
      </label>;
    })}
    {api.ledger && !options.length && <p className="muted">這天沒有可選的支出明細。</p>}
    {!!existing.length && <><h3>已連結的記帳</h3>{existing.map((source) => <p key={source.lineId}>{summary(source)}</p>)}</>}
    <h3>此次選取</h3>
    {chosen.map((source) => <div className="expiry-money-row" key={source.lineId}><span>{summary(source)}</span><button type="button" onClick={() => toggle(source.lineId)}>移除</button></div>)}
    {!chosen.length && <p className="muted">尚未選擇其他記帳。</p>}
    {!!all.length && <p><strong>連結總金額 {expiryAmountLabel(total)}</strong></p>}
    {mismatch && <p className="msg warn">原手動金額 {expiryAmountLabel([...originalTotals].map(([currency, amount]) => ({ currency, amount })))} 與記帳金額不同，連結後以記帳為準。</p>}
    <div className="sticky-form-actions"><button className="primary" type="button" disabled={api.busy || !all.length} onClick={() => {
      if (!mismatch || confirm('原本手動金額與記帳不同，確定以記帳金額為準？')) onSave(all.map((source) => source.lineId), all);
    }}>確認連結</button><button type="button" onClick={onCancel}>取消</button></div>
  </section>;
}

export function SourceDetails({ item, api }: { item: ExpiryBatch; api: ExpiryApi }) {
  useLedger(api);
  const sources = api.ledger?.sources.filter((source) => source.tracking?.groupId === item.expiryGroupId || (!source.tracking && source.lineId === item.moneyLineId)) ?? [];
  if (!api.ledger) return <p className="muted">{api.busy ? '讀取來源記帳中⋯' : '尚未載入來源記帳'}</p>;
  return <section className="card"><h3>來源記帳</h3>
    {!sources.length ? <p className="muted">來源記帳已刪除</p> : sources.map((source) => <div className="expiry-money-row" key={source.lineId}>
      <a href={moneyHref(source.transactionId)} target="_blank" rel="noreferrer">{summary(source)}</a>{source.tracking?.primary && <small>主要記帳</small>}
    </div>)}
    <p>來源總額 {expiryAmountLabel(item.sourceAmounts.length ? item.sourceAmounts : sourceAmounts(sources)) || '—'}</p>
  </section>;
}

function CountIssue({ api, snapshot, groupId, expected, batches }: { api: ExpiryApi; snapshot: ExpirySnapshot; groupId: string; expected: number; batches: ExpiryBatch[] }) {
  const [selected, setSelected] = useState<string[]>([]);
  const difference = batches.length - expected;
  const active = batches.filter((item) => !item.endReason);
  return <div className="expiry-issue"><b>{api.ledger && primaryExpirySource(api.ledger.sources, groupId)?.name || '效期群組'}</b>
    <p>記帳 {expected} 份 · 效期 {batches.length} 份</p>
    {difference < 0 && <button className="primary" disabled={api.busy} onClick={() => void api.saveLinked((ledger) => api.bridge.repair(snapshot, ledger, groupId, 'create'), '已補建效期批次')}>補建 {-difference} 份</button>}
    {difference > 0 && <><p>選擇要移除的 {difference} 筆使用中紀錄：</p>{active.map((item) => <label className="expiry-money-row" key={item.id}>
      <input type="checkbox" checked={selected.includes(item.id)} disabled={!selected.includes(item.id) && selected.length >= difference} onChange={() => setSelected((old) => old.includes(item.id) ? old.filter((id) => id !== item.id) : [...old, item.id])} />
      {expiryDisplayName(item)} · {expiryDateLabel(item)} · {expiryBatchAmountLabel(item)}
    </label>)}<button className="danger" disabled={api.busy || selected.length !== difference} onClick={() => {
      if (confirm('確定移除選取的效期批次？歷史紀錄會保留。')) void api.saveLinked((ledger) => api.bridge.repair(snapshot, ledger, groupId, 'remove', selected), '已移除多餘批次');
    }}>移除選取批次</button></>}
    <button type="button" disabled={api.busy || batches.length > 100} onClick={() => void api.saveLinked((ledger) => api.bridge.repair(snapshot, ledger, groupId, 'useCount'), '已更新記帳份數')}>將記帳改為 {batches.length} 份</button>
  </div>;
}

export function MoneyLinkIssues({ api, snapshot, onRelink }: { api: ExpiryApi; snapshot: ExpirySnapshot; onRelink: (items: ExpiryBatch[]) => void }) {
  useLedger(api);
  const groups = new Map<string, ExpiryBatch[]>();
  for (const item of snapshot.batches) if (item.expiryGroupId) groups.set(item.expiryGroupId, [...(groups.get(item.expiryGroupId) ?? []), item]);
  const allIds = new Set([...groups.keys(), ...(api.ledger?.sources.flatMap((source) => source.tracking ? [source.tracking.groupId] : []) ?? [])]);
  const countIssues: { groupId: string; expected: number; batches: ExpiryBatch[] }[] = [];
  const missing: { groupId: string; batches: ExpiryBatch[]; sourceId?: string }[] = [];
  const invalid: { groupId: string; sources: ExpirySource[] }[] = [];
  if (api.ledger) for (const groupId of allIds) {
    const batches = groups.get(groupId) ?? [];
    const primary = primaryExpirySource(api.ledger.sources, groupId);
    const invalidSources = api.ledger.sources.filter((source) => source.tracking?.groupId === groupId && !source.eligible);
    if (invalidSources.length) invalid.push({ groupId, sources: invalidSources });
    else if ((!primary || !primary.tracking?.primary) && batches.some((item) => !item.endReason)) missing.push({ groupId, batches: batches.filter((item) => !item.endReason),
      sourceId: api.ledger.sources.find((source) => source.eligible && !source.tracking && source.lineId === batches[0].moneyLineId)?.lineId });
    else if (primary?.tracking && (primary.tracking.count ?? 1) !== batches.length) countIssues.push({ groupId, expected: primary.tracking.count ?? 1, batches });
  }
  return <section className="card"><h2>記帳連動核對</h2>
    {!api.ledger && <p className="muted">{api.busy ? '讀取記帳中⋯' : '尚未載入記帳資料。'}</p>}
    {api.syncIssues.map((issue, index) => <p className="msg warn" key={index}>{issue}</p>)}
    {!!api.syncIssues.length && <button type="button" disabled={api.busy} onClick={() => void api.refresh()}>重試同步</button>}
    {countIssues.map((issue) => <CountIssue key={`${issue.groupId}:${issue.batches.length}:${issue.expected}`} api={api} snapshot={snapshot} {...issue} />)}
    {invalid.map(({ groupId, sources }) => <div className="expiry-issue" key={groupId}><b>來源已改為非支出或退款</b>{sources.map((source) => <p key={source.lineId}>{summary(source)}</p>)}
      <button disabled={api.busy} onClick={() => { if (confirm('確定解除失效來源？剩餘來源及歷史照常保留。')) void api.saveLinked((ledger) => api.bridge.removeInvalidSources(snapshot, ledger, groupId), '已解除失效來源'); }}>解除失效來源</button></div>)}
    {missing.map(({ groupId, batches, sourceId }) => <div className="expiry-issue" key={groupId}><b>{expiryDisplayName(batches[0])}</b>
      <p>{sourceId ? '來源記帳未勾選效期追蹤' : '找不到來源記帳'} · {batches.length} 筆使用中</p>
      {sourceId && <button className="primary" disabled={api.busy} onClick={() => void api.saveLinked((ledger) => api.bridge.link(snapshot, ledger, batches.map((item) => item.id), [sourceId]), '已恢復記帳勾選')}>恢復勾選</button>}
      <button disabled={api.busy} onClick={() => onRelink(batches)}>重新連結</button>
      <button disabled={api.busy} onClick={() => void api.saveLinked((ledger) => api.bridge.release(snapshot, ledger, batches.map((item) => item.id)), '已解除連結')}>解除成手動資料</button>
      <button className="danger" disabled={api.busy} onClick={() => { if (confirm('確定移除全部使用中批次？歷史會保留。')) void api.saveLinked((ledger) => api.bridge.release(snapshot, ledger, batches.map((item) => item.id), true), '已移除使用中批次'); }}>移除使用中批次</button>
    </div>)}
    {api.ledger && !countIssues.length && !missing.length && !invalid.length && !api.syncIssues.length && <p className="muted">目前沒有記帳連動異常。</p>}
  </section>;
}
