import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { shiftNoteMentions, type NoteMention } from '@life/db';
import { matchesPerson, personLabel, type PersonChoice } from './PeopleFields';

export function PersonMention({ content, mentions, people, disabled, directoryHref, onChange }: {
  content: string;
  mentions: NoteMention[];
  people: PersonChoice[];
  disabled: boolean;
  directoryHref: string;
  onChange: (content: string, mentions: NoteMention[]) => void;
}) {
  const id = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const nextCaret = useRef<number | null>(null);
  const [active, setActive] = useState<{ start: number; end: number; query: string } | null>(null);
  const [highlight, setHighlight] = useState(0);
  const [composing, setComposing] = useState(false);
  const choices = active ? people.filter((person) => !person.archived && matchesPerson(person, active.query)) : [];
  const open = !!active && !composing && !disabled;
  const index = Math.min(highlight, Math.max(0, choices.length - 1));

  useLayoutEffect(() => {
    if (nextCaret.current == null) return;
    const caret = nextCaret.current;
    nextCaret.current = null;
    input.current?.focus();
    input.current?.setSelectionRange(caret, caret);
  }, [content, mentions]);

  const locate = (value: string, caret: number, linked: NoteMention[]) => {
    const match = value.slice(0, caret).match(/(?:^|[\s\p{P}\p{Script=Han}])[@＠]([^@＠\r\n，。！？、;；]*)$/u);
    const start = match ? caret - match[1].length - 1 : -1;
    // 選過的人物後面接著打句子時，不再用後續文字搜尋同一個 @。
    const alreadyLinked = linked.some((mention) => mention.start === start);
    setActive(match && !alreadyLinked ? { start, end: caret, query: match[1] } : null);
    setHighlight(0);
  };

  const pick = (person: PersonChoice) => {
    if (!active || disabled) return;
    const text = '@' + person.nickname;
    const after = content.slice(active.end);
    const insert = text + (after && /^\s/.test(after) ? '' : ' ');
    const next = content.slice(0, active.start) + insert + after;
    const caret = active.start + insert.length;
    nextCaret.current = caret;
    onChange(next, [...shiftNoteMentions(content, next, mentions, caret), { personId: person.id, start: active.start, text }]);
    setActive(null);
  };

  const keyboard = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!open || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      setActive(null);
    } else if (choices.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const next = (index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
      setHighlight(next);
      document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: 'nearest' });
    } else if (choices.length && event.key === 'Enter') {
      event.preventDefault();
      pick(choices[index]);
    }
  };

  return <div className="person-mention" onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setActive(null);
  }}>
    <label className="field" htmlFor={id}>隨記內容</label>
    <textarea id={id} ref={input} value={content} rows={3} disabled={disabled} required
      placeholder="寫下一件小事，輸入 @ 可選人物"
      aria-autocomplete="list" aria-controls={open && choices.length ? `${id}-choices` : undefined}
      aria-activedescendant={open && choices.length ? `${id}-${index}` : undefined}
      onChange={(event) => {
        const { value, selectionStart } = event.currentTarget;
        const next = shiftNoteMentions(content, value, mentions, selectionStart);
        onChange(value, next);
        if (!composing) locate(value, selectionStart, next);
      }}
      onCompositionStart={() => setComposing(true)}
      onCompositionEnd={(event) => {
        setComposing(false);
        locate(event.currentTarget.value, event.currentTarget.selectionStart, mentions);
      }}
      onClick={(event) => locate(content, event.currentTarget.selectionStart, mentions)}
      onKeyDown={keyboard}
      onKeyUp={(event) => {
        if (!open && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
          locate(content, event.currentTarget.selectionStart, mentions);
        }
      }} />
    {open && <div className="mention-popup">
      {choices.length ? <div className="mention-options" id={`${id}-choices`} role="listbox" aria-label="共用人物">
        {choices.map((person, item) => <button key={person.id} id={`${id}-${item}`} type="button" role="option"
          aria-selected={item === index} tabIndex={-1} onMouseDown={(event) => event.preventDefault()}
          onClick={() => pick(person)}>{personLabel(person)}</button>)}
      </div> : <p className="muted small" role="status">沒有符合的人物</p>}
      {!choices.length && <a href={directoryHref} target="_blank" rel="noreferrer">前往共用人物</a>}
    </div>}
  </div>;
}
