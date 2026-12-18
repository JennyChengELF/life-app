import { useState } from 'react';
import { INVESTMENT_CATEGORY_FIELDS, type InvestmentCategoryDefaults, type InvestmentCategoryKey, type MoneySnapshot } from '@life/db';

export function InvestmentCategorySettings({ money, busy, onSave }: {
  money: MoneySnapshot;
  busy: boolean;
  onSave: (defaults: InvestmentCategoryDefaults) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Partial<InvestmentCategoryDefaults>>({});
  const selection = (key: InvestmentCategoryKey, kind: '收入' | '支出') => {
    const id = draft[key] ?? money.settings[key];
    return id && money.categories.some((category) => category.id === id && category.kind === kind && !category.archived) ? id : '';
  };
  const defaults = Object.fromEntries(INVESTMENT_CATEGORY_FIELDS.map(({ key, kind }) => [key, selection(key, kind)])) as InvestmentCategoryDefaults;
  const changed = INVESTMENT_CATEGORY_FIELDS.some(({ key }) => defaults[key] !== (money.settings[key] ?? ''));
  const categories = money.categories.filter((category) => !category.archived).sort((a, b) => a.path.localeCompare(b.path, 'zh-Hant'));
  return (
    <form className="card" onSubmit={(event) => {
      event.preventDefault();
      void onSave(defaults);
    }}>
      <h2>記帳分類設定</h2>
      {(['收入', '支出'] as const).map((group) => <section key={group}>
        <h3>{group}分類</h3>
        {INVESTMENT_CATEGORY_FIELDS.filter(({ kind }) => kind === group).map(({ key, label, kind, fallback }) => (
        <label className="field" key={key}>{label}
          <select value={selection(key, kind)} disabled={busy}
            onChange={(event) => setDraft({ ...draft, [key]: event.currentTarget.value })}>
            <option value="">系統預設（{fallback.replaceAll(' / ', '／')}）</option>
            {categories.filter((category) => category.kind === kind).map((category) => (
              <option key={category.id} value={category.id}>{category.path.replaceAll(' / ', '／')}</option>
            ))}
          </select>
        </label>
        ))}
      </section>)}
      <div className="sticky-form-actions">
        <button type="submit" className="btn primary" disabled={busy || !changed}>儲存</button>
      </div>
    </form>
  );
}
