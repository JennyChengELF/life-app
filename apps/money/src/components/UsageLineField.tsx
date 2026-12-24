import { useMemo } from 'react';
import { newId, type EntryForm, type MoneySnapshot } from '@life/db';

function itemUrl(id: string) {
  const url = new URL(import.meta.env.DEV ? `${location.protocol}//${location.hostname}:5184/` : '../usage/', location.href);
  url.searchParams.set('item', id);
  if (new URLSearchParams(location.search).has('local')) url.searchParams.set('local', '');
  return url.href;
}

/** 記帳支出明細加入使用追蹤：一筆明細一件物品，分期會整組連到同一件（2026-12-17 使用者確認） */
export function UsageLineField({ line, snap, onChange }: { line: EntryForm['cats'][number]; snap: MoneySnapshot; onChange: (itemId: string | null) => void }) {
  const saved = useMemo(() => snap.txns.flatMap((txn) => txn.lines).find((item) => !!line.id && item.id === line.id)?.usageItemId, [snap, line.id]);
  if (line.amount != null && line.amount < 0) return null;
  return <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12, padding: '8px 0', borderTop: '1px solid var(--line)' }}>
    <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input type="checkbox" checked={!!line.usageItemId}
      onChange={(event) => onChange(event.target.checked ? saved ?? newId() : null)} /> 加入使用追蹤</label>
    {saved && line.usageItemId === saved && <a href={itemUrl(saved)} target="_blank" rel="noreferrer">查看使用追蹤</a>}
  </div>;
}
