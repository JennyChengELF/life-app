import { useState, type FormEvent } from 'react';
import { checkNoteSymbols, type NoteSymbols } from '@life/db';
import type { NotesApi } from './useNotes';

export function SymbolSettings({ api, symbols, leave, onDirty, onBack }: {
  api: NotesApi; symbols: NoteSymbols; leave: () => boolean; onDirty: (dirty: boolean) => void; onBack: () => void;
}) {
  const [draft, setDraft] = useState(symbols);
  const [error, setError] = useState('');
  const change = (values: Partial<NoteSymbols>) => { setDraft({ ...draft, ...values }); setError(''); onDirty(true); };
  const back = () => { onDirty(false); onBack(); };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    try {
      checkNoteSymbols(draft);
    } catch (cause) {
      setError((cause as Error).message);
      return;
    }
    if (await api.save(() => api.store.saveSymbols(draft), '已儲存快捷符號')) back();
  };
  return <form className="card" onSubmit={(event) => void submit(event)}>
    <h2>快捷符號設定</h2>
    <p className="muted">寫隨記時輸入符號，就能選人物或地點。例如：和 {draft.person || '…'}小明 在 {draft.place || '…'}公園 散步。</p>
    <fieldset className="symbol-fields" disabled={api.busy}>
      <label className="field">人物<input value={draft.person} maxLength={2} autoComplete="off" onChange={(event) => change({ person: event.target.value })} /></label>
      <label className="field">地點<input value={draft.place} maxLength={2} autoComplete="off" onChange={(event) => change({ place: event.target.value })} /></label>
    </fieldset>
    <p className="field-help">各填一個符號，兩個不能相同。修改後只影響之後寫的內容，以前的隨記不變。</p>
    <div className="sticky-form-actions">
      {error && <p className="msg warn notes-empty" role="alert">{error}</p>}
      <button type="submit" className="primary" disabled={api.busy}>儲存</button>
      <button type="button" disabled={api.busy} onClick={() => { if (leave()) back(); }}>取消</button>
    </div>
  </form>;
}
