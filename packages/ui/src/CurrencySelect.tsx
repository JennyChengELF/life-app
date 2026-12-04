import { useId, useState, type CSSProperties } from 'react';

export const COMMON_CURRENCIES = ['TWD', 'USD', 'JPY', 'EUR', 'KRW', 'HKD', 'CNY', 'GBP', 'AUD', 'CAD', 'SGD', 'THB'] as const;
const CUSTOM_OPTION = 'custom-currency';

// （2026-12-04 使用者決定：所有幣別欄沿用記帳的下拉選單，各欄位保留原本可選的幣別。）
export function CurrencySelect({
  label = '幣別', value, currencies, onChange, disabled, isOptionDisabled, allowCustom = false, emptyLabel, style,
}: {
  label?: string;
  value: string;
  currencies: readonly (string | null | undefined)[];
  onChange: (currency: string) => void;
  disabled?: boolean;
  isOptionDisabled?: (currency: string) => boolean;
  allowCustom?: boolean;
  emptyLabel?: string;
  style?: CSSProperties;
}) {
  const id = useId();
  const [customCode, setCustomCode] = useState<string | null>(null);
  const choices = [...new Set(currencies.filter((currency): currency is string => !!currency))];
  const missing = !!value && !choices.includes(value);

  return <div className="field" style={style}>
    <label htmlFor={id}>{label}</label>
    <select id={id} value={customCode === null ? value : CUSTOM_OPTION} disabled={disabled} onChange={(event) => {
      const next = event.currentTarget.value;
      if (next === CUSTOM_OPTION) {
        setCustomCode(missing ? value : '');
        return;
      }
      setCustomCode(null);
      onChange(next);
    }}>
      {(emptyLabel || !value) && <option value="" disabled={!emptyLabel}>{emptyLabel ?? '請選擇幣別'}</option>}
      {choices.map((currency) => <option key={currency} value={currency} disabled={isOptionDisabled?.(currency)}>
        {currency === 'TWD' ? '新台幣 TWD' : currency}
      </option>)}
      {missing && <option value={value} disabled={!allowCustom}>{value}</option>}
      {allowCustom && <option value={CUSTOM_OPTION}>其他幣別…</option>}
    </select>
    {customCode !== null && <input type="text" aria-label={`${label}的其他幣別代碼`} autoFocus autoCapitalize="characters"
      maxLength={3} placeholder="輸入 3 個英文字母" value={customCode} disabled={disabled} onChange={(event) => {
        const next = event.currentTarget.value.replace(/[^a-z]/gi, '').toUpperCase();
        setCustomCode(next);
        onChange(next);
      }} />}
  </div>;
}
