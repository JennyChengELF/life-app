import type { MoneySnapshot } from '@life/db';

/** 未選預算仍可儲存。收入留空表示待分配。 */
export function BudgetSelect({ snap, kind, value, onChange, disabled, label }: {
  snap: Pick<MoneySnapshot, 'budgets'>;
  kind: '支出' | '收入';
  value: string | null;
  onChange: (value: string | null) => void;
  disabled?: boolean;
  label?: string;
}) {
  if (!snap.budgets.length) return null;
  const list = snap.budgets.filter((budget) => !budget.archived || budget.name === value);
  return <label className={`budget-select ${kind === '支出' && !value ? 'missing' : ''}`}>
    <span>{kind === '支出' ? '預算' : '放進預算'}</span>
    <select aria-label={label} disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{kind === '支出' ? '⚠️ 還沒選（之後可補）' : '不放（待分配）'}</option>
      {list.map((budget) => <option key={budget.id} value={budget.name}>{budget.name}</option>)}
    </select>
  </label>;
}
