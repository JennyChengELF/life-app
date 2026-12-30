import { useState } from 'react';
import { MOOD_KINDS, moodKindLabel, type MoodKind, type NoteMood } from '@life/db';

/** （2026-12-30 使用者決定：依正向／中性／負向分三排直接點選，每排可用「＋」新增並選取。） */
export function MoodPicker({ moods, selected, unknown, busy, onChange, onRemoveUnknown, onAdd }: {
  moods: NoteMood[];
  selected: string[];
  unknown: string[];
  busy: boolean;
  onChange: (ids: string[]) => void;
  onRemoveUnknown: (name: string) => void;
  onAdd: (name: string, kind: MoodKind) => Promise<string | undefined>;
}) {
  const [adding, setAdding] = useState<MoodKind | null>(null);
  const [name, setName] = useState('');
  const [hint, setHint] = useState('');
  const close = () => { setAdding(null); setName(''); setHint(''); };
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id]);
  const add = async (kind: MoodKind) => {
    const input = name.trim();
    if (!input || busy) return;
    const same = moods.find((mood) => mood.name === input);
    if (same) {
      setHint(`已經有「${input}」（${moodKindLabel(same.kind)}${same.archived ? '，已停用，可到「更多 → 情緒設定」重新啟用' : ''}）`);
      return;
    }
    const id = await onAdd(input, kind);
    if (!id) return;
    onChange([...selected, id]);
    close();
  };

  return <section className="mood-picker" aria-label="情緒（選填）">
    <span className="mood-title">情緒（選填，可複選）</span>
    {MOOD_KINDS.map(({ key, label }) => <div key={key} className={`mood-row mood-${key}`} role="group" aria-label={`${label}情緒`}>
      <span className="mood-kind">{label}</span>
      <div className="chips">
        {moods.filter((mood) => mood.kind === key && (!mood.archived || selected.includes(mood.id))).map((mood) => {
          const active = selected.includes(mood.id);
          return <button key={mood.id} type="button" className={active ? 'chip active' : 'chip'} aria-pressed={active}
            onClick={() => toggle(mood.id)}>{mood.name}{mood.archived && '（已停用）'}</button>;
        })}
        {adding === key ? <span className="mood-add">
          <input autoFocus value={name} maxLength={20} aria-label={`新增${label}情緒`} placeholder="情緒名稱"
            onChange={(event) => { setName(event.target.value); setHint(''); }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void add(key); }
              if (event.key === 'Escape') close();
            }} />
          <button type="button" className="link" disabled={busy || !name.trim()} onClick={() => void add(key)}>加入</button>
          <button type="button" className="link" onClick={close}>取消</button>
        </span> : <button type="button" className="chip" aria-label={`新增${label}情緒`}
          onClick={() => { close(); setAdding(key); }}>＋</button>}
      </div>
      {adding === key && hint && <p className="field-help warn" role="alert">{hint}</p>}
    </div>)}
    {unknown.map((item) => <p key={item} className="field-help warn">
      試算表裡的「{item}」不在情緒清單，請改選上面的情緒。
      <button type="button" className="link" onClick={() => onRemoveUnknown(item)}>移除「{item}」</button>
    </p>)}
  </section>;
}
