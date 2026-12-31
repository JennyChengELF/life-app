import { useRef, useState } from 'react';
import type { CalendarPerson } from '@life/db';

export type PersonChoice = Pick<CalendarPerson, 'id' | 'nickname' | 'fullName' | 'archived'>;
type AddPerson = (nickname: string, fullName: string) => Promise<string | undefined>;

export function personLabel(person: PersonChoice | undefined, fallback = '找不到的人物') {
  if (!person) return fallback;
  return `${person.nickname}${person.fullName ? `（${person.fullName}）` : ''}${person.archived ? '（已停用）' : ''}`;
}

export function matchesPerson(person: PersonChoice, query: string) {
  const search = query.trim().toLocaleLowerCase();
  return !search || person.nickname.toLocaleLowerCase().includes(search) || !!person.fullName?.toLocaleLowerCase().includes(search);
}

const PEOPLE_LIMIT = 10;

/**
 * 沒輸入文字時只列常用 10 位，不足以名稱補滿；輸入後搜尋完整名單。
 * （2026-12-31 使用者決定 #93；已選取的人物由呼叫端先排除，不佔名額。）
 */
export function listPeople<T extends PersonChoice>(people: T[], query: string, frequent: string[] = []): { shown: T[]; more: number } {
  if (query.trim()) return { shown: people.filter((person) => matchesPerson(person, query)), more: 0 };
  const rank = new Map([...new Set(frequent)].map((id, index) => [id, index]));
  const order = (person: T) => rank.get(person.id) ?? Infinity;
  const sorted = [...people].sort((a, b) => {
    const [first, second] = [order(a), order(b)];
    if (first !== second) return first < second ? -1 : 1;
    return Number(a.archived) - Number(b.archived) || a.nickname.localeCompare(b.nickname, 'zh-Hant');
  });
  return { shown: sorted.slice(0, PEOPLE_LIMIT), more: Math.max(0, sorted.length - PEOPLE_LIMIT) };
}

export function MorePeople({ count }: { count: number }) {
  return count > 0 ? <p className="muted small">還有 {count} 位，請輸入暱稱或姓名搜尋</p> : null;
}

// （2026-12-03 使用者決定：各 APP 沿用子彈筆記的共用人物搜尋、選取與新增操作。）
export function PeopleFields({ people, selected, onChange, onAdd, busy, label = '相關人物', single = false, includeArchived = false, missingLabel, frequent }: {
  people: PersonChoice[];
  selected: string[];
  onChange: (ids: string[]) => void;
  onAdd?: AddPerson;
  busy: boolean;
  label?: string;
  single?: boolean;
  includeArchived?: boolean;
  missingLabel?: (id: string) => string;
  /** 最近一年常用人物，多到少；沒有提供時依名稱排序。 */
  frequent?: string[];
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const { shown: choices, more } = listPeople(people.filter((person) => (includeArchived || !person.archived) && !selected.includes(person.id)), query, frequent);
  const pick = (id: string) => {
    onChange(single ? [id] : [...selected, id]);
    if (single) {
      setQuery('');
      setOpen(false);
    }
  };

  return <section className="people-fields">
    <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{label}{!single && selected.length > 0 && `（${selected.length}）`}</button>
    {selected.length > 0 && <ul className="selected-people">
      {selected.map((id) => {
        const label = personLabel(people.find((person) => person.id === id), missingLabel?.(id));
        return <li key={id}>
          {label}
          <button type="button" className="link" disabled={busy} aria-label={`移除${label}`} onClick={() => onChange(selected.filter((item) => item !== id))}>×</button>
        </li>;
      })}
    </ul>}
    {open && <div className="people-picker">
      <label className="field">搜尋暱稱或姓名<input type="search" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.preventDefault();
      }} /></label>
      {choices.length > 0 ? <div className="people-choices" aria-label="可選人物">
        {choices.map((person) => <button type="button" key={person.id} disabled={busy} onClick={() => pick(person.id)}>
          {personLabel(person)} <span aria-hidden="true">＋</span>
        </button>)}
      </div> : <p className="muted small">沒有符合的可選人物</p>}
      <MorePeople count={more} />
      {onAdd && <AddPersonFields people={people} initialNickname={query} busy={busy} onAdd={onAdd} onAdded={(id) => {
        setQuery('');
        pick(id);
      }} />}
    </div>}
  </section>;
}

export function AddPersonFields({ people, initialNickname = '', onAdd, onAdded, busy }: {
  people: PersonChoice[];
  initialNickname?: string;
  onAdd: AddPerson;
  onAdded?: (id: string) => void;
  busy: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [nickname, setNickname] = useState('');
  const [fullName, setFullName] = useState('');
  const submitting = useRef(false);
  const exact = people.find((person) => person.nickname === nickname.trim());
  const close = () => {
    setAdding(false);
    setFullName('');
  };
  const save = async () => {
    if (busy || submitting.current || !nickname.trim() || exact) return;
    submitting.current = true;
    try {
      const id = await onAdd(nickname, fullName);
      if (!id) return;
      close();
      onAdded?.(id);
    } finally {
      submitting.current = false;
    }
  };

  return adding ? <div className="person-add" onKeyDown={(e) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    void save();
  }}>
    <label className="field">暱稱<input value={nickname} disabled={busy} onChange={(e) => setNickname(e.target.value)} /></label>
    <label className="field">姓名（選填）<input value={fullName} disabled={busy} onChange={(e) => setFullName(e.target.value)} /></label>
    {exact && <p className="field-help warn">這個暱稱已存在{exact.archived ? '，人物已停用' : ''}。</p>}
    <p className="field-help">新增後會立即存入共用人物{onAdded ? '，並選入這筆紀錄' : ''}。</p>
    <div className="person-add-actions">
      <button type="button" disabled={busy} onClick={close}>取消</button>
      <button type="button" className="primary" disabled={busy || !nickname.trim() || !!exact} onClick={save}>{onAdded ? '新增並選取' : '新增'}</button>
    </div>
  </div> : <button type="button" className="link" disabled={busy} onClick={() => { setNickname(initialNickname.trim()); setAdding(true); }}>＋ 新增共用人物</button>;
}
