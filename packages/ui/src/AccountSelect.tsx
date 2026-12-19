import { useId, useState, type ReactNode } from 'react';
import type { Account } from '@life/db';
import { accountLabel, accountMatches } from '@life/db';

export type AccountExtraChoice = { value: string; label: string };

const accountGroup = (a: Account) => a.org ?? a.type;
const accountText = (a: Account) => `${accountLabel(a)}${a.currency !== 'TWD' ? ` ${a.currency}` : ''}`;

/**
 * 帳戶選單：沿用記帳帳戶的排序，依機構（沒有機構時依帳戶類型）分組；停用的不出現（目前選的除外）。
 * （2026-12-18 使用者決定：投資的記帳帳戶排序與記帳一致，兩個 APP 使用同一個帳戶選單元件。）
 * （2026-12-19 使用者決定：比照「店家／對象」欄位，未選時顯示搜尋框和分組的帳戶按鈕，選好後顯示帳戶名稱、點它可更換。）
 */
export function AccountSelect({
  accounts,
  value,
  onChange,
  label,
  ariaLabel,
  placeholder = '選擇帳戶',
  extraChoices = [],
  disabled = false,
  required = false,
  className = '',
}: {
  /** 記帳快照的帳戶清單（已依記帳的排序排好） */
  accounts: Account[];
  value: string | null;
  onChange: (v: string | null) => void;
  /** 欄位標題；沒有標題時用 ariaLabel 提供無障礙名稱 */
  label?: ReactNode;
  ariaLabel?: string;
  placeholder?: string;
  /** 帳戶以外的選項（例：朋友先幫我付），永遠列在最後 */
  extraChoices?: AccountExtraChoice[];
  disabled?: boolean;
  required?: boolean;
  className?: string;
}) {
  const inputId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const name = ariaLabel ?? (typeof label === 'string' ? label : placeholder);
  const current = accounts.find((a) => a.name === value);
  const extra = extraChoices.find((choice) => choice.value === value);
  const selectedText = extra?.label ?? (current ? accountText(current) : value);
  const list = accounts.filter((a) => !a.archived && accountMatches(a, query));
  const groups = new Map<string, Account[]>();
  for (const a of list) groups.set(accountGroup(a), [...(groups.get(accountGroup(a)) ?? []), a]);
  const close = () => { setQuery(''); setOpen(false); };
  const pick = (next: string | null) => { onChange(next); close(); };
  const picking = !value || open;

  return <div className={`field account-field${picking ? ' picking' : ''} ${className}`.trim()}>
    {label != null && (picking ? <label htmlFor={inputId}>{label}</label> : <span>{label}</span>)}
    {!picking ? <div className="row organization-current">
      <button type="button" className="organization-selected" disabled={disabled} aria-label={`${name}：${selectedText}，變更`}
        onClick={() => setOpen(true)}>
        <span>{selectedText}{current && <small className="muted"> · {accountGroup(current)}</small>}</span>
        <span className="muted" aria-hidden="true">▾</span>
      </button>
    </div> : <div className="organization-picker account-picker">
      <input id={inputId} autoFocus={open} value={query} disabled={disabled} aria-label={label == null ? name : undefined}
        placeholder={accounts.length ? `${placeholder}（打字搜尋名稱、機構、後四碼、幣別）` : '沒有可選的帳戶'}
        onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => {
          if (event.key === 'Escape' && value) { event.preventDefault(); close(); }
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (list.length === 1) pick(list[0].name);
        }} />
      {[...groups].map(([group, items]) => <div className="account-group" key={group} role="group" aria-label={group}>
        <span className="muted small">{group}</span>
        <div className="chips">
          {items.map((a) => <button type="button" key={a.id} className={`chip${a.name === value ? ' active' : ''}`} disabled={disabled}
            onClick={() => pick(a.name)}>{accountText(a)}</button>)}
        </div>
      </div>)}
      {query.trim() && !list.length && <small className="field-help">找不到符合「{query.trim()}」的帳戶</small>}
      {(extraChoices.length > 0 || value) && <div className="chips">
        {extraChoices.map((choice) => <button type="button" key={choice.value} className={`chip${choice.value === value ? ' active' : ''}`}
          disabled={disabled} onClick={() => pick(choice.value)}>{choice.label}</button>)}
        {value && <button type="button" className="link small" disabled={disabled} onClick={close}>取消</button>}
      </div>}
    </div>}
    {/* 讓表單送出時的必填檢查仍然有效 */}
    {required && <input className="account-required" tabIndex={-1} aria-hidden="true" required value={value ?? ''}
      onChange={() => undefined} onFocus={() => setOpen(true)} />}
  </div>;
}
