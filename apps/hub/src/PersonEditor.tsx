import { PERSON_ANNIVERSARY_FIELDS, newId, type PersonAnniversarySettings, type PersonDirectoryChoice, type PersonDirectoryDraft, type PersonDirectoryRelation, type PersonDirectorySnapshot } from '@life/db';
import { OrganizationPicker } from '@life/ui/organization-picker';
import { PeopleFields } from '@life/ui/people-fields';

const emptyChoice: PersonDirectoryChoice = { id: '', name: '' };
const emptyPerson = { id: '', name: '' };

function choiceList(saved: PersonDirectoryChoice[], pending: PersonDirectoryChoice[]) {
  const choices = new Map(saved.map((choice) => [choice.name, choice]));
  for (const choice of pending) if (choice.name && !choices.has(choice.name)) choices.set(choice.name, choice);
  return [...choices.values()];
}

function ChoiceField({ label, value, choices, onChange, eligible }: {
  label: string;
  value?: PersonDirectoryChoice;
  choices: PersonDirectoryChoice[];
  onChange: (choice: PersonDirectoryChoice) => void;
  eligible?: (choice: PersonDirectoryChoice) => boolean;
}) {
  // （2026-12-10 使用者決定：比照記帳的店家欄位搜尋、選用及新增，隨人物一起儲存。）
  return <OrganizationPicker label={label} value={value?.name || null} organizations={choices}
    eligible={eligible} onSelect={(choice) => onChange(choice ?? emptyChoice)}
    onCreate={(name) => { onChange({ id: '', name }); return true; }} />;
}

export function PersonEditor({ draft, snap, busy, saveError, onChange, onSubmit, onCancel }: {
  draft: PersonDirectoryDraft;
  snap: PersonDirectorySnapshot;
  busy: boolean;
  saveError: string | null;
  onChange: (draft: PersonDirectoryDraft) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  function set<K extends keyof PersonDirectoryDraft>(key: K, value: PersonDirectoryDraft[K]) {
    onChange({ ...draft, [key]: value });
  }
  const self = { id: draft.id, name: '' };
  const others = snap.people.filter((p) => p.id !== draft.id);
  const types = choiceList(snap.relationTypes, draft.relations.map((r) => r.type));
  const items = choiceList(snap.items, draft.info.map((i) => i.item));
  return <form className="person-edit" onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
    <h3>{snap.people.some((p) => p.id === draft.id) ? '編輯人物' : '新增人物'}</h3>
    <fieldset className="person-section" disabled={busy}>
      <legend>基本資料</legend>
      <div className="person-fields-grid">
        <label className="field">暱稱<input required value={draft.nickname} onChange={(e) => set('nickname', e.target.value)} /></label>
        <label className="field">姓名<input value={draft.fullName} onChange={(e) => set('fullName', e.target.value)} /></label>
      </div>
      <label className="field">備註<textarea value={draft.note} onChange={(e) => set('note', e.target.value)} /></label>
      <label className="anniversary-contact"><input type="checkbox" checked={draft.archived} onChange={(e) => set('archived', e.target.checked)} /> 停用人物</label>
      <div className="chips">
        {draft.groups.map((group) => <button key={group.name} type="button" className="chip active"
          aria-label={`移除群組 ${group.name}`} onClick={() => set('groups', draft.groups.filter((g) => g !== group))}>{group.name} ×</button>)}
      </div>
      <ChoiceField label="加入群組" choices={choiceList(snap.groups, draft.groups)}
        eligible={(choice) => !draft.groups.some((group) => group.name === choice.name)}
        onChange={(choice) => { if (choice.name) set('groups', [...draft.groups, choice]); }} />
    </fieldset>
    <fieldset className="person-section" disabled={busy}>
      <legend>人物資訊</legend>
      {draft.info.map((entry, index) => {
        const update = (next: typeof entry) => set('info', draft.info.map((r, i) => i === index ? next : r));
        return <div className="person-edit-entry" key={index}>
          <ChoiceField label="資訊項目" value={entry.item} choices={items}
            eligible={(choice) => !draft.info.some((r, i) => i !== index && r.item.name === choice.name)}
            onChange={(item) => update({ ...entry, item })} />
          <label className="field">內容<textarea value={entry.content} onChange={(e) => update({ ...entry, content: e.target.value })} /></label>
          <button className="link" type="button" onClick={() => set('info', draft.info.filter((_, i) => i !== index))}>移除這項資訊</button>
        </div>;
      })}
      <button type="button" onClick={() => set('info', [...draft.info, { item: emptyChoice, content: '' }])}>＋ 新增資訊</button>
    </fieldset>
    <fieldset className="person-section" disabled={busy}>
      <legend>人物關係</legend>
      {draft.relations.map((relation) => {
        const ownFirst = relation.a.id === draft.id;
        const other = ownFirst ? relation.b : relation.a;
        const update = (next: PersonDirectoryRelation) => set('relations', draft.relations.map((r) => r.id === relation.id ? next : r));
        const updateOther = (next: typeof other) => update({ ...relation, [ownFirst ? 'b' : 'a']: next });
        const selfName = draft.nickname.trim() || '這個人';
        const otherName = others.find((p) => p.id === other.id)?.nickname || other.name.trim() || '對方';
        return <div className="person-edit-entry" key={relation.id}>
          <label className="field">人物順序
            <select value={ownFirst ? 'self' : 'other'} onChange={(e) => {
              if ((e.target.value === 'self') !== ownFirst) update({ ...relation, a: relation.b, b: relation.a });
            }}>
              <option value="self">{selfName}是對方的…</option>
              <option value="other">對方是{selfName}的…</option>
            </select>
          </label>
          <PeopleFields label="連結對方的人物資料" busy={busy} single people={others}
            selected={other.id ? [other.id] : []} onChange={([id]) => updateOther({ id: id ?? '', name: id ? '' : otherName === '對方' ? '' : otherName })} />
          {!other.id && <label className="field">對方名字（也可日後補連結）
            <input value={other.name} onChange={(e) => updateOther({ id: '', name: e.target.value })} />
          </label>}
          <ChoiceField label="關係稱呼" value={relation.type} choices={types} onChange={(type) => update({ ...relation, type })} />
          <p className="field-help">預覽：{ownFirst ? selfName : otherName}是{ownFirst ? otherName : selfName}的{relation.type.name || '…'}</p>
          <button type="button" className="link" onClick={() => set('relations', draft.relations.filter((r) => r.id !== relation.id))}>移除這段關係</button>
        </div>;
      })}
      <button type="button" onClick={() => set('relations', [...draft.relations, { id: newId(), a: self, b: emptyPerson, type: emptyChoice }])}>＋ 新增關係</button>
    </fieldset>
    <fieldset className="person-section" disabled={busy}>
      <legend>紀念日</legend>
      <AnniversaryFields settings={draft.anniversaries} change={(settings) => set('anniversaries', settings)} />
    </fieldset>
    <div className="sticky-form-actions person-edit-actions">
      {saveError && <p className="msg warn" role="alert">{saveError}</p>}
      <button type="submit" className="primary" disabled={busy}>{busy ? '儲存中⋯⋯' : '儲存人物'}</button>
      <button type="button" disabled={busy} onClick={onCancel}>取消</button>
    </div>
  </form>;
}

function AnniversaryFields({ settings, change }: {
  settings: PersonAnniversarySettings;
  change: (settings: PersonAnniversarySettings) => void;
}) {
  return <>
    <label className="field">認識日期（選填）
      <input value={settings.metDate} placeholder="西元年、年/月 或 年/月/日"
        onChange={(e) => change({ ...settings, metDate: e.target.value })} />
    </label>
    <p className="field-help">填了之後，行事曆從認識的那年、那月或那天起才顯示此人的生日和祭日。例如 2020、2020/5 或 2020/5/3；留空就全部顯示。</p>
    <p className="field-help">生日和祭日可只填月/日。農曆生日和祭日可填民國年（例如 民國80/12/29），也可填該農曆年的西元對應年份。</p>
    <div className="anniversary-fields">
      {PERSON_ANNIVERSARY_FIELDS.map(([field, label]) => {
        const leap = field === 'lunarBirthday' ? 'lunarBirthdayLeap' : field === 'lunarMemorial' ? 'lunarMemorialLeap' : null;
        return <div key={field}>
          <label className="field">{label}
            <input value={settings.dates[field]} placeholder={leap ? '月/日 或 民國80/12/29' : '月/日 或 西元年/月/日'}
              onChange={(e) => change({ ...settings, dates: { ...settings.dates, [field]: e.target.value } })} />
          </label>
          {leap && !!settings.dates[field].trim() && <label className="field">農曆月份
            <select value={settings[leap]} onChange={(e) => change({ ...settings, [leap]: e.target.value as PersonAnniversarySettings[typeof leap] })}>
              <option value="regular">普通月</option>
              <option value="fallback">閏月，沒有同名閏月時用普通月</option>
              <option value="only">只在同名閏月顯示</option>
            </select>
          </label>}
        </div>;
      })}
    </div>
    <label className="anniversary-contact">
      <input type="checkbox" checked={settings.noLongerInContact} onChange={(e) => change({ ...settings, noLongerInContact: e.target.checked })} /> 不再聯繫，隱藏此人的生日和祭日
    </label>
  </>;
}
