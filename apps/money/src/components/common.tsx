import type { ComponentProps } from 'react';
import type { MoneySnapshot, Person } from '@life/db';
import { AccountSelect as SharedAccountSelect } from '@life/ui/account-select';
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

/** 帳戶選單：共用元件 `@life/ui/account-select`，記帳這邊沿用傳入整個快照的寫法 */
export function AccountSelect({ snap, ...props }: { snap: MoneySnapshot } & Omit<ComponentProps<typeof SharedAccountSelect>, 'accounts'>) {
  return <SharedAccountSelect accounts={snap.accounts} {...props} />;
}

export function moneyPersonChoice(person: Person): PersonChoice {
  // 記帳的既有交易以暱稱關聯，選擇器回傳暱稱，以保留原本資料格式。
  return { id: person.name, nickname: person.name, fullName: person.fullName, archived: person.archived };
}

export function PersonSelect({
  people,
  frequent,
  value,
  onChange,
  onAdd,
  label,
  busy,
}: {
  people: Person[];
  frequent: string[];
  value: string | null;
  onChange: (v: string | null) => void;
  onAdd: (nickname: string, fullName: string) => Promise<string | undefined>;
  label?: string;
  busy: boolean;
}) {
  return <PeopleFields people={people.filter((person) => !person.isSelf).map(moneyPersonChoice)}
    frequent={frequent} selected={value ? [value] : []} onChange={([person]) => onChange(person ?? null)}
    onAdd={onAdd} busy={busy} label={label} single missingLabel={(name) => name} />;
}
