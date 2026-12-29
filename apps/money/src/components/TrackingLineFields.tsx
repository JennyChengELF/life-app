import { useEffect, useMemo, useState } from 'react';
import { expiryDateLabel, expiryDisplayName, expiryMonthEnd, lastName, newId, type EntryForm, type ExpiryBatch, type ExpiryTracking, type MoneySnapshot } from '@life/db';
import { Icon } from '@life/ui/icon';
import type { MoneyApi } from '../useMoney';

function groupUrl(group: string) {
  const url = new URL(import.meta.env.DEV ? `${location.protocol}//${location.hostname}:5183/` : '../expiry/', location.href);
  url.searchParams.set('group', group);
  if (new URLSearchParams(location.search).has('local')) url.searchParams.set('local', '');
  return url.href;
}

function itemUrl(id: string) {
  const url = new URL(import.meta.env.DEV ? `${location.protocol}//${location.hostname}:5184/` : '../usage/', location.href);
  url.searchParams.set('item', id);
  if (new URLSearchParams(location.search).has('local')) url.searchParams.set('local', '');
  return url.href;
}

export function TrackingLineFields({ line, snap, api, onExpiryChange, onUsageChange }: {
  line: EntryForm['cats'][number]; snap: MoneySnapshot; api: MoneyApi;
  onExpiryChange: (tracking: ExpiryTracking | null) => void;
  onUsageChange: (itemId: string | null) => void;
}) {
  const savedLine = useMemo(() => snap.txns.flatMap((txn) => txn.lines).find((item) => !!line.id && item.id === line.id), [snap, line.id]);
  const existing = savedLine?.expiry;
  const savedUsage = savedLine?.usageItemId;
  const tracking = line.expiry;
  const groupId = tracking?.groupId ?? existing?.groupId ?? '';
  const primary = useMemo(() => {
    for (const txn of snap.txns) {
      const source = txn.lines.find((item) => item.expiry?.groupId === groupId && item.expiry.primary);
      if (source) return { tracking: source.expiry!, name: source.note || txn.note || lastName(source.category ?? '') || '未分類' };
    }
    return null;
  }, [snap, groupId]);
  const [batches, setBatches] = useState<ExpiryBatch[] | null>(null);
  const [error, setError] = useState('');
  const previousCount = primary?.tracking.count ?? existing?.count ?? 0;
  const count = tracking?.count ?? previousCount ?? 1;
  const decreasing = !!tracking && !!existing && count < previousCount;
  useEffect(() => {
    if (!decreasing || !groupId) return;
    let active = true;
    setError('');
    void api.expiryGroup(groupId).then((items) => { if (active) setBatches(items); }, (cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { active = false; };
  }, [decreasing, groupId, api.expiryGroup]);
  if (line.amount != null && line.amount < 0) return null;
  const merged = !!tracking && !tracking.primary && !!groupId;
  const update = (patch: Partial<ExpiryTracking>) => {
    if (!tracking) return;
    onExpiryChange({ ...tracking, count: tracking.count ?? primary?.tracking.count ?? 1,
      defaultDate: tracking.defaultDate ?? primary?.tracking.defaultDate ?? '', precision: tracking.precision ?? primary?.tracking.precision ?? 'day',
      ...patch, primary: tracking.primary });
  };
  const selected = tracking?.removeIds ?? [];
  const needed = batches ? Math.max(0, batches.length - count) : Math.max(0, previousCount - count);
  const historyCount = batches?.filter((item) => item.endReason).length ?? 0;
  const canEdit = !merged || tracking?.installment;
  return <div className="tracking-line-fields">
    {/* 2026-12-29 使用者決定：兩個追蹤按鈕同列，獨立切換，選取時藍底白字。 */}
    <div className="tracking-toggle-row" role="group" aria-label="明細追蹤">
      {canEdit && <button type="button" className={`chip${tracking ? ' active' : ''}`} aria-pressed={!!tracking}
        onClick={() => onExpiryChange(tracking ? null : existing ?? { groupId: newId(), primary: true, count: 1, defaultDate: '', precision: 'day' })}>
        <Icon name="check" size={16} /> 效期追蹤
      </button>}
      <button type="button" className={`chip${line.usageItemId ? ' active' : ''}`} aria-pressed={!!line.usageItemId}
        onClick={() => onUsageChange(line.usageItemId ? null : savedUsage ?? newId())}>
        <Icon name="check" size={16} /> 使用追蹤
      </button>
    </div>
    {merged && <p><a href={groupUrl(groupId)} target="_blank" rel="noreferrer">已合併至「{primary?.name ?? '效期群組'}」的效期追蹤</a></p>}
    {canEdit && <>
      {tracking && <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <label className="field" style={{ flex: '1 1 8rem' }}>效期份數<input type="number" min="1" max="100" step="1" value={count || 1} onChange={(event) => update({ count: Number(event.target.value || '1'), removeIds: [] })} /></label>
        <label className="field" style={{ flex: '1 1 8rem' }}>日期精度<select value={tracking.precision ?? primary?.tracking.precision ?? 'day'} onChange={(event) => {
          const precision = event.target.value as 'day' | 'month';
          const date = tracking.defaultDate ?? primary?.tracking.defaultDate ?? '';
          update({ precision, defaultDate: precision === 'month' && date ? expiryMonthEnd(date.slice(0, 7)) : date });
        }}><option value="day">年月日</option><option value="month">年月</option></select></label>
        <label className="field" style={{ flex: '1 1 10rem' }}>有效期限（選填）<input type={(tracking.precision ?? primary?.tracking.precision) === 'month' ? 'month' : 'date'}
          value={(tracking.precision ?? primary?.tracking.precision) === 'month' ? (tracking.defaultDate ?? primary?.tracking.defaultDate ?? '').slice(0, 7) : tracking.defaultDate ?? primary?.tracking.defaultDate ?? ''}
          onChange={(event) => update({ defaultDate: (tracking.precision ?? primary?.tracking.precision) === 'month' ? expiryMonthEnd(event.target.value) : event.target.value })} /></label>
      </div>}
      {tracking && existing && !merged && <a href={groupUrl(groupId)} target="_blank" rel="noreferrer">查看效期追蹤</a>}
      {decreasing && <section className="card"><b>選擇要移除的 {needed} 筆使用中批次</b>
        {error && <p role="alert" className="danger-text">{error}</p>}
        {!batches && !error && <p>讀取效期批次中⋯</p>}
        {historyCount > 0 && <p className="muted">歷史 {historyCount} 筆需保留。</p>}
        {count < historyCount && <p className="danger-text">份數不能少於歷史筆數。</p>}
        {batches?.filter((item) => !item.endReason).map((item) => <label key={item.id} className="row" style={{ justifyContent: 'flex-start', gap: 8 }}>
          <input type="checkbox" checked={selected.includes(item.id)} disabled={!selected.includes(item.id) && selected.length >= needed} onChange={() => update({ removeIds: selected.includes(item.id) ? selected.filter((id) => id !== item.id) : [...selected, item.id] })} />
          {expiryDisplayName(item)} · {expiryDateLabel(item)}{item.sourceSlot != null ? ` · 第 ${item.sourceSlot} 份` : ''}
        </label>)}
      </section>}
    </>}
    {savedUsage && line.usageItemId === savedUsage && <a href={itemUrl(savedUsage)} target="_blank" rel="noreferrer">查看使用追蹤</a>}
  </div>;
}
