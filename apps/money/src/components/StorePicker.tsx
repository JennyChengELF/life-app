import type { MoneySnapshot } from '@life/db';
import { recentStores } from '@life/db';
import { OrganizationPicker } from '@life/ui/organization-picker';

/**
 * 店家 / 對象（2026-11-18 確認）：打字搜尋＋最近用過；找不到就直接用打的名字（存檔時自動加進機構）。
 */
export function StorePicker({
  snap,
  value,
  branch,
  onChange,
  onBranch,
  foreign,
  onForeign,
}: {
  snap: MoneySnapshot;
  value: string | null;
  branch: string | null;
  onChange: (v: string | null) => void;
  onBranch: (v: string | null) => void;
  /** 這個店家是不是國外的（記在機構上） */
  foreign: boolean;
  onForeign: (v: boolean) => void;
}) {
  return (
    <div className="field">
      <OrganizationPicker label="店家 / 對象" value={value} organizations={snap.orgs} recent={recentStores(snap.txns)}
        onSelect={(org) => onChange(org?.name ?? null)} onCreate={(name) => { onChange(name); return true; }} />
      {value && (
        <div className="row branch">
          <input placeholder="分店（選填）" value={branch ?? ''} onChange={(e) => onBranch(e.target.value || null)} />
          <label className="check inline">
            <input type="checkbox" checked={foreign} onChange={(e) => onForeign(e.target.checked)} />
            國外
          </label>
        </div>
      )}
    </div>
  );
}
