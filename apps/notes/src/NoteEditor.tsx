import { useId, useMemo, useState, type FormEvent } from 'react';
import { DEFAULT_NOTE_SYMBOLS, frequentNotePeople, newId, noteDateSuggestions, type LifeNoteDraft, type NoteFocus } from '@life/db';
import { Icon } from '@life/ui/icon';
import { TimeField } from '@life/ui/time-field';
import { PersonMention } from '@life/ui/person-mention';
import { personLabel } from '@life/ui/people-fields';
import { TagPicker } from '@life/ui/tag-picker';
import { MoodPicker } from './MoodPicker';
import { placeLabel, type NotesApi } from './useNotes';

export function NoteEditor({ draft, api, editing, directoryHref, onChange, onSave, onCancel, onDelete }: {
  draft: LifeNoteDraft;
  api: NotesApi;
  editing: boolean;
  directoryHref: string;
  onChange: (draft: LifeNoteDraft) => void;
  onSave: () => void;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const [expanded, setExpanded] = useState(!!(draft.details || draft.dates.length || draft.tagIds.length));
  const [empty, setEmpty] = useState(false);
  const extraId = useId();
  const hasContent = !!draft.content.trim() || draft.moodIds.length > 0;
  const frequent = useMemo(() => frequentNotePeople(api.snapshot?.notes ?? []), [api.snapshot]);
  const peopleIds = [...new Set([...draft.mentions.map((mention) => mention.personId), ...draft.linkedPeopleIds])];
  const placeIds = [...new Set([...draft.placeMentions.map((mention) => mention.placeId), ...draft.linkedPlaceIds])];
  const suggestions = noteDateSuggestions(draft.content, draft.date).filter(({ originalDateText }) =>
    !draft.dates.some((date) => date.originalDateText === originalDateText));
  const set = <K extends keyof LifeNoteDraft,>(key: K, value: LifeNoteDraft[K]) => onChange({ ...draft, [key]: value });
  const addDate = (suggestion?: { startDate: string; originalDateText: string }) => {
    setExpanded(true);
    set('dates', [...draft.dates, {
      id: newId(), startDate: suggestion?.startDate ?? '', endDate: '', focusText: '', originalDateText: suggestion?.originalDateText ?? '',
    }]);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setEmpty(!hasContent);
    if (hasContent) onSave();
  };

  return <form className="card notes-editor" onSubmit={submit}>
    <h2>{editing ? '編輯隨記' : '新增隨記'}</h2>
    <fieldset disabled={api.busy}>
      <PersonMention content={draft.content} mentions={draft.mentions} placeMentions={draft.placeMentions} people={api.people} frequent={frequent} places={api.places}
        symbols={api.snapshot?.symbols ?? DEFAULT_NOTE_SYMBOLS} onAddPlace={api.addPlace} disabled={api.busy} directoryHref={directoryHref}
        onChange={(content, mentions, placeMentions) => onChange({ ...draft, content, mentions, placeMentions })} />
      {api.snapshot ? <MoodPicker moods={api.snapshot.moods} selected={draft.moodIds} unknown={draft.unknownMoods} busy={api.busy}
        onChange={(ids) => set('moodIds', ids)} onAdd={api.addMood}
        onRemoveUnknown={(name) => set('unknownMoods', draft.unknownMoods.filter((item) => item !== name))} />
        : <p className="muted" role="status">讀取情緒清單中⋯⋯</p>}
      <TimeField label="時間（選填）" allowEmpty value={draft.time} onChange={(time) => set('time', time)} />
      {peopleIds.length > 0 && <ul className="selected-people">
        {peopleIds.map((id) => {
          const label = personLabel(api.people.find((person) => person.id === id));
          return <li key={id}>{label}{draft.linkedPeopleIds.includes(id) && <button type="button" className="link"
            aria-label={`移除${label}的關聯`} onClick={() => set('linkedPeopleIds', draft.linkedPeopleIds.filter((value) => value !== id))}>×</button>}</li>;
        })}
      </ul>}
      {placeIds.length > 0 && <ul className="selected-people" aria-label="地點">
        {placeIds.map((id) => {
          const label = placeLabel(api.places, id);
          return <li key={id}><Icon name="mapPin" size={14} className="inline-icon" /> {label}{draft.linkedPlaceIds.includes(id) && <button type="button" className="link"
            aria-label={`移除${label}的關聯`} onClick={() => set('linkedPlaceIds', draft.linkedPlaceIds.filter((value) => value !== id))}>×</button>}</li>;
        })}
      </ul>}
      {suggestions.length > 0 && <div className="notes-row">
        {suggestions.map((suggestion) => <button key={suggestion.originalDateText} type="button" className="link" onClick={() => addDate(suggestion)}>
          將「{suggestion.originalDateText}」設為關注日期？
        </button>)}
      </div>}
      <button className="link notes-extra-toggle" type="button" aria-controls={extraId} aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>
        補充、標籤與關注日期{draft.dates.length ? `（${draft.dates.length} 項關注）` : ''}
      </button>
      <div id={extraId} hidden={!expanded}>
        <div className="notes-stack">
          <label className="field">補充（選填）<textarea value={draft.details} rows={3} onChange={(event) => set('details', event.target.value)} /></label>
          <TagPicker tags={api.tags} selected={draft.tagIds} onChange={(ids) => set('tagIds', ids)} busy={api.busy} onAdd={api.addTag} />
          {draft.dates.map((date, index) => <FocusFields key={date.id} date={date} index={index}
            change={(next) => set('dates', draft.dates.map((item) => item.id === date.id ? next : item))}
            remove={() => set('dates', draft.dates.filter((item) => item.id !== date.id))} />)}
          <div><button type="button" onClick={() => addDate()}>＋ 新增關注日期</button></div>
        </div>
      </div>
    </fieldset>
    <div className="sticky-form-actions">
      {empty && !hasContent && <p className="msg warn notes-empty" role="alert">寫一句話或選一個情緒。</p>}
      {editing && <button className="link danger" type="button" disabled={api.busy} onClick={onDelete}>刪除</button>}
      <span className="spacer" />
      <button type="button" disabled={api.busy} onClick={onCancel}>取消</button>
      <button type="submit" className="primary" disabled={api.busy || !api.snapshot}>儲存</button>
    </div>
  </form>;
}

function FocusFields({ date, index, change, remove }: {
  date: NoteFocus; index: number; change: (date: NoteFocus) => void; remove: () => void;
}) {
  return <section className="note-focus" aria-label={`關注日期 ${index + 1}`}>
    <div className="note-dates">
      <label className="field">開始日<input type="date" value={date.startDate} onChange={(event) => change({ ...date, startDate: event.target.value })} /></label>
      <label className="field">結束日（單日留空）<input type="date" value={date.endDate} min={date.startDate || undefined}
        onChange={(event) => change({ ...date, endDate: event.target.value })} /></label>
    </div>
    <label className="field">關注事項（選填）<input value={date.focusText} onChange={(event) => change({ ...date, focusText: event.target.value })} /></label>
    <label className="field">原始日期描述（選填）<input value={date.originalDateText}
      onChange={(event) => change({ ...date, originalDateText: event.target.value })} /></label>
    <button type="button" className="link" onClick={remove}>移除這項關注日期</button>
  </section>;
}
