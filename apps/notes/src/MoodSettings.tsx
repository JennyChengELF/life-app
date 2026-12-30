import { useState, type FormEvent } from 'react';
import { MOOD_KINDS, newId, type MoodDraft, type MoodKind, type NoteMood } from '@life/db';
import { Icon } from '@life/ui/icon';
import type { NotesApi } from './useNotes';

export function MoodSettings({ api, moods, leave, onDirty, onBack }: {
  api: NotesApi; moods: NoteMood[]; leave: () => boolean; onDirty: (dirty: boolean) => void; onBack: () => void;
}) {
  const [draft, setDraft] = useState<MoodDraft | null>(null);
  const [original, setOriginal] = useState<NoteMood | null>(null);
  const change = (next: MoodDraft) => { setDraft(next); onDirty(true); };
  const close = () => { setDraft(null); setOriginal(null); onDirty(false); };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (draft && await api.save(() => api.store.saveMood(draft, original), '已儲存情緒')) close();
  };
  const move = (kind: MoodKind, index: number, step: number) => {
    const ids = moods.filter((mood) => mood.kind === kind).map((mood) => mood.id);
    [ids[index], ids[index + step]] = [ids[index + step], ids[index]];
    void api.save(() => api.store.sortMoods(ids), '已調整順序');
  };

  if (draft) return <form className="card" onSubmit={(event) => void submit(event)}>
    <h2>{original ? `編輯「${original.name}」` : '新增情緒'}</h2>
    <fieldset className="mood-form" disabled={api.busy}>
      <label className="field">名稱<input required maxLength={20} value={draft.name} onChange={(event) => change({ ...draft, name: event.target.value })} /></label>
      <span className="mood-title">分類</span>
      <div className="choice">{MOOD_KINDS.map(({ key, label }) => <button key={key} type="button"
        className={draft.kind === key ? 'active' : ''} aria-pressed={draft.kind === key} onClick={() => change({ ...draft, kind: key })}>{label}</button>)}</div>
      {original && <>
        <label className="mood-archive"><input type="checkbox" checked={draft.archived}
          onChange={(event) => change({ ...draft, archived: event.target.checked })} /> 停用（新增時不再出現，舊紀錄照常顯示）</label>
        <p className="field-help">改名或改分類後，舊紀錄和過去的月曆色條會一起改。</p>
      </>}
    </fieldset>
    <div className="sticky-form-actions">
      <button type="submit" className="primary" disabled={api.busy || !draft.name.trim()}>儲存</button>
      <button type="button" disabled={api.busy} onClick={() => { if (leave()) close(); }}>取消</button>
    </div>
  </form>;

  return <section className="card notes-stack">
    <div><button type="button" className="link" onClick={onBack}>‹ 返回更多</button></div>
    <h2>情緒設定</h2>
    {MOOD_KINDS.map(({ key, label }) => {
      const rows = moods.filter((mood) => mood.kind === key);
      return <section key={key}>
        <div className="notes-row"><h3 className={`mood-heading mood-${key}`}>{label}</h3>
          <button type="button" className="link" onClick={() => setDraft({ id: newId(), name: '', kind: key, archived: false })}>＋ 新增</button></div>
        <ul className="notes-list">{rows.map((mood, index) => <li key={mood.id} className="mood-setting">
          <span className={mood.archived ? 'muted' : ''}>{mood.name}{mood.archived && '（已停用）'}</span>
          <button type="button" className="icon-btn" disabled={api.busy || !index} aria-label={`${mood.name}上移`} onClick={() => move(key, index, -1)}><Icon name="up" /></button>
          <button type="button" className="icon-btn" disabled={api.busy || index === rows.length - 1} aria-label={`${mood.name}下移`} onClick={() => move(key, index, 1)}><Icon name="down" /></button>
          <button type="button" disabled={api.busy} aria-label={`編輯${mood.name}`} onClick={() => { setOriginal(mood); setDraft(mood); }}>編輯</button>
        </li>)}</ul>
        {!rows.length && <p className="muted">這個分類目前沒有情緒。</p>}
      </section>;
    })}
  </section>;
}
