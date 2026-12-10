import { useState } from 'react';
import type { PersonDirectoryChoice, PersonDirectoryChoiceKind, PersonDirectorySnapshot } from '@life/db';
import type { EditState } from './HubMore';

const fields: [PersonDirectoryChoiceKind, string][] = [
  ['groups', '群組'], ['items', '資訊項目'], ['relationTypes', '關係稱呼'],
];

export function PersonChoices({ snap, save, reload, canLeave, onBack, onEditState }: {
  snap: PersonDirectorySnapshot;
  save: (kind: PersonDirectoryChoiceKind, original: PersonDirectoryChoice, draft: PersonDirectoryChoice) => Promise<void>;
  reload: () => Promise<void>;
  canLeave: () => boolean;
  onBack: () => void;
  onEditState: (state: EditState) => void;
}) {
  const [kind, setKind] = useState<PersonDirectoryChoiceKind>('groups');
  const [original, setOriginal] = useState<PersonDirectoryChoice | null>(null);
  const [draft, setDraft] = useState<PersonDirectoryChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = () => { setDraft(null); setOriginal(null); setError(''); onEditState('clean'); };
  const submit = async () => {
    if (!draft || !original || busy) return;
    setBusy(true);
    onEditState('saving');
    setError('');
    try {
      await save(kind, original, draft);
      await reload();
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      onEditState('dirty');
    } finally {
      setBusy(false);
    }
  };
  return <section>
    <button type="button" className="link" disabled={busy} onClick={() => { if (canLeave()) { close(); onBack(); } }}>‹ 返回人物清單</button>
    <h3>共用清單管理</h3>
    <label className="field">清單<select value={kind} disabled={!!draft} onChange={(e) => setKind(e.target.value as PersonDirectoryChoiceKind)}>
      {fields.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>
    {draft ? <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <fieldset className="person-section" disabled={busy}>
        <legend>編輯「{original?.name}」</legend>
        <label className="field">名稱<input required value={draft.name} onChange={(e) => { setDraft({ ...draft, name: e.target.value }); onEditState('dirty'); }} /></label>
        <label className="field">排序（選填，數字越小越前面）
          <input type="number" value={draft.sort ?? ''} onChange={(e) => { setDraft({ ...draft, sort: e.target.value === '' ? undefined : e.target.valueAsNumber }); onEditState('dirty'); }} />
        </label>
        <label className="anniversary-contact">
          <input type="checkbox" checked={draft.archived === true} onChange={(e) => { setDraft({ ...draft, archived: e.target.checked }); onEditState('dirty'); }} /> 停用（保留既有資料）
        </label>
      </fieldset>
      {error && <p className="msg warn" role="alert">{error}</p>}
      <div className="sticky-form-actions">
        <button type="submit" className="primary" disabled={busy}>{busy ? '儲存中⋯⋯' : '儲存'}</button>
        <button type="button" disabled={busy} onClick={() => { if (canLeave()) close(); }}>取消</button>
      </div>
    </form> : snap[kind].length ? <ul className="person-records">{snap[kind].map((entry) => <li key={entry.id} className="person-head">
      <span>{entry.name}{entry.archived && '（停用）'}</span>
      <button type="button" onClick={() => { setOriginal(entry); setDraft(entry); }}>編輯</button>
    </li>)}</ul> : <p className="muted">清單目前是空的。可在編輯人物時新增。</p>}
  </section>;
}
