import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  editHash, fmtMoney, formatLunarAnniversary, newId, PERSON_ANNIVERSARY_FIELDS, personDirectoryDraft, personRelatedCalendar, personRelatedMoney,
  noteTitle, type LifeNote, type PersonDirectoryDraft, type PersonDirectorySnapshot, type PersonMoneyRow, type PersonRelationEndpoint,
} from '@life/db';
import { COMMON_CURRENCIES, CurrencySelect } from '@life/ui/currency-select';
import { PersonEditor } from './PersonEditor';
import { PersonChoices } from './PersonChoices';
import type { EditState } from './HubMore';
import type { useHub } from './useHub';

type Hub = ReturnType<typeof useHub>;
export type PersonRecordHref = (app: 'calendar' | 'money' | 'notes', hash: string, date?: string) => string;
const tabs = ['資料表', '人物關係', '相關行程', '相關帳務', '借貸狀況', '相關隨記'] as const;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

export function PersonDirectory({ hub, canLeave, onEditState, recordHref }: {
  hub: Hub;
  canLeave: () => boolean;
  onEditState: (state: EditState) => void;
  recordHref: PersonRecordHref;
}) {
  const [snap, setSnap] = useState<PersonDirectorySnapshot | null>(null);
  const [personId, setPersonId] = useState('');
  const [tab, setTab] = useState<typeof tabs[number]>('資料表');
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const [manage, setManage] = useState(false);
  const [draft, setDraft] = useState<PersonDirectoryDraft | null>(null);
  const original = useRef<PersonDirectoryDraft | null>(null);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const request = useRef(0);
  const { loadPeople } = hub;
  const reload = useCallback(async () => {
    const version = ++request.current;
    setLoadError('');
    try {
      const next = await loadPeople();
      if (version === request.current) setSnap(next);
    } catch (e) {
      if (version === request.current) setLoadError(errorText(e));
    }
  }, [loadPeople]);
  useEffect(() => {
    void reload();
    return () => { request.current++; };
  }, [reload, hub.hubSnap?.loadedAt]);

  const open = (id: string) => { setPersonId(id); setTab('資料表'); };
  const start = (id?: string) => {
    if (!snap) return;
    const next = personDirectoryDraft(snap, id ?? newId());
    original.current = id ? next : null;
    setDraft(next);
    setSaveError('');
  };
  const closeEditor = () => {
    setDraft(null);
    onEditState('clean');
  };
  const save = async () => {
    if (!draft || pending.current) return;
    pending.current = true;
    setBusy(true);
    setSaveError('');
    onEditState('saving');
    try {
      await hub.savePerson(draft, original.current);
      await reload();
      open(draft.id);
      closeEditor();
    } catch (e) {
      setSaveError(errorText(e));
      onEditState('dirty');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  if (draft && snap) return <PersonEditor draft={draft} snap={snap} busy={busy} saveError={saveError || null}
    onChange={(next) => { setDraft(next); onEditState('dirty'); setSaveError(''); }}
    onSubmit={() => void save()} onCancel={() => { if (canLeave()) closeEditor(); }} />;

  const error = loadError && <div className="msg warn" role="alert">{loadError} <button type="button" onClick={() => void reload()}>重試</button></div>;
  if (!snap) return error || <p className="muted" role="status">讀取人物中⋯⋯</p>;
  if (manage) return <>{error}<PersonChoices snap={snap} save={hub.updatePersonChoice} reload={reload}
    onEditState={onEditState} canLeave={canLeave} onBack={() => setManage(false)} /></>;
  const selected = snap.people.find((p) => p.id === personId);
  if (selected) {
    const person = personDirectoryDraft(snap, selected.id);
    return <section className="person-detail">
      {error}
      <div className="person-head">
        <button type="button" className="link" onClick={() => open('')}>‹ 返回人物清單</button>
        <button type="button" onClick={() => start(person.id)}>編輯</button>
      </div>
      <h3>{person.nickname}</h3>
      <p>{person.fullName && <>{person.fullName} ・ </>}{person.archived ? '停用' : '使用中'}</p>
      <div className="chips">{person.groups.map((g) => <span key={g.id} className="chip">{g.name}</span>)}</div>
      <nav className="person-tabs" aria-label="人物資料分類">
        {tabs.map((item) => <button type="button" key={item} aria-pressed={tab === item} onClick={() => setTab(item)}>{item}</button>)}
      </nav>
      {tab === '資料表' && <PersonInfo person={person} />}
      {tab === '人物關係' && (person.relations.length ? <ul className="person-records">{person.relations.map((relation) => {
        const name = (endpoint: PersonRelationEndpoint) => {
          const related = snap.people.find((p) => p.id === endpoint.id);
          if (!related || related.id === person.id) return related?.nickname || endpoint.name || '找不到的人物';
          return <button type="button" className="link" onClick={() => open(related.id)}>{related.nickname}</button>;
        };
        return <li key={relation.id}>{name(relation.a)}是{name(relation.b)}的{relation.type.name}</li>;
      })}</ul> : <p className="muted">目前沒有記錄人物關係。</p>)}
      {tab === '相關行程' && <RelatedCalendar hub={hub} id={person.id} recordHref={recordHref} />}
      {tab === '相關隨記' && <RelatedNotes key={person.id} load={hub.loadPersonNotes} personId={person.id}
        people={snap.people} recordHref={recordHref} />}
      {(tab === '相關帳務' || tab === '借貸狀況') && <RelatedMoney key={person.id} hub={hub} nickname={person.nickname}
        balancesOnly={tab === '借貸狀況'} recordHref={recordHref} />}
    </section>;
  }
  const needle = query.trim().toLocaleLowerCase();
  const results = snap.people.filter((p) => (!needle || [p.nickname, p.fullName].some((n) => n.toLocaleLowerCase().includes(needle)))
    && (!group || (group === 'ungrouped' ? !snap.members.some((m) => m.personId === p.id)
      : snap.members.some((m) => m.personId === p.id && m.group.id === group))));
  return <>
    {error}
    <div className="person-search">
      <label className="field">群組<select value={group} onChange={(e) => setGroup(e.target.value)}>
        <option value="">全部群組</option><option value="ungrouped">未分組</option>
        {snap.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
      </select></label>
      <label className="field">姓名或暱稱<input type="search" placeholder="輸入姓名或暱稱" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      <button type="button" className="primary" onClick={() => start()}>新增人物</button>
    </div>
    <button type="button" className="link" onClick={() => setManage(true)}>管理群組、資訊項目與關係稱呼</button>
    {results.length ? <table className="hub-people-table" aria-label="共用人物">
      <thead><tr><th scope="col">暱稱</th><th scope="col">姓名</th><th scope="col">狀態</th><th scope="col">操作</th></tr></thead>
      <tbody>{results.map((person) => <tr key={person.id}>
        <td>{person.nickname}</td><td>{person.fullName || '—'}</td><td>{person.archived ? '停用' : '使用中'}</td>
        <td><button type="button" aria-label={`查看 ${person.nickname}`} onClick={() => open(person.id)}>查看</button></td>
      </tr>)}</tbody>
    </table> : <p className="muted" role="status">{snap.people.length ? '沒有符合條件的人物。' : '共用人物清單目前是空的。'}</p>}
  </>;
}

function PersonInfo({ person }: { person: PersonDirectoryDraft }) {
  const dates = PERSON_ANNIVERSARY_FIELDS.filter(([field]) => person.anniversaries.dates[field]);
  return <>
    {person.note && <p className="person-note">{person.note}</p>}
    {person.info.length ? <dl className="person-info">{person.info.map(({ item, content }) =>
      <div key={item.id}><dt>{item.name}</dt><dd>{content}</dd></div>)}</dl> : <p className="muted">目前沒有自訂資訊。</p>}
    {(dates.length > 0 || person.anniversaries.metDate || person.anniversaries.noLongerInContact) && <section>
      <h4>紀念日</h4>
      <dl className="person-info">
        {person.anniversaries.metDate && <div><dt>認識日期</dt><dd>{person.anniversaries.metDate}</dd></div>}
        {dates.map(([field, label]) =>
        <div key={field}><dt>{label}</dt><dd>{field.startsWith('lunar')
          ? formatLunarAnniversary(person.anniversaries.dates[field]) : person.anniversaries.dates[field]}</dd></div>)}</dl>
      {person.anniversaries.noLongerInContact && <p className="muted">不再聯繫，行事曆已隱藏此人的紀念日。</p>}
    </section>}
  </>;
}

function RelatedCalendar({ hub, id, recordHref }: { hub: Hub; id: string; recordHref: PersonRecordHref }) {
  if (!hub.calendarSnap) return <p className="muted">{hub.calendarError ? '行事曆載入失敗，請重新整理。' : '讀取行事曆中⋯⋯'}</p>;
  const events = personRelatedCalendar(hub.calendarSnap, id);
  if (!events.length) return <p className="muted">目前沒有相關行程。</p>;
  // （2026-12-30 使用者決定：相關行程以日期、行程兩欄表格呈現。）
  return <table className="hub-people-table person-calendar-table" aria-label="相關行程">
    <thead><tr><th scope="col">日期</th><th scope="col">行程</th></tr></thead>
    <tbody>{events.map((event) => <tr key={event.id}>
      <td><span>{event.startDate}</span>{event.endDate !== event.startDate && <> ～ <span>{event.endDate}</span></>}</td>
      <td><a href={recordHref('calendar', `#event/${encodeURIComponent(event.id)}`, event.startDate)}>{event.title}</a>
        {event.recurrence && !event.isRecurrenceInstance && <small>重複行程</small>}
        {event.status === 'cancelled' && <small>已取消</small>}
      </td>
    </tr>)}</tbody>
  </table>;
}

function RelatedNotes({ load, personId, people, recordHref }: {
  load: Hub['loadPersonNotes']; personId: string; people: PersonDirectorySnapshot['people']; recordHref: PersonRecordHref;
}) {
  const [notes, setNotes] = useState<LifeNote[] | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    void load(personId).then((result) => { if (current) setNotes(result); },
      (cause) => { if (current) setError(errorText(cause)); });
    return () => { current = false; };
  }, [load, personId, retry]);
  if (error) return <div className="msg warn" role="alert">{error} <button type="button" onClick={() => {
    setError('');
    setRetry(retry + 1);
  }}>重試</button></div>;
  if (!notes) return <p className="muted" role="status">讀取相關隨記中⋯⋯</p>;
  if (!notes.length) return <p className="muted">目前沒有相關隨記。</p>;
  return <ul className="person-records">{notes.map((note) => <li key={note.id}>
    <a href={recordHref('notes', `#note/${encodeURIComponent(note.id)}`, note.date)}>{noteTitle(note)}</a>
    <small>{note.date}{note.peopleIds.length > 0 && ` ・ ${note.peopleIds.map((id) =>
      people.find((person) => person.id === id)?.nickname ?? '找不到的人物').join('、')}`}</small>
    {note.details && <small>{note.details}</small>}
  </li>)}</ul>;
}

function RelatedMoney({ hub, nickname, balancesOnly, recordHref }: { hub: Hub; nickname: string; balancesOnly: boolean; recordHref: PersonRecordHref }) {
  const [currency, setCurrency] = useState('TWD');
  const data = useMemo(() => hub.moneySnap && personRelatedMoney(hub.moneySnap, nickname, currency), [hub.moneySnap, nickname, currency]);
  if (!data || !hub.moneySnap) return <p className="muted">目前無法讀取記帳資料，請重新整理。</p>;
  const { transactions, balances, rows, net, missingRates, unassigned, quoteError } = data;
  const currencies = [...COMMON_CURRENCIES, ...hub.moneySnap.accounts.map((a) => a.currency),
    ...rows.map((row) => row.currency), ...transactions.flatMap((txn) => Object.values(txn.debtRates ?? {}).flatMap(Object.keys))];
  const currencyPicker = <CurrencySelect label="還款幣別" value={currency} currencies={currencies} onChange={setCurrency} />;
  const href = (row: PersonMoneyRow) => recordHref('money', editHash({ app: 'money', kind: 'money', id: row.txn.id }), row.txn.date);
  const balanceLabel = (amount: number) => amount > 0 ? `${nickname}應還我` : `我應還${nickname}`;
  // （2026-12-30 使用者決定：相關帳務明細無備註時，顯示交易總表備註。）
  const recordNote = (row: PersonMoneyRow) => row.line?.note?.trim() || row.txn.note?.trim();
  const title = (row: PersonMoneyRow) => row.txn.store || recordNote(row) || row.line?.kind || row.txn.direction || '記帳紀錄';
  if (balancesOnly) return <>
    {balances.length ? <ul className="person-records">{balances.map((balance) => <li key={balance.currency}>
      {balance.net > 0 ? `${nickname}欠我` : `我欠${nickname}`}　<b>{fmtMoney(Math.abs(balance.net), balance.currency)}</b>
    </li>)}</ul> : <p className="muted">各幣別目前無欠款淨額。</p>}
    <div className="person-money-currency">{currencyPicker}</div>
    {missingRates.length > 0 && <div className="msg warn" role="status">
      有 {missingRates.length} 筆欠款尚未設定約定匯率，請在記帳的還款表單補齊。
      <ul>{missingRates.map((row) => <li key={row.line!.id}><a href={href(row)}>{row.txn.date}・{title(row)}</a>　{fmtMoney(row.remaining!, row.currency)}</li>)}</ul>
    </div>}
    {unassigned.length > 0 && <div className="msg warn">有 {unassigned.length} 筆舊還款尚未指定欠款，請至相關帳務補上結清關係。
      {unassigned.some((row) => row.currency !== currency) && '有不同幣別的舊還款，補上後才能完整換算。'}</div>}
    {quoteError && <p className="msg warn">{quoteError}</p>}
    <div className="person-money-net" role="status">
      <span>相抵後應還金額（{currency}）</span>
      <strong>{net == null ? '待補齊資料' : net === 0 ? '雙方相抵，無須付款' : `${balanceLabel(net)} ${fmtMoney(Math.abs(net), currency)}`}</strong>
    </div>
  </>;
  if (!transactions.length) return <p className="muted">目前沒有相關帳務。</p>;
  return <>
    <div className="person-money-currency">{currencyPicker}</div>
    <div className="person-money-table-wrap" tabIndex={0} role="region" aria-label="相關帳務表格">
      <table className="hub-people-table person-money-table">
        <thead><tr>{['日期', '內容', '我欠他', '他欠我', '約定匯率', `換算金額（${currency}）`, '還款狀態'].map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{rows.map((row) => {
          const { txn, line, remaining, rate, converted, status } = row;
          const note = recordNote(row);
          const rowTitle = title(row);
          const debt = remaining != null;
          const amount = line && fmtMoney(line.amount, row.currency);
          const debtAmount = <>{amount}{status === '部分結清' && <small>剩餘 {fmtMoney(remaining!, row.currency)}</small>}</>;
          return <tr key={line?.id ?? txn.id}>
            <td>{txn.date}</td>
            <td><a href={href(row)}>{rowTitle}</a>
              {note && note !== rowTitle && <small>{note}</small>}
              {txn.paidBy === nickname && <small>{nickname}先付</small>}
              {!debt && line && <small>{line.kind}　{amount}</small>}
              {!line && txn.amount != null && <small>{fmtMoney(txn.amount, row.currency)}</small>}
            </td>
            <td>{line?.kind === '我欠他' ? debtAmount : '—'}</td>
            <td>{line?.kind === '他欠我' ? debtAmount : '—'}</td>
            <td>{rate != null ? rate : debt && (remaining ?? 0) > 0 ? <span className="person-money-warn">未設定</span> : '—'}</td>
            <td>{converted != null ? fmtMoney(converted, currency) : '—'}</td>
            <td><span className={status === '未結清' || status === '部分結清' || status === '尚未指定' ? 'person-money-warn' : status === '已結清' || status === '已指定' ? 'person-money-settled' : ''}>{status ?? '—'}</span></td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </>;
}
