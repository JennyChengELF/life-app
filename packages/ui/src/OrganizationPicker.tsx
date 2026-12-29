import { useId, useRef, useState } from 'react';

type OrganizationChoice = { name: string; archived?: boolean };

// （2026-12-04 使用者決定：店家／機構共用記帳的搜尋、快速選取和直接新增方式。）
export function OrganizationPicker<Choice extends OrganizationChoice>({
  label, value, organizations, recent, eligible, onSelect, onCreate, createKinds, blockedHint, onUseCustom, busy = false,
}: {
  label: string;
  value: string | null;
  organizations: Choice[];
  recent?: string[];
  eligible?: (choice: Choice) => boolean;
  onSelect: (choice: Choice | null) => void;
  /** kind 是使用者選的新增類別，只有提供 createKinds 時才有值 */
  onCreate: (name: string, kind?: string) => boolean | Promise<boolean>;
  /** 新增時可選的類別，每個類別各顯示一個新增按鈕 */
  createKinds?: readonly string[];
  /** 同名機構已存在但不能選時的說明 */
  blockedHint?: string;
  onUseCustom?: (name: string) => void;
  busy?: boolean;
}) {
  const inputId = useId();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const pending = useRef(false);
  const text = query.trim();
  const allowed = new Map(organizations.filter((choice) => !choice.archived && (!eligible || eligible(choice)))
    .map((choice) => [choice.name, choice]));
  const exact = organizations.find((choice) => choice.name === text);
  const queryText = text.toLocaleLowerCase();
  const recentNames = !text ? recent : undefined;
  const exactChoice = allowed.get(text);
  const others = recentNames
    ? recentNames.flatMap((name) => allowed.get(name) ?? [])
    : [...allowed.values()].filter((choice) => choice !== exactChoice && choice.name.toLocaleLowerCase().includes(queryText));
  const matches = (exactChoice ? [exactChoice, ...others] : others).slice(0, 10);
  const blocked = busy || adding;
  const close = () => { setQuery(''); setOpen(false); };
  const create = async (kind?: string) => {
    if (blocked || pending.current || !text || exact) return;
    pending.current = true;
    setAdding(true);
    try {
      if (await onCreate(text, kind)) close();
    } finally {
      pending.current = false;
      setAdding(false);
    }
  };

  return <div className="field organization-field">
    {value && !open ? <>
      <span>{label}</span>
      <div className="row organization-current">
        <button type="button" className="organization-selected" disabled={blocked} aria-label={`${label}：${value}，變更`} onClick={() => setOpen(true)}>
          {value}<span className="muted" aria-hidden="true">▾</span>
        </button>
        <button type="button" className="organization-clear" disabled={blocked} aria-label={`清除${label}`} onClick={() => { onSelect(null); close(); }}>✕</button>
      </div>
    </> : <>
      <label htmlFor={inputId}>{label}</label>
      <div className="organization-picker">
        <input id={inputId} autoFocus={open} placeholder="打字搜尋，或直接輸入新的" value={query} disabled={blocked}
          onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault();
          }} />
        <div className="chips">
          {recentNames && matches.length > 0 && <span className="muted small">最近</span>}
          {matches.map((choice) => <button type="button" key={choice.name} className={`chip${choice.name === value ? ' active' : ''}`}
            disabled={blocked} onClick={() => { onSelect(choice); close(); }}>{choice.name}</button>)}
          {text && !exact && (createKinds ?? [undefined]).map((kind) => <button type="button" key={kind ?? ''} className="chip organization-add" disabled={blocked}
            onClick={() => void create(kind)}>＋ 新增「{text}」{kind && `為${kind}`}</button>)}
          {text && onUseCustom && !exact?.archived && <button type="button" className="link small" disabled={blocked} onClick={() => { onUseCustom(text); close(); }}>僅填「{text}」</button>}
          {value && <button type="button" className="link small" disabled={blocked} onClick={close}>取消</button>}
        </div>
        {exact && !allowed.has(exact.name) && <small className="field-help">{blockedHint ?? '這個名稱已存在，目前無法在此欄位選取。'}</small>}
      </div>
    </>}
  </div>;
}
