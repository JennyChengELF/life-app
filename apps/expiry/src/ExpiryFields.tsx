import { useId, useState } from 'react';
import { EXPIRY_KINDS, expiryBatchAmountLabel, expiryMonthEnd, fmtMoney, splitEven, todayKey, type ExpiryBatch, type ExpiryCategory, type ExpiryDraft, type ExpiryKind, type ExpiryPrecision, type ExpirySnapshot } from '@life/db';
import { CurrencySelect } from '@life/ui/currency-select';
import type { ExpiryApi } from './useExpiry';

export function categoryOptions(snapshot: ExpirySnapshot, metadata: ExpiryApi['metadata']): ExpiryCategory[] {
  const available = metadata?.categories ?? [];
  const byPath = new Map(available.map((category) => [category.path, category]));
  const knownIds = new Set(available.map((category) => category.id));
  for (const item of [...snapshot.batches, ...snapshot.rules]) {
    if (!item.categoryPath || byPath.has(item.categoryPath) || (item.categoryId && knownIds.has(item.categoryId))) continue;
    byPath.set(item.categoryPath, { id: item.categoryId, path: item.categoryPath, archived: !!metadata || ('categoryInactive' in item && item.categoryInactive) });
  }
  return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path, 'zh-TW'));
}

export function CategoryField({ value, onChange, api, snapshot }: {
  value: Pick<ExpiryDraft, 'categoryId' | 'categoryPath'>; onChange: (category: ExpiryCategory | null) => void;
  api: ExpiryApi; snapshot: ExpirySnapshot;
}) {
  const [query, setQuery] = useState('');
  const options = categoryOptions(snapshot, api.metadata);
  const current = options.find((item) => value.categoryId ? item.id === value.categoryId : item.path === value.categoryPath);
  const matches = options.filter((item) => item === current || item.path.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const id = useId();
  return <div className="field">
    <label htmlFor={id}>記帳分類（選填）</label>
    {!api.metadata?.currenciesLoaded && <button type="button" disabled={api.busy} className="expiry-load" onClick={() => void api.loadMetadata()}>載入記帳分類與幣別</button>}
    {api.metadata && <input aria-label="搜尋分類" placeholder="搜尋完整分類名稱" value={query} onChange={(event) => setQuery(event.target.value)} />}
    <select id={id} value={current?.path ?? value.categoryPath} onChange={(event) => onChange(options.find((item) => item.path === event.target.value) ?? null)}>
      <option value="">未分類</option>
      {!current && value.categoryPath && <option value={value.categoryPath}>{value.categoryPath}</option>}
      {matches.map((item) => <option key={item.path} value={item.path} disabled={item.archived && item !== current}>{item.path}{item.archived ? '（停用）' : ''}</option>)}
    </select>
  </div>;
}

export function ExpiryDateFields({ value, onChange, required = false }: {
  value: Pick<ExpiryDraft, 'expiryDate' | 'expiryPrecision'>;
  onChange: (patch: Pick<ExpiryDraft, 'expiryDate' | 'expiryPrecision'>) => void; required?: boolean;
}) {
  const precision = value.expiryPrecision;
  return <fieldset className="expiry-date-fields">
    <legend>有效期限{required ? '' : '（可留白）'}</legend>
    <label className="field">日期精度
      <select value={precision} onChange={(event) => {
        const next = event.target.value as ExpiryPrecision;
        onChange({ expiryPrecision: next, expiryDate: next === 'month' && value.expiryDate ? expiryMonthEnd(value.expiryDate.slice(0, 7)) : value.expiryDate });
      }}><option value="day">年月日</option><option value="month">年月</option></select>
    </label>
    <label className="field">{precision === 'month' ? '有效年月' : '有效日期'}
      <input type={precision === 'month' ? 'month' : 'date'} required={required} value={precision === 'month' ? value.expiryDate.slice(0, 7) : value.expiryDate}
        onChange={(event) => onChange({ expiryPrecision: precision, expiryDate: precision === 'month' ? expiryMonthEnd(event.target.value) : event.target.value })} />
    </label>
  </fieldset>;
}

export function KindField({ value, onChange }: { value: ExpiryKind; onChange: (kind: ExpiryKind) => void }) {
  return <label className="field">種類（選填）<select value={value} onChange={(event) => onChange(event.target.value as ExpiryKind)}>
    <option value="">未選種類</option>{EXPIRY_KINDS.map((kind) => <option key={kind}>{kind}</option>)}
  </select></label>;
}

export function TagField({ value, onChange, snapshot }: { value: string; onChange: (id: string) => void; snapshot: ExpirySnapshot }) {
  return <label className="field">商品標籤（選填）<select value={value} onChange={(event) => onChange(event.target.value)}>
    <option value="">無商品標籤</option>
    {value && !snapshot.tags.some((tag) => tag.id === value) && <option value={value}>原標籤已不存在</option>}
    {snapshot.tags.map((tag) => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
  </select></label>;
}

export function pastMembership(draft: Pick<ExpiryDraft, 'kind' | 'expiryDate'>) {
  return draft.kind === '會員／訂閱' && !!draft.expiryDate && draft.expiryDate < todayKey();
}

export function ExpiryEditor({ draft, onChange, count, setCount, api, snapshot, editing, linked, onSave, onCancel, onDelete, onExtend, onLink, onUnlink, onSource }: {
  draft: ExpiryDraft; onChange: (patch: Partial<ExpiryDraft>) => void; count: string; setCount: (count: string) => void;
  api: ExpiryApi; snapshot: ExpirySnapshot; editing: boolean; linked?: ExpiryBatch; onSave: () => void; onCancel: () => void; onDelete?: () => void; onExtend?: () => void;
  onLink?: () => void; onUnlink?: () => void; onSource?: () => void;
}) {
  const unitsId = useId();
  const units = [...new Set([...snapshot.batches].sort((a, b) => b.createdAt - a.createdAt).map((item) => item.unit).filter(Boolean))].slice(0, 20);
  const currencies = [...new Set(['TWD', ...snapshot.batches.map((item) => item.currency), ...(api.metadata?.currencies ?? []), draft.currency])];
  const parts = draft.amount != null && Number.isInteger(Number(count || '1')) && Number(count || '1') >= 1 && Number(count || '1') <= 100
    ? splitEven(draft.amount, Number(count || '1'), Number(count || '1') - 1, draft.currency) : [];
  return <form className="card expiry-editor" onSubmit={(event) => { event.preventDefault(); onSave(); }}>
    <h2>{editing ? '修改效期紀錄' : '新增效期紀錄'}</h2>
    {editing && <label className="field">取得日期<input type="date" required disabled={!!linked} value={draft.recordDate} onChange={(event) => onChange({ recordDate: event.target.value })} /></label>}
    <div className="expiry-fields">
      <label className="field">物品名稱（選填）<input value={linked ? draft.customName : draft.customName || draft.name} onChange={(event) => onChange({ customName: event.target.value, ...(!linked ? { name: '' } : {}) })} placeholder={linked?.name || '例如：保養品、會員年費'} /></label>
      {linked ? <label className="field">記帳分類<input readOnly value={draft.categoryPath || '未分類'} /></label> : <CategoryField value={draft} api={api} snapshot={snapshot} onChange={(category) => onChange({ categoryId: category?.id ?? '', categoryPath: category?.path ?? '', categoryInactive: category?.archived ?? false })} />}
      <ExpiryDateFields value={draft} onChange={onChange} />
      {!editing && <label className="field">份數<input type="number" min="1" max="100" step="1" value={count} placeholder="預設 1" onChange={(event) => setCount(event.target.value)} /></label>}
      <label className="field">每盒／每包數量（選填）<input type="number" step="any" min="0" value={draft.quantity ?? ''} onChange={(event) => onChange({ quantity: event.target.value === '' ? null : Number(event.target.value) })} /></label>
      <label className="field">數量單位（選填）<input list={unitsId} value={draft.unit} onChange={(event) => onChange({ unit: event.target.value })} placeholder="片、顆、ml" /><datalist id={unitsId}>{units.map((unit) => <option key={unit} value={unit} />)}</datalist></label>
      <KindField value={draft.kind} onChange={(kind) => onChange({ kind })} />
      <TagField value={draft.productTagId} snapshot={snapshot} onChange={(productTagId) => onChange({ productTagId })} />
      {linked ? <label className="field">記帳分攤金額<input readOnly value={expiryBatchAmountLabel(linked)} /><small className="field-help">修改金額請回到記帳。</small></label> : <><label className="field">{editing ? '金額' : '總金額'}（選填）<input type="number" step="any" min="0" value={draft.amount ?? ''} onChange={(event) => onChange({ amount: event.target.value === '' ? null : Number(event.target.value) })} />
        {!editing && parts.length > 1 && <small className="field-help">每份 {fmtMoney(parts[0], draft.currency)}{parts[parts.length - 1] !== parts[0] ? `，最後一份 ${fmtMoney(parts[parts.length - 1], draft.currency)}` : ''}</small>}
      </label>
      <CurrencySelect value={draft.currency} currencies={currencies} onChange={(currency) => onChange({ currency })} /></>}
    </div>
    <label className="field">備註（選填）<textarea rows={3} value={draft.note} onChange={(event) => onChange({ note: event.target.value })} /></label>
    {onExtend && <button type="button" disabled={api.busy} onClick={onExtend}>延長效期</button>}
    <div className="card-actions">
      {onLink && <button type="button" disabled={api.busy} onClick={onLink}>{editing ? (linked ? '合併其他記帳' : '連結記帳') : '連結記帳並儲存'}</button>}
      {onSource && <button type="button" disabled={api.busy} onClick={onSource}>查看來源記帳</button>}
      {onUnlink && <button type="button" disabled={api.busy} onClick={onUnlink}>解除記帳連結</button>}
    </div>
    <div className="sticky-form-actions">
      <button type="submit" className="primary" disabled={api.busy || (!draft.customName.trim() && !draft.name.trim() && !draft.categoryPath)}>{api.busy ? '處理中⋯' : '儲存'}</button>
      <button type="button" disabled={api.busy} onClick={onCancel}>取消</button>
      {onDelete && <><span className="spacer" /><button type="button" disabled={api.busy} className="danger" onClick={onDelete}>刪除</button></>}
    </div>
  </form>;
}
