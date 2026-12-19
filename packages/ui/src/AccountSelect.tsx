import type { Account } from '@life/db';
import { accountLabel } from '@life/db';

/**
 * 帳戶選單：沿用記帳帳戶的排序，依機構（沒有機構時依帳戶類型）分組；停用的不出現（目前選的除外）。
 * （2026-12-18 使用者決定：投資的記帳帳戶排序與記帳一致，兩個 APP 使用同一個帳戶選單元件。）
 */
export function AccountSelect({
  accounts,
  value,
  onChange,
  placeholder = '選擇帳戶',
  extra,
  disabled,
  required,
  label,
}: {
  /** 記帳快照的帳戶清單（已依記帳的排序排好） */
  accounts: Account[];
  value: string | null;
  onChange: (v: string | null) => void;
  placeholder?: string;
  extra?: React.ReactNode;
  disabled?: boolean;
  required?: boolean;
  /** 沒有外層 label 時的無障礙名稱 */
  label?: string;
}) {
  const list = accounts.filter((a) => !a.archived || a.name === value);
  const groups = new Map<string, Account[]>();
  for (const a of list) {
    const g = a.org ?? a.type;
    groups.set(g, [...(groups.get(g) ?? []), a]);
  }
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} disabled={disabled} required={required}
      aria-label={label}>
      <option value="">{placeholder}</option>
      {[...groups].map(([g, accs]) => (
        <optgroup key={g} label={g}>
          {accs.map((a) => (
            <option key={a.id} value={a.name}>
              {accountLabel(a)}
              {a.currency !== 'TWD' ? ` ${a.currency}` : ''}
            </option>
          ))}
        </optgroup>
      ))}
      {extra}
    </select>
  );
}
