import { useEffect, useState } from 'react';
import { emptyExpiryDraft, expiryDateLabel, expiryDisplayName, expiryEndAction, expiryExtension, expiryGroups, expiryStatus, expiryBatchAmountLabel, expiryAmountLabel, roundMoney, lastName, parseDateText, todayKey,
  type ExpiryBatch, type ExpiryDraft, type ExpiryFilter, type ExpirySnapshot, type ExpiryStatus } from '@life/db';
import { AppSwitcher } from '@life/ui/app-switcher';
import { AppTabs, type AppTabItem } from '@life/ui/app-tabs';
import { GoogleConnectPrompt } from '@life/ui/google-connect-prompt';
import { Icon } from '@life/ui/icon';
import { WeekDateStrip } from '@life/ui/week-date-strip';
import { ExpiryDateFields, ExpiryEditor, KindField, TagField, pastMembership } from './ExpiryFields';
import { ExpirySettings, type ExpiryPanel } from './ExpirySettings';
import { useExpiry, type ExpiryApi } from './useExpiry';
import { MoneyLink, SourceDetails } from './MoneyLink';

type Tab = 'add' | 'list' | 'history' | 'more';
const tabs: AppTabItem<Tab>[] = [
  { key: 'add', label: '新增', icon: 'plus' }, { key: 'list', label: '清單', icon: 'clipboard' },
  { key: 'history', label: '歷史', icon: 'book' }, { key: 'more', label: '更多', icon: 'more' },
];
const filters: { key: ExpiryFilter; label: string }[] = [
  { key: 'all', label: '全部' }, { key: 'pending', label: '待補日期' }, { key: 'due', label: '即將到期' }, { key: 'recent', label: '最近新增' },
];
const statusLabels: Record<ExpiryStatus, string> = { pending: '待補日期', expired: '已過期', due: '即將到期', normal: '' };
const homeUrl = import.meta.env.DEV ? `${location.protocol}//${location.hostname}:5172/` : '../';
const initialDate = parseDateText(new URLSearchParams(location.search).get('date') ?? '') || todayKey();

function ExpiryList({ snapshot, api, history, open, finish, link, release }: { snapshot: ExpirySnapshot; api: ExpiryApi; history: boolean; open: (item: ExpiryBatch) => void; finish: (item: ExpiryBatch) => void; link?: (items: ExpiryBatch[]) => void; release?: (items: ExpiryBatch[]) => void }) {
  const [filter, setFilter] = useState<ExpiryFilter>('all');
  const [search, setSearch] = useState('');
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const groups = expiryGroups(snapshot, history, filter, search);
  const selectedItems = snapshot.batches.filter((item) => !item.endReason && selected.includes(item.id));
  const visibleIds = groups.flatMap((group) => group.items.map((item) => item.id));
  const visibleSelected = visibleIds.every((id) => selected.includes(id));
  const toggle = (id: string) => setSelected((old) => old.includes(id) ? old.filter((item) => item !== id) : [...old, id]);
  return <div className="expiry-stack">
    <section className="card expiry-list-tools">
      <div className="expiry-toolbar"><h2>{history ? '歷史' : '使用中'}</h2>
        {!history && <button type="button" onClick={() => { setSelecting(!selecting); setSelected([]); }}>{selecting ? '取消選取' : '選取'}</button>}
      </div>
      <input type="search" aria-label={history ? '搜尋歷史紀錄' : '搜尋效期紀錄'} placeholder="搜尋物品名稱、商品標籤、分類" value={search} onChange={(event) => setSearch(event.target.value)} />
      {!history && <div className="expiry-filters">{filters.map(({ key, label }) => <button type="button" key={key} className={filter === key ? 'active' : ''} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>)}</div>}
      {selecting && <div className="expiry-toolbar"><span>已選 {selectedItems.length} 筆</span><button type="button" disabled={!visibleIds.length} onClick={() => setSelected((old) => visibleSelected ? old.filter((id) => !visibleIds.includes(id)) : [...new Set([...old, ...visibleIds])])}>{visibleSelected ? '取消全選' : '全選目前結果'}</button></div>}
    </section>
    {selecting && selectedItems.length > 0 && <><BulkEditor items={selectedItems} api={api} snapshot={snapshot} onComplete={() => { setSelecting(false); setSelected([]); }} />
      <div className="card card-actions"><button disabled={api.busy} onClick={() => link?.(selectedItems)}>連結記帳</button><button disabled={api.busy || selectedItems.some((item) => !item.expiryGroupId)} onClick={() => release?.(selectedItems)}>解除記帳連結</button></div></>}
    {groups.map((group) => {
      const closed = collapsed.includes(group.key);
      const latest = group.items[0];
      const date = history ? latest.endedDate.replaceAll('-', '/') : latest.expiryDate ? expiryDateLabel(latest) : '';
      return <section key={group.key} className={`card expiry-group expiry-${group.status}`}>
        <button type="button" className="expiry-group-heading" aria-expanded={!closed} onClick={() => setCollapsed((old) => closed ? old.filter((key) => key !== group.key) : [...old, group.key])}>
          <span><strong>{group.name}</strong><small>{group.items.length} 筆{date && group.key !== 'recent' ? ` · ${history ? '最近結束' : '最近效期'} ${date}` : ''}</small></span>
          <Icon name={closed ? 'down' : 'up'} size={18} />
        </button>
        {!closed && group.items.map((item) => {
          const state = history ? 'normal' : expiryStatus(item, snapshot.rules, snapshot.defaultDays);
          const category = history ? item.categoryPathSnapshot : item.categoryPath;
          const missingCategory = !history && !!category && item.categoryInactive;
          return <div className="expiry-row" key={item.id}>
            {selecting && <input type="checkbox" aria-label={`選取 ${expiryDisplayName(item)}`} checked={selected.includes(item.id)} onChange={() => toggle(item.id)} />}
            <button type="button" className="expiry-row-main" onClick={() => selecting ? toggle(item.id) : open(item)}>
              <strong>{expiryDisplayName(item)}</strong>
              <span className="expiry-row-detail"><span className={`expiry-${state}-text`}>{expiryDateLabel(item)}</span>{!history && statusLabels[state] && state !== 'pending' ? ` · ${statusLabels[state]}` : ''}
                {history && ` · ${item.endedDate.replaceAll('-', '/')} ${item.endReason}`}
              </span>
              <span className="expiry-row-detail">{[category ? lastName(category) + (missingCategory ? '（停用）' : '') : '', item.quantity != null ? `${item.quantity}${item.unit ? ` ${item.unit}` : ''}／份` : '', !history && !item.kind ? '未選種類' : ''].filter(Boolean).join(' · ')}</span>
            </button>
            <div className="expiry-row-aside">{(item.amount != null || item.amountParts.length > 0) && <span className="expiry-amount">{expiryBatchAmountLabel(item)}</span>}
              {!history && !selecting && <button type="button" className="expiry-end" disabled={api.busy} onClick={() => finish(item)}>{expiryEndAction(item.kind)}</button>}
            </div>
          </div>;
        })}
      </section>;
    })}
    {!groups.length && <section className="card muted">{history ? '沒有符合的歷史紀錄。' : '沒有符合的效期紀錄。'}</section>}
  </div>;
}

function BulkEditor({ items, snapshot, api, onComplete }: { items: ExpiryBatch[]; snapshot: ExpirySnapshot; api: ExpiryApi; onComplete: () => void }) {
  const [operation, setOperation] = useState<'tag' | 'date' | 'kind'>('tag');
  const [draft, setDraft] = useState(emptyExpiryDraft());
  const patch = operation === 'tag' ? { productTagId: draft.productTagId } : operation === 'kind' ? { kind: draft.kind } : { expiryDate: draft.expiryDate, expiryPrecision: draft.expiryPrecision };
  return <form className="card" onSubmit={async (event) => {
    event.preventDefault();
    if (items.some((item) => pastMembership({ ...item, ...patch })) && !confirm('部分會員有效期限已過，儲存後會直接移到歷史，確定嗎？')) return;
    if (await api.save(() => api.store.changeMany(items, patch, snapshot.tags), `已更新 ${items.length} 筆效期紀錄`)) onComplete();
  }}><h2>批次修改 {items.length} 筆</h2>
    <label className="field">修改項目<select value={operation} onChange={(event) => setOperation(event.target.value as typeof operation)}>
      <option value="tag">商品標籤</option><option value="date">有效期限</option><option value="kind">種類</option>
    </select></label>
    {operation === 'tag' && <TagField value={draft.productTagId} snapshot={snapshot} onChange={(productTagId) => setDraft({ ...draft, productTagId })} />}
    {operation === 'date' && <ExpiryDateFields value={draft} onChange={(value) => setDraft({ ...draft, ...value })} />}
    {operation === 'kind' && <KindField value={draft.kind} onChange={(kind) => setDraft({ ...draft, kind })} />}
    <button type="submit" className="primary" disabled={api.busy}>確認修改</button>
  </form>;
}

function HistoryDetail({ item, close, api }: { item: ExpiryBatch; close: (restored?: boolean) => void; api: ExpiryApi }) {
  const [correcting, setCorrecting] = useState(false);
  const [date, setDate] = useState({ expiryDate: item.expiryDate, expiryPrecision: item.expiryPrecision });
  const [comment, setComment] = useState('');
  const [sources, setSources] = useState(false);
  return <><button className="link expiry-back" type="button" onClick={() => close()}>‹ 返回歷史</button>
    <section className="card"><h2>{expiryDisplayName(item)}</h2>
      <dl className="expiry-detail-grid">
        <dt>取得日期</dt><dd>{item.recordDate.replaceAll('-', '/')}</dd>
        <dt>有效期限</dt><dd>{expiryDateLabel(item)}</dd>
        <dt>結束日期</dt><dd>{item.endedDate.replaceAll('-', '/')}</dd>
        <dt>結束原因</dt><dd>{item.endReason}</dd>
        <dt>分類</dt><dd>{item.categoryPathSnapshot || '未分類'}</dd>
        <dt>商品標籤</dt><dd>{item.productTagSnapshot || '—'}</dd>
        <dt>種類</dt><dd>{item.kind || '—'}</dd>
        <dt>每盒數量</dt><dd>{item.quantity == null ? '—' : `${item.quantity} ${item.unit}`}</dd>
        <dt>金額</dt><dd>{expiryBatchAmountLabel(item)}</dd>
      </dl>
      {item.note && <p className="expiry-note">{item.note}</p>}
      {item.expiryGroupId && <button type="button" onClick={() => setSources(!sources)}>{sources ? '收合來源記帳' : '查看來源記帳'}</button>}
      {item.endReason === '已到期' && !correcting && <button type="button" onClick={() => setCorrecting(true)}>修正效期</button>}
    </section>
    {sources && <SourceDetails item={item} api={api} />}
    {correcting && <form className="card" onSubmit={async (event) => {
      event.preventDefault();
      if (await api.save(() => api.store.correct(item, date.expiryDate, date.expiryPrecision, comment, todayKey(), api.snapshot?.tags), '已修正有效期限')) close(date.expiryDate >= todayKey());
    }}><h2>修正效期</h2><ExpiryDateFields required value={date} onChange={setDate} />
      <label className="field">修正原因（選填）<textarea value={comment} onChange={(event) => setComment(event.target.value)} /></label>
      {date.expiryDate >= todayKey() && <p className="muted">修正後會移回使用中清單。</p>}
      <div className="sticky-form-actions"><button className="primary" type="submit" disabled={api.busy}>儲存</button><button type="button" onClick={() => setCorrecting(false)}>取消</button></div>
    </form>}
  </>;
}

function ExtendForm({ item, api, close, onLink }: { item: ExpiryBatch; api: ExpiryApi; close: () => void; onLink: (count: number, unit: 'day' | 'month' | 'year', note: string) => void }) {
  const [choice, setChoice] = useState('30');
  const [days, setDays] = useState('30');
  const [note, setNote] = useState('');
  const unit = choice === 'month' ? 'month' : choice === 'year' ? 'year' : 'day';
  const count = choice === 'custom' ? Number(days) : choice === '30' ? 30 : 1;
  let next = '';
  try { next = expiryExtension(item.expiryDate, count, unit); } catch { /* 無效天數由表單提示 */ }
  return <form className="card" onSubmit={async (event) => {
    event.preventDefault();
    if (next && await api.save(() => api.store.extend(item, count, unit, note), '已延長效期')) close();
  }}><h2>延長效期</h2><p>目前到期日 {expiryDateLabel(item)}</p>
    <label className="field">延長期間<select value={choice} onChange={(event) => setChoice(event.target.value)}>
      <option value="30">30 天</option><option value="month">1 個月</option><option value="year">1 年</option><option value="custom">自填天數</option>
    </select></label>
    {choice === 'custom' && <label className="field">天數<input type="number" required min="1" step="1" value={days} onChange={(event) => setDays(event.target.value)} /></label>}
    {next && <p>延長後 {next.replaceAll('-', '/')}</p>}
    <label className="field">備註（選填）<textarea value={note} onChange={(event) => setNote(event.target.value)} /></label>
    <button type="button" disabled={!next || api.busy} onClick={() => onLink(count, unit, note)}>連結本次加購記帳</button>
    <div className="sticky-form-actions"><button type="submit" className="primary" disabled={!next || api.busy}>確認延長</button><button type="button" onClick={close}>取消</button></div>
  </form>;
}

export function App() {
  const api = useExpiry();
  const [tab, setTab] = useState<Tab>('list');
  const [panel, setPanel] = useState<ExpiryPanel>('menu');
  const [draft, setDraft] = useState(() => emptyExpiryDraft(initialDate));
  const [count, setCount] = useState('1');
  const [editing, setEditing] = useState<ExpiryBatch | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [extending, setExtending] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [groupFilter, setGroupFilter] = useState(() => new URLSearchParams(location.search).get('group') ?? '');
  const [linking, setLinking] = useState<{ ids: string[]; newDraft?: ExpiryDraft; count?: number; extension?: { count: number; unit: 'day' | 'month' | 'year'; note: string } } | null>(null);
  const [showSource, setShowSource] = useState(false);
  const snapshot = api.snapshot;
  const filteredSnapshot = snapshot && groupFilter ? { ...snapshot, batches: snapshot.batches.filter((item) => item.expiryGroupId === groupFilter) } : snapshot;
  useEffect(() => {
    if (groupFilter && snapshot && !snapshot.batches.some((item) => item.expiryGroupId === groupFilter && !item.endReason) && snapshot.batches.some((item) => item.expiryGroupId === groupFilter && item.endReason)) setTab('history');
  }, [groupFilter, snapshot]);
  const selected = snapshot?.batches.find((item) => item.id === detail);
  const leave = () => !dirty || confirm('變更尚未儲存，確定離開嗎？');
  const resetEditor = (date = todayKey()) => { setDraft(emptyExpiryDraft(date)); setCount('1'); setEditing(null); setDirty(false); setExtending(false); setShowSource(false); };
  const changeTab = (next: Tab) => {
    if (next === tab && !editing && !detail && (tab !== 'more' || panel === 'menu')) return;
    if (api.busy || !leave()) return;
    resetEditor(draft.recordDate); setDetail(null); setLinking(null); setTab(next); setPanel('menu'); window.scrollTo(0, 0);
  };
  const open = (item: ExpiryBatch) => {
    if (item.endReason) setDetail(item.id);
    else { setEditing(item); setDraft({ ...item }); setCount('1'); setDirty(false); setExtending(false); setShowSource(false); }
    window.scrollTo(0, 0);
  };
  const editPatch = (patch: Partial<ExpiryDraft>) => { setDraft((old) => ({ ...old, ...patch })); setDirty(true); };
  const save = async () => {
    if (!snapshot) return;
    const category = api.metadata?.categories.find((item) => draft.categoryId ? item.id === draft.categoryId : item.path === draft.categoryPath);
    const next = category ? { ...draft, categoryId: category.id, categoryPath: category.path, categoryInactive: category.archived } :
      { ...draft, categoryInactive: !!draft.categoryPath && (api.metadata ? true : draft.categoryInactive) };
    if (pastMembership(next) && !confirm('這個日期已經過了，存檔後會直接移到歷史，確定嗎？')) return;
    const success = await api.save(() => editing ? api.store.edit(editing, next, snapshot.tags) : api.store.add(next, Number(count || '1'), snapshot.tags), '已儲存效期紀錄');
    if (success) { resetEditor(next.recordDate); setTab(pastMembership(next) ? 'history' : 'list'); window.scrollTo(0, 0); }
  };
  const finish = async (item: ExpiryBatch) => {
    if (snapshot && confirm(`確定將「${expiryDisplayName(item)}」標記為${expiryEndAction(item.kind)}？完成後將移入歷史。`))
      await api.save(() => api.store.finish(item, snapshot.tags), `已${expiryEndAction(item.kind)}`);
  };
  const startLink = (items: ExpiryBatch[]) => { setLinking({ ids: items.map((item) => item.id) }); setTab('list'); resetEditor(); window.scrollTo(0, 0); };
  const release = async (items: ExpiryBatch[], remove = false) => {
    if (!snapshot || !items.length) return;
    const groups = new Map<string, string[]>();
    for (const item of items) if (item.expiryGroupId) groups.set(item.expiryGroupId, [...(groups.get(item.expiryGroupId) ?? []), item.id]);
    if (!groups.size) return;
    const changes = [...groups].map(([group, ids]) => {
      const current = snapshot.batches.filter((item) => item.expiryGroupId === group);
      const after = current.length - ids.length;
      const amounts = current[0].sourceAmounts.map((part) => ({ currency: part.currency, amount: after ? roundMoney(part.amount / after, part.currency) : 0 }));
      return `記帳份數 ${current.length} → ${after}${after && amounts.length ? `，每份約 ${expiryAmountLabel(amounts)}` : '，取消效期追蹤勾選'}`;
    });
    if (!confirm(`確定${remove ? '刪除' : '解除連結'} ${items.length} 筆？\n${changes.join('\n')}`)) return;
    if (await api.saveLinked(async (ledger) => {
      let current = snapshot;
      for (const ids of groups.values()) {
        const warning = await api.bridge.release(current, ledger, ids, remove);
        if (warning) return warning;
        if (groups.size > 1) { current = await api.store.load(); ledger = await api.bridge.load(); }
      }
      return '';
    }, remove ? '已刪除效期紀錄' : '已解除記帳連結')) { resetEditor(); setTab('list'); }
  };
  const remove = async () => {
    if (editing?.expiryGroupId) { await release([editing], true); return; }
    if (editing && confirm(`確定刪除「${expiryDisplayName(editing)}」？這筆資料將不會進入歷史。`) && await api.save(() => api.store.remove(editing), '已刪除效期紀錄')) { resetEditor(); setTab('list'); }
  };
  return <div className="app expiry-app">
    <header className="topbar"><AppSwitcher current="expiry" homeUrl={homeUrl} date={draft.recordDate} confirmLeave={dirty} /><h1>效期追蹤</h1>
      <AppTabs items={tabs} current={tab} onChange={changeTab} placement="top" />
      {api.status === 'ready' && <button type="button" className="icon-btn" aria-label="重新整理" disabled={api.busy} onClick={() => void api.refresh()}><Icon name="refresh" /></button>}
    </header>
    {api.status === 'loading' && <p role="status">讀取中⋯</p>}
    {api.status === 'connect' && <GoogleConnectPrompt onConnect={api.connect} busy={api.busy} error={api.error} />}
    {api.error && api.status !== 'connect' && <p className="msg warn" role="alert">{api.error}</p>}
    {api.notice && <p className="msg" role="status">{api.notice}</p>}
    {api.syncIssues.map((issue, index) => <p key={index} className="msg warn" role="alert">{issue}</p>)}
    {api.status === 'error' && <button onClick={() => void api.refresh()} disabled={api.busy}>重試</button>}
    {api.status === 'ready' && snapshot && <>
      <main>
        {groupFilter && <button className="link expiry-back" type="button" onClick={() => setGroupFilter('')}>‹ 顯示全部效期紀錄</button>}
        {linking ? <MoneyLink api={api} batches={snapshot.batches.filter((item) => linking.ids.includes(item.id))} initialDate={linking.newDraft?.recordDate}
          manualAmount={linking.newDraft?.amount != null ? [{ currency: linking.newDraft.currency, amount: linking.newDraft.amount }] : undefined}
          title={linking.extension ? '連結本次加購記帳' : '連結記帳'} onCancel={() => setLinking(null)} onSave={async (lineIds) => {
          const items = snapshot.batches.filter((item) => linking.ids.includes(item.id));
          const extension = linking.extension;
          const newDraft = linking.newDraft;
          if (await api.saveLinked((ledger) => newDraft ? api.bridge.linkNew(snapshot, ledger, newDraft, linking.count ?? 1, lineIds) : extension && items[0] ? api.bridge.extend(snapshot, ledger, items[0], extension.count, extension.unit, extension.note, lineIds) : api.bridge.link(snapshot, ledger, linking.ids, lineIds), extension ? '已延長效期並連結記帳' : '已連結記帳')) { setLinking(null); setGroupFilter(''); resetEditor(); setTab(newDraft && pastMembership(newDraft) ? 'history' : 'list'); }
        }} /> : <>
        {(tab === 'add' || editing) && <>
          {editing && <button className="link expiry-back" type="button" onClick={() => { if (leave()) resetEditor(); }}>‹ 返回清單</button>}
          {!editing && <><WeekDateStrip selected={draft.recordDate} setDate={(recordDate) => editPatch({ recordDate })} /><p className="expiry-date-caption">取得日期 {draft.recordDate.replaceAll('-', '/')}</p></>}
          {editing && extending ? <ExtendForm item={editing} api={api} close={() => { resetEditor(); setTab('list'); }} onLink={(count, unit, note) => { setLinking({ ids: [editing.id], extension: { count, unit, note } }); resetEditor(); }} /> :
            <ExpiryEditor draft={draft} onChange={editPatch} count={count} setCount={(value) => { setCount(value); setDirty(true); }} api={api} snapshot={snapshot}
              editing={!!editing} linked={editing?.expiryGroupId ? editing : undefined} onSave={() => void save()} onCancel={() => { if (leave()) { resetEditor(draft.recordDate); setTab('list'); } }}
              onLink={editing ? () => { if (leave()) startLink([editing]); } : () => {
                if (!pastMembership(draft) || confirm('這個日期已經過了，存檔後會直接移到歷史，確定嗎？')) setLinking({ ids: [], newDraft: draft, count: Number(count || '1') });
              }} onUnlink={editing?.expiryGroupId ? () => void release([editing]) : undefined}
              onSource={editing?.expiryGroupId ? () => setShowSource(!showSource) : undefined}
              onDelete={editing ? () => void remove() : undefined} onExtend={editing?.kind === '會員／訂閱' && !!editing.expiryDate && editing.expiryDate >= todayKey() ? () => { if (leave()) { setDirty(false); setExtending(true); } } : undefined} />}
          {editing && showSource && <SourceDetails item={editing} api={api} />}
        </>}
        {tab === 'list' && !editing && <ExpiryList key="list" snapshot={filteredSnapshot ?? snapshot} api={api} history={false} open={open} finish={(item) => void finish(item)} link={startLink} release={(items) => void release(items)} />}
        {tab === 'history' && (selected?.endReason ? <HistoryDetail key={selected.id} item={selected} close={(restored) => { setDetail(null); if (restored) setTab('list'); }} api={api} /> : <ExpiryList key="history" snapshot={filteredSnapshot ?? snapshot} api={api} history open={open} finish={() => {}} />)}
        {tab === 'more' && <ExpirySettings panel={panel} open={setPanel} api={api} snapshot={snapshot} onRelink={startLink} />}
        </>}
      </main>
      <AppTabs items={tabs} current={tab} onChange={changeTab} placement="bottom" />
    </>}
  </div>;
}
