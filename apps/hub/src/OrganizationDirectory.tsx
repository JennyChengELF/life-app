import { useCallback, useEffect, useRef, useState } from 'react';
import { accountBalance, blankOrganization, editHash, fmtMoney, noteTitle, ORG_KINDS, txnCurrency, txnMyNet, txnTitle,
  type BujoSchedule, type BujoTask, type InvestAsset, type LifeNote, type OrganizationDetails } from '@life/db';
import type { EditState } from './HubMore';
import type { useHub } from './useHub';

type Hub = ReturnType<typeof useHub>;
export type OrganizationRecordHref = (app: 'money' | 'calendar' | 'bujo' | 'health' | 'invest' | 'notes', hash: string, date?: string) => string;
const tabs = ['資料表', '相關帳務', '相關行程', '相關帳戶', '相關待辦', '相關健檢', '相關投資', '相關隨記'] as const;
type Tab = typeof tabs[number];
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

export function OrganizationDirectory({ hub, canLeave, onEditState, recordHref }: {
  hub: Hub; canLeave: () => boolean; onEditState: (state: EditState) => void; recordHref: OrganizationRecordHref;
}) {
  const [list, setList] = useState<OrganizationDetails[] | null>(null);
  const [id, setId] = useState('');
  const [tab, setTab] = useState<Tab>('資料表');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [draft, setDraft] = useState<OrganizationDetails | null>(null);
  const original = useRef<OrganizationDetails | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const version = useRef(0);
  const { loadOrganizations } = hub;
  const reload = useCallback(async () => {
    const request = ++version.current;
    setError('');
    try {
      const data = await loadOrganizations();
      if (request === version.current) setList(data);
    } catch (cause) {
      if (request === version.current) setError(errorText(cause));
    }
  }, [loadOrganizations]);
  useEffect(() => { void reload(); return () => { version.current++; }; }, [reload, hub.hubSnap?.loadedAt]);

  const open = (nextId: string) => { setId(nextId); setTab('資料表'); };
  const start = (entry: OrganizationDetails | null) => {
    original.current = entry;
    setDraft(entry ? { ...entry, name: entry.renameTo || entry.name } : blankOrganization());
    setSaveError('');
  };
  const closeEditor = () => { setDraft(null); onEditState('clean'); };
  const save = async () => {
    if (!draft || pending.current) return;
    pending.current = true;
    setBusy(true);
    setSaveError('');
    onEditState('saving');
    try {
      const saved = await hub.saveOrganization(draft, original.current);
      await reload();
      open(saved);
      closeEditor();
    } catch (cause) {
      setSaveError(errorText(cause));
      onEditState('dirty');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  if (draft) return <OrganizationEditor draft={draft} busy={busy} error={saveError}
    change={(next) => { setDraft(next); onEditState('dirty'); setSaveError(''); }} save={() => void save()}
    cancel={() => { if (canLeave()) closeEditor(); }} />;

  const errorBox = error && <p className="msg warn" role="alert">{error} <button type="button" onClick={() => void reload()}>重試</button></p>;
  if (!list) return errorBox || <p className="muted" role="status">讀取店家／機構中⋯⋯</p>;
  const selected = list.find((entry) => entry.id === id);
  if (selected) return <section className="person-detail">
    {errorBox}
    <div className="person-head"><button type="button" className="link" onClick={() => open('')}>‹ 返回店家／機構清單</button>
      <button type="button" onClick={() => start(selected)}>編輯</button></div>
    <h3>{selected.name}</h3><p>{selected.kind || '未分類'} ・ {selected.archived ? '停用' : '使用中'}{selected.foreign && ' ・ 國外'}</p>
    {selected.renameTo && <p className="msg warn">改名為「{selected.renameTo}」尚未同步完成，請進入編輯後重新儲存。</p>}
    <nav className="person-tabs" aria-label="店家資料分類">{tabs.map((item) => <button type="button" key={item} aria-pressed={item === tab} onClick={() => setTab(item)}>{item}</button>)}</nav>
    {tab === '資料表' ? <OrganizationInfo entry={selected} /> : <OrganizationRelated entry={selected} tab={tab} hub={hub} recordHref={recordHref} />}
  </section>;

  const needle = query.trim().toLocaleLowerCase();
  const filtered = list.filter((entry) => (!kind || (kind === 'uncategorized' ? !entry.kind : entry.kind === kind)) &&
    (!needle || [entry.name, entry.address, entry.phone].some((value) => value.toLocaleLowerCase().includes(needle))));
  const kinds = [...new Set([...ORG_KINDS, ...list.flatMap((entry) => entry.kind ? [entry.kind] : [])])];
  return <>
    {errorBox}
    <div className="person-search">
      <label className="field">類別<select value={kind} onChange={(event) => setKind(event.target.value)}><option value="">全部類別</option><option value="uncategorized">未分類</option>{kinds.map((value) => <option key={value}>{value}</option>)}</select></label>
      <label className="field">搜尋<input type="search" placeholder="名稱、地址、電話" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <button type="button" className="primary" onClick={() => start(null)}>新增店家／機構</button>
    </div>
    {filtered.length ? <table className="hub-people-table" aria-label="店家／機構清單">
      <thead><tr><th scope="col">名稱</th><th scope="col">類別</th><th scope="col">狀態</th><th scope="col">操作</th></tr></thead>
      <tbody>{filtered.map((entry) => <tr key={entry.id}><td>{entry.name}{entry.foreign && <small className="muted"> ・ 國外</small>}</td><td>{entry.kind || '—'}</td>
        <td>{entry.renameTo ? '改名待同步' : entry.archived ? '停用' : '使用中'}</td><td><button type="button" aria-label={`查看 ${entry.name}`} onClick={() => open(entry.id)}>查看</button></td></tr>)}</tbody>
    </table> : <p className="muted">{list.length ? '沒有符合條件的店家／機構。' : '目前沒有店家／機構。'}</p>}
  </>;
}

function OrganizationEditor({ draft, busy, error, change, save, cancel }: {
  draft: OrganizationDetails; busy: boolean; error: string; change: (next: OrganizationDetails) => void; save: () => void; cancel: () => void;
}) {
  const kinds = [...new Set([...ORG_KINDS, ...(draft.kind ? [draft.kind] : [])])];
  const fields = [['address', '地址'], ['phone', '電話'], ['website', '網站']] as const;
  return <form onSubmit={(event) => { event.preventDefault(); save(); }}>
    <h3>{draft.id ? '編輯店家／機構' : '新增店家／機構'}</h3>
    {draft.renameTo && <p className="msg warn">儲存後將繼續同步未完成的改名。</p>}
    <fieldset className="person-section" disabled={busy}>
      <div className="person-fields-grid">
        <label className="field">名稱<input required value={draft.name} readOnly={!!draft.renameTo} onChange={(event) => change({ ...draft, name: event.target.value })} /></label>
        <label className="field">類別<select value={draft.kind ?? ''} onChange={(event) => change({ ...draft, kind: event.target.value || null })}><option value="">未分類</option>{kinds.map((kind) => <option key={kind}>{kind}</option>)}</select></label>
        {fields.map(([key, label]) => <label className="field" key={key}>{label}（選填）<input type={key === 'phone' ? 'tel' : 'text'} value={draft[key]} onChange={(event) => change({ ...draft, [key]: event.target.value })} /></label>)}
        <label className="field">狀態<select value={draft.archived ? 'archived' : 'active'} onChange={(event) => change({ ...draft, archived: event.target.value === 'archived' })}><option value="active">使用中</option><option value="archived">停用</option></select></label>
      </div>
      <label className="field"><input type="checkbox" checked={draft.foreign} onChange={(event) => change({ ...draft, foreign: event.target.checked })} /> 國外店家／機構</label>
      <label className="field">備註<textarea value={draft.note} onChange={(event) => change({ ...draft, note: event.target.value })} /></label>
    </fieldset>
    {error && <p className="msg warn" role="alert">{error}</p>}
    <div className="sticky-form-actions"><button className="primary" type="submit" disabled={busy || !draft.name.trim()}>{busy ? '儲存中⋯⋯' : '儲存'}</button><button type="button" disabled={busy} onClick={cancel}>取消</button></div>
  </form>;
}

function OrganizationInfo({ entry }: { entry: OrganizationDetails }) {
  const website = /^https?:\/\//i.test(entry.website) ? <a href={entry.website} target="_blank" rel="noreferrer">{entry.website}</a> : entry.website;
  return <dl className="person-info">
    <div><dt>名稱</dt><dd>{entry.name}</dd></div><div><dt>類別</dt><dd>{entry.kind || '—'}</dd></div>
    <div><dt>國外</dt><dd>{entry.foreign ? '是' : '否'}</dd></div><div><dt>狀態</dt><dd>{entry.archived ? '停用' : '使用中'}</dd></div>
    <div><dt>地址</dt><dd>{entry.address || '—'}</dd></div><div><dt>電話</dt><dd>{entry.phone || '—'}</dd></div>
    <div><dt>網站</dt><dd>{website || '—'}</dd></div><div><dt>備註</dt><dd>{entry.note || '—'}</dd></div>
  </dl>;
}

interface RelatedRecord { key: string; title: string; href: string; detail: string; extra?: string }

function OrganizationRelated({ entry, tab, hub, recordHref }: { entry: OrganizationDetails; tab: Exclude<Tab, '資料表'>; hub: Hub; recordHref: OrganizationRecordHref }) {
  const [tasks, setTasks] = useState<{ tasks: BujoTask[]; schedules: BujoSchedule[] } | null>(null);
  const [notes, setNotes] = useState<LifeNote[] | null>(null);
  const [assets, setAssets] = useState<InvestAsset[] | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const { loadOrganizationTasks, loadOrganizationAssets, loadOrganizationNotes } = hub;
  useEffect(() => {
    let current = true;
    setError('');
    const failed = (cause: unknown) => { if (current) setError(errorText(cause)); };
    if (tab === '相關待辦') void loadOrganizationTasks().then((result) => { if (current) setTasks(result); }, failed);
    if (tab === '相關投資') void loadOrganizationAssets().then((result) => { if (current) setAssets(result); }, failed);
    if (tab === '相關隨記') void loadOrganizationNotes().then((result) => { if (current) setNotes(result); }, failed);
    return () => { current = false; };
  }, [tab, loadOrganizationTasks, loadOrganizationAssets, loadOrganizationNotes, hub.hubSnap?.loadedAt, retry]);
  if (error) return <p className="msg warn" role="alert">{error} <button type="button" onClick={() => setRetry((value) => value + 1)}>重試</button></p>;
  const matches = (value: string | null | undefined) => value === entry.name || !!entry.renameTo && value === entry.renameTo;
  let rows: RelatedRecord[] = [];
  if (tab === '相關帳務' && hub.moneySnap) {
    const { txns, accounts } = hub.moneySnap;
    rows = txns.filter((txn) => matches(txn.store)).sort((a, b) => b.date.localeCompare(a.date) || b.time - a.time).map((txn) => {
      const net = txnMyNet(txn);
      const amount = txn.amount ?? Math.abs(net.expense - net.income);
      return { key: txn.id, title: txnTitle(txn), href: recordHref('money', editHash({ app: 'money', kind: 'money', id: txn.id }), txn.date),
        detail: `${txn.date} ・ ${txn.direction === '出' ? '支出' : txn.direction === '入' ? '收入' : txn.direction === '轉帳' ? '轉帳' : net.expense >= net.income ? '支出' : '收入'} ${fmtMoney(amount, txnCurrency(txn, accounts))}`,
        extra: [txn.branch, txn.note].filter(Boolean).join(' ・ ') };
    });
  } else if (tab === '相關行程' && hub.calendarSnap) {
    rows = [...hub.calendarSnap.events, ...hub.calendarSnap.recurrenceMasters].filter((event) => matches(event.startPlace) || matches(event.endPlace))
      .sort((a, b) => b.startDate.localeCompare(a.startDate)).map((event) => ({ key: event.id, title: event.title,
        href: recordHref('calendar', `#event/${encodeURIComponent(event.id)}`, event.startDate), detail: `${event.startDate}${event.endDate !== event.startDate ? ` ～ ${event.endDate}` : ''}${event.recurrence ? ' ・ 重複行程' : ''}${event.status === 'cancelled' ? ' ・ 已取消' : ''}`,
        extra: [event.startPlace, event.endPlace].filter(Boolean).join(' → ') }));
  } else if (tab === '相關帳戶' && hub.moneySnap) {
    const { accounts, txns } = hub.moneySnap;
    rows = accounts.filter((account) => matches(account.org)).map((account) => ({ key: account.id, title: account.name,
      href: recordHref('money', `#account/${encodeURIComponent(account.id)}`), detail: `${account.type} ・ ${account.currency}${account.archived ? ' ・ 停用' : ''}`, extra: fmtMoney(accountBalance(account, txns), account.currency) }));
  } else if (tab === '相關待辦' && tasks) {
    rows = [...tasks.tasks.filter((task) => task.organizationId === entry.id).sort((a, b) => b.dueDate.localeCompare(a.dueDate)).map((task) => ({
      key: task.id, title: task.title, href: recordHref('bujo', `#task/${encodeURIComponent(task.id)}`, task.completedDate || task.startDate), detail: `${task.startDate} ～ ${task.dueDate} ・ ${task.completedDate ? '已完成' : '未完成'}`,
    })), ...tasks.schedules.filter((schedule) => schedule.organizationId === entry.id).map((schedule) => ({ key: schedule.id, title: schedule.title,
      href: recordHref('bujo', `#schedule/${encodeURIComponent(schedule.id)}`), detail: `每週${'日一二三四五六'[schedule.weekday]} ${schedule.time} ・ ${schedule.stopped ? '已停用' : '週期待辦'}` }))];
  } else if (tab === '相關健檢' && hub.healthSnap) {
    rows = hub.healthSnap.labReports.filter((report) => matches(report.place)).sort((a, b) => b.date.localeCompare(a.date)).map((report) => ({
      key: report.id, title: report.kind, href: recordHref('health', editHash({ app: 'health', kind: 'lab', id: report.id }), report.date), detail: report.date, extra: report.note ?? '' }));
  } else if (tab === '相關投資' && assets) {
    rows = assets.filter((asset) => asset.kind !== 'policy' && matches(asset.account)).sort((a, b) => a.symbol.localeCompare(b.symbol, 'zh-Hant')).map((asset) => ({
      key: asset.id, title: `${asset.symbol} ${asset.name}`, href: recordHref('invest', `#asset/${encodeURIComponent(asset.id)}`), detail: `${asset.kind === 'stock' ? '股票' : asset.kind === 'fund' ? '基金' : '類型待補'} ・ ${asset.currency}` }));
  } else if (tab === '相關隨記' && notes) {
    rows = notes.filter((note) => note.placeIds.includes(entry.id)).map((note) => ({ key: note.id, title: noteTitle(note),
      href: recordHref('notes', `#note/${encodeURIComponent(note.id)}`, note.date), detail: [note.date, note.time].filter(Boolean).join(' '), extra: note.details }));
  } else return <p className="muted" role="status">{tab === '相關行程' && hub.calendarError ? '行事曆載入失敗，請重新整理。' : '讀取相關資料中⋯⋯'}</p>;
  return rows.length ? <ul className="person-records">{rows.map((row) => <li key={row.key}>
    <a href={row.href}>{row.title}</a><small>{row.detail}</small>{row.extra && <small>{row.extra}</small>}
  </li>)}</ul> : <p className="muted">目前沒有{tab}。</p>;
}
