import type { Account, MoneySnapshot, Person } from '@life/db';
import { accountLabel } from '@life/db';
import { DateSwitcher } from '@life/ui/date-switcher';
import { PeopleFields, type PersonChoice } from '@life/ui/people-fields';

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function monthLabel(month: string) {
  const [y, m] = month.split('-').map(Number);
  return `${y} 年 ${m} 月`;
}

export function MonthNav({ month, setMonth }: { month: string; setMonth: (m: string) => void }) {
  return (
    <DateSwitcher
      title={monthLabel(month)}
      previousLabel="上個月"
      nextLabel="下個月"
      onPrevious={() => setMonth(addMonths(month, -1))}
      onNext={() => setMonth(addMonths(month, 1))}
    />
  );
}

/** 輸入框的文字 → 數字（空白 = null；可以有逗號） */
export function parseAmount(s: string): number | null {
  // 全形數字、各種負號（−、－）也看得懂
  const t = s
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[−－﹣‐]/g, '-')
    .replace(/[．。]/g, '.')
    .replace(/[,，\s]/g, '')
    .trim();
  if (t === '-') return null;
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}
export const amountText = (n: number | null | undefined) => (n == null || Number.isNaN(n) ? '' : String(n));

/** 帳戶選單：依機構分組，停用的不出現（目前選的除外） */
export function AccountSelect({
  snap,
  value,
  onChange,
  placeholder = '選擇帳戶',
  extra,
}: {
  snap: MoneySnapshot;
  value: string | null;
  onChange: (v: string | null) => void;
  placeholder?: string;
  extra?: React.ReactNode;
}) {
  const list = snap.accounts.filter((a) => !a.archived || a.name === value);
  const groups = new Map<string, Account[]>();
  for (const a of list) {
    const g = a.org ?? a.type;
    groups.set(g, [...(groups.get(g) ?? []), a]);
  }
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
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


export function moneyPersonChoice(person: Person): PersonChoice {
  // 記帳的既有交易以暱稱關聯，選擇器回傳暱稱，以保留原本資料格式。
  return { id: person.name, nickname: person.name, fullName: person.fullName, archived: person.archived };
}

export function PersonSelect({
  people,
  value,
  onChange,
  onAdd,
  label,
  busy,
}: {
  people: Person[];
  value: string | null;
  onChange: (v: string | null) => void;
  onAdd: (nickname: string, fullName: string) => Promise<string | undefined>;
  label?: string;
  busy: boolean;
}) {
  return <PeopleFields people={people.filter((person) => !person.isSelf).map(moneyPersonChoice)}
    selected={value ? [value] : []} onChange={([person]) => onChange(person ?? null)}
    onAdd={onAdd} busy={busy} label={label} single missingLabel={(name) => name} />;
}
