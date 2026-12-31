import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { findMentionTrigger, shiftNoteMentions, type MentionTrigger, type NoteMention, type NotePlaceMention, type NoteSymbols, type SharedOrganization } from '@life/db';
import { listPeople, MorePeople, personLabel, type PersonChoice } from './PeopleFields';

const PLACE_LIMIT = 30;

/** 句內用快捷符號選人物或地點。（2026-12-30 使用者決定：地點用店家／機構，找不到可直接新增。） */
export function PersonMention({ content, mentions, placeMentions, people, frequent, places, symbols, disabled, directoryHref, onChange, onAddPlace }: {
  content: string;
  mentions: NoteMention[];
  placeMentions: NotePlaceMention[];
  people: PersonChoice[];
  frequent?: string[];
  places: SharedOrganization[];
  symbols: NoteSymbols;
  disabled: boolean;
  directoryHref: string;
  onChange: (content: string, mentions: NoteMention[], placeMentions: NotePlaceMention[]) => void;
  onAddPlace: (name: string) => Promise<SharedOrganization | undefined>;
}) {
  const id = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const nextCaret = useRef<number | null>(null);
  const [active, setActive] = useState<(MentionTrigger & { end: number }) | null>(null);
  const [highlight, setHighlight] = useState(0);
  const [composing, setComposing] = useState(false);
  const query = active?.query.trim() ?? '';
  const isPlace = active?.kind === 'place';
  const search = query.toLocaleLowerCase();
  // 名稱完全相同的排最前面。
  const foundPlaces = isPlace ? places.filter((place) => !place.archived && place.name.toLocaleLowerCase().includes(search))
    .sort((a, b) => Number(b.name === query) - Number(a.name === query)) : [];
  const foundPeople = listPeople(active?.kind === 'person' ? people.filter((person) => !person.archived) : [], query, frequent);
  const choices: { id: string; name: string; label: string }[] = !active ? [] : isPlace
    ? foundPlaces.slice(0, PLACE_LIMIT).map(({ id, name, kind }) => ({ id, name, label: kind ? `${name}（${kind}）` : name }))
    : foundPeople.shown.map((person) => ({ id: person.id, name: person.nickname, label: personLabel(person) }));
  const sameName = isPlace ? places.find((place) => place.name === query) : undefined;
  const canCreate = isPlace && !!query && query.length <= 30 && !sameName;
  const open = !!active && !composing && !disabled;
  const index = Math.min(highlight, Math.max(0, choices.length - 1));

  useLayoutEffect(() => {
    if (nextCaret.current == null || disabled) return;
    const caret = nextCaret.current;
    nextCaret.current = null;
    input.current?.focus();
    input.current?.setSelectionRange(caret, caret);
  }, [content, mentions, placeMentions, disabled]);

  const locate = (value: string, caret: number, linked = [...mentions, ...placeMentions].map((mention) => mention.start)) => {
    const trigger = findMentionTrigger(value, caret, symbols);
    // 選過的人物或地點後面接著打句子時，不再用後續文字搜尋同一個符號。
    setActive(trigger && !linked.includes(trigger.start) ? { ...trigger, end: caret } : null);
    setHighlight(0);
  };

  const pick = (choice: { id: string; name: string }) => {
    if (!active) return;
    const text = symbols[active.kind] + choice.name;
    const after = content.slice(active.end);
    const insert = text + (after && /^\s/.test(after) ? '' : ' ');
    const next = content.slice(0, active.start) + insert + after;
    const caret = active.start + insert.length;
    nextCaret.current = caret;
    const span = { start: active.start, text };
    const nextPeople = shiftNoteMentions(content, next, mentions, caret);
    const nextPlaces = shiftNoteMentions(content, next, placeMentions, caret);
    if (active.kind === 'person') onChange(next, [...nextPeople, { ...span, personId: choice.id }], nextPlaces);
    else onChange(next, nextPeople, [...nextPlaces, { ...span, placeId: choice.id }]);
    setActive(null);
  };
  const create = async () => {
    if (!canCreate || disabled) return;
    const place = await onAddPlace(query);
    if (place) pick(place);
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
    <textarea id={id} ref={input} value={content} rows={3} disabled={disabled}
      placeholder={`寫下一件小事，輸入 ${symbols.person} 可選人物、${symbols.place} 可選地點`}
      aria-autocomplete="list" aria-controls={open && choices.length ? `${id}-choices` : undefined}
      aria-activedescendant={open && choices.length ? `${id}-${index}` : undefined}
      onChange={(event) => {
        const { value, selectionStart } = event.currentTarget;
        const nextPeople = shiftNoteMentions(content, value, mentions, selectionStart);
        const nextPlaces = shiftNoteMentions(content, value, placeMentions, selectionStart);
        onChange(value, nextPeople, nextPlaces);
        if (!composing) locate(value, selectionStart, [...nextPeople, ...nextPlaces].map((mention) => mention.start));
      }}
      onCompositionStart={() => setComposing(true)}
      onCompositionEnd={(event) => {
        setComposing(false);
        locate(event.currentTarget.value, event.currentTarget.selectionStart);
      }}
      onClick={(event) => locate(content, event.currentTarget.selectionStart)}
      onKeyDown={keyboard}
      onKeyUp={(event) => {
        if (!open && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
          locate(content, event.currentTarget.selectionStart);
        }
      }} />
    {open && <div className="mention-popup">
      {choices.length ? <div className="mention-options" id={`${id}-choices`} role="listbox" aria-label={isPlace ? '店家／機構' : '共用人物'}>
        {choices.map((choice, item) => <button key={choice.id} id={`${id}-${item}`} type="button" role="option"
          aria-selected={item === index} tabIndex={-1} onMouseDown={(event) => event.preventDefault()}
          onClick={() => pick(choice)}>{choice.label}</button>)}
      </div> : <p className="muted small" role="status">{isPlace ? sameName ? `「${sameName.name}」已停用，請到綜合的店家／機構清單啟用` : '沒有符合的地點' : '沒有符合的人物'}</p>}
      <MorePeople count={foundPeople.more} />
      {foundPlaces.length > PLACE_LIMIT && <p className="muted small">還有 {foundPlaces.length - PLACE_LIMIT} 個，請多打幾個字</p>}
      {canCreate && <button type="button" className="link" onMouseDown={(event) => event.preventDefault()}
        onClick={() => void create()}>＋ 新增地點「{query}」</button>}
      {!isPlace && !choices.length && <a href={directoryHref} target="_blank" rel="noreferrer">前往共用人物</a>}
    </div>}
  </div>;
}
