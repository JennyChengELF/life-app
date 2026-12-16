import { useState } from 'react';
import type { DividendCategoryDefaults, MoneySnapshot } from '@life/db';

export function DividendCategorySettings({ money, busy, onSave }: {
  money: MoneySnapshot;
  busy: boolean;
  onSave: (defaults: DividendCategoryDefaults) => Promise<void>;
}) {
  const fields = [
    { key: 'dividendIncomeCategoryId', label: '股利收入', kind: '收入', fallback: '投資收入／投資配息' },
    { key: 'dividendFeeCategoryId', label: '匯費支出', kind: '支出', fallback: '投資／投資手續費' },
  ] as const;
  const [draft, setDraft] = useState<Partial<DividendCategoryDefaults>>({});
  const selection = (key: keyof DividendCategoryDefaults, kind: '收入' | '支出') => {
    const id = draft[key] ?? money.settings[key];
    return id && money.categories.some((category) => category.id === id && category.kind === kind && !category.archived) ? id : '';
  };
  const income = selection('dividendIncomeCategoryId', '收入');
  const fee = selection('dividendFeeCategoryId', '支出');
  const changed = income !== (money.settings.dividendIncomeCategoryId ?? '') || fee !== (money.settings.dividendFeeCategoryId ?? '');
  return (
    <form className="card" onSubmit={(event) => {
      event.preventDefault();
      void onSave({ dividendIncomeCategoryId: income, dividendFeeCategoryId: fee });
    }}>
      <h2>記帳分類設定</h2>
      {fields.map(({ key, label, kind, fallback }) => (
        <label className="field" key={key}>{label}
          <select value={selection(key, kind)} disabled={busy}
            onChange={(event) => setDraft({ ...draft, [key]: event.currentTarget.value })}>
            <option value="">系統預設（{fallback}）</option>
            {money.categories.filter((category) => category.kind === kind && !category.archived).map((category) => (
              <option key={category.id} value={category.id}>{category.path.replaceAll(' / ', '／')}</option>
            ))}
          </select>
        </label>
      ))}
      <div className="sticky-form-actions">
        <button type="submit" className="btn primary" disabled={busy || !changed}>儲存</button>
      </div>
    </form>
  );
}
