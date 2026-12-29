import { useId, useRef, useState } from 'react';
import type { InvestAsset } from '@life/db';

const LIMIT = 12;
const assetText = (asset: InvestAsset) => `${asset.symbol}${asset.name && asset.name !== asset.symbol ? ` ${asset.name}` : ''}${asset.kind === 'pending' ? '（類型待補）' : ''}`;

/** （2026-12-29 使用者決定：投資標的比照記帳選店家，可搜尋代號、名稱及券商，找不到時直接新增。） */
export function AssetPicker({ label = '投資標的', value, assets, busy, onSelect, onCreate }: {
  label?: string; value: string; assets: InvestAsset[]; busy: boolean;
  onSelect: (asset: InvestAsset) => void;
  /** 傳入輸入的文字，成功後由外層選取新標的 */
  onCreate: (text: string) => Promise<boolean>;
}) {
  const inputId = useId();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const pending = useRef(false);
  const current = assets.find((asset) => asset.id === value);
  const picking = !current || open;
  const text = query.trim();
  const words = text.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const matches = assets.filter((asset) => {
    const target = `${asset.symbol} ${asset.name} ${asset.account}`.toLocaleLowerCase();
    return words.every((word) => target.includes(word));
  }).sort((a, b) => a.symbol.localeCompare(b.symbol, 'zh-Hant'));
  const blocked = busy || adding;
  const close = () => { setQuery(''); setOpen(false); };
  const pick = (asset: InvestAsset) => { onSelect(asset); close(); };
  const create = async () => {
    if (blocked || pending.current || !text) return;
    pending.current = true;
    setAdding(true);
    try { if (await onCreate(text)) close(); }
    finally { pending.current = false; setAdding(false); }
  };
  return <div className={`field organization-field invest-asset-field${picking ? ' picking' : ''}`}>
    {!picking ? <>
      <span>{label}</span>
      <div className="row organization-current">
        <button type="button" className="organization-selected" disabled={blocked} aria-label={`${label}：${assetText(current)}，變更`} onClick={() => setOpen(true)}>
          <span>{assetText(current)}{current.account && <small className="muted"> · {current.account}</small>}</span><span className="muted" aria-hidden="true">▾</span>
        </button>
      </div>
    </> : <>
      <label htmlFor={inputId}>{label}</label>
      <div className="organization-picker">
        <input id={inputId} autoFocus={open} placeholder="搜尋代號、名稱或券商" value={query} disabled={blocked} onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && current) { event.preventDefault(); close(); }
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (text && matches.length === 1) pick(matches[0]);
          }} />
        <div className="chips">
          {matches.slice(0, LIMIT).map((asset) => <button type="button" key={asset.id} className={`chip${asset.id === value ? ' active' : ''}`} disabled={blocked}
            onClick={() => pick(asset)}>{assetText(asset)}{asset.account && <small className="muted"> · {asset.account}</small>}</button>)}
          {text && <button type="button" className="chip organization-add" disabled={blocked} onClick={() => void create()}>＋ 新增投資標的「{text}」</button>}
          {current && <button type="button" className="link small" disabled={blocked} onClick={close}>取消</button>}
        </div>
        {matches.length > LIMIT && <small className="field-help">另有 {matches.length - LIMIT} 檔，請打字縮小範圍。</small>}
        {text && !matches.length && <small className="field-help">找不到「{text}」。新增時可輸入「代號 名稱」，例如：2330 台積電。</small>}
      </div>
    </>}
  </div>;
}
