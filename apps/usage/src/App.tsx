import { useEffect, useId, useState } from 'react';
import { ancestorPaths, emptyUsageDraft, parseDateText, todayKey, usageAmountLabel, usageCost, usageDailyLabel, usageGross, usageList, usageStart,
  type UsageDraft, type UsageEnd, type UsageItem, type UsageSnapshot, type UsageSort } from '@life/db';
import { AppSwitcher } from '@life/ui/app-switcher';
import { AppTabs, type AppTabItem } from '@life/ui/app-tabs';
import { COMMON_CURRENCIES, CurrencySelect } from '@life/ui/currency-select';
import { GoogleConnectPrompt } from '@life/ui/google-connect-prompt';
import { Icon } from '@life/ui/icon';
import { MoreMenuRow, VersionMenuRow } from '@life/ui/more-menu-row';
import { WeekDateStrip } from '@life/ui/week-date-strip';
import { LinkedMoney, MoneyPicker } from './MoneyLink';
import { useUsage, type UsageApi } from './useUsage';

type Tab = 'add' | 'active' | 'ended' | 'more';
type View = 'detail' | 'edit' | 'end' | 'link';
type Panel = 'menu' | 'issues' | 'data';
// （2026-12-24 使用者決定：這個 APP 以物品清單為主，分頁用新增／使用中／已結束／更多。）
const tabs: AppTabItem<Tab>[] = [
  { key: 'add', label: '新增', icon: 'plus' }, { key: 'active', label: '使用中', icon: 'clipboard' },
  { key: 'ended', label: '已結束', icon: 'book' }, { key: 'more', label: '更多', icon: 'more' },
];
const END_REASONS = ['破損', '電池老化', '換新', '賣出', '送人', '遺失'];
const homeUrl = import.meta.env.DEV ? `${location.protocol}//${location.hostname}:5172/` : '../';
const params = new URLSearchParams(location.search);
const initialDate = parseDateText(params.get('date') ?? '') || todayKey();
const showDate = (date: string) => date.replaceAll('-', '/');
const daysLabel = (days: number) => `${days.toLocaleString()} 天${days >= 365 ? `（約 ${(days / 365.25).toFixed(1)} 年）` : ''}`;
const parseNumber = (value: string) => value === '' ? null : Number(value);

function ItemList({ snapshot, ended, today, open }: { snapshot: UsageSnapshot; ended: boolean; today: string; open: (item: UsageItem) => void }) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState<UsageSort>('date');
  const own = snapshot.items.filter((item) => !!item.endDate === ended);
  const categories = [...new Set(own.flatMap((item) => item.categoryPath ? [...ancestorPaths(item.categoryPath), item.categoryPath] : []))].sort((a, b) => a.localeCompare(b, 'zh-TW'));
  const items = usageList(snapshot.items, { ended, search, category: categories.includes(category) ? category : '', sort }, today);
  return <>
    <section className="card usage-tools">
      <h2>{ended ? '已結束' : '使用中'} <small className="muted">{own.length} 件</small></h2>
      <input type="search" aria-label="搜尋物品" placeholder="搜尋名稱、分類、備註" value={search} onChange={(event) => setSearch(event.target.value)} />
      <div className="usage-filters">
        <label className="field">分類<select value={categories.includes(category) ? category : ''} onChange={(event) => setCategory(event.target.value)}>
          <option value="">全部分類</option>{categories.map((path) => <option key={path}>{path}</option>)}</select></label>
        <label className="field">排序<select value={sort} onChange={(event) => setSort(event.target.value as UsageSort)}>
          <option value="date">{ended ? '最近結束' : '最近取得'}</option><option value="days">使用最久</option></select></label>
      </div>
    </section>
    {items.length > 0 && <section className="card usage-list">{items.map((item) => {
      const cost = usageCost(item, today);
      return <button type="button" className="usage-row" key={item.id} onClick={() => open(item)}>
        <span className="usage-row-main"><strong>{item.name}</strong>
          <small>{[item.categoryPath, ended ? `${showDate(item.endDate)} 結束${item.endReason ? `・${item.endReason}` : ''}` : `${showDate(usageStart(item))} 開始`].filter(Boolean).join(' · ')}</small></span>
        <span className="usage-row-side"><strong>{cost.days.toLocaleString()} 天</strong><small>{cost.daily ? `每天 ${usageDailyLabel(cost.daily)}` : cost.gross.length ? usageAmountLabel(cost.gross) : ''}</small></span>
      </button>;
    })}</section>}
    {!items.length && <section className="card muted">{own.length ? '沒有符合的物品。' : ended ? '還沒有結束使用的物品。' : '還沒有物品，按「新增」加入第一件。'}</section>}
  </>;
}

function ItemForm({ draft, item, api, onChange, onSave, onCancel }: {
  draft: UsageDraft; item?: UsageItem; api: UsageApi; onChange: (patch: Partial<UsageDraft>) => void; onSave: () => void; onCancel: () => void;
}) {
  const listId = useId();
  const paths = [...new Set([...(api.ledger?.categories ?? []).filter((entry) => !entry.archived && entry.kind === '支出').map((entry) => entry.path), ...(api.snapshot?.items ?? []).map((entry) => entry.categoryPath)])].filter(Boolean);
  return <form className="card" onSubmit={(event) => { event.preventDefault(); onSave(); }}>
    <h2>{item ? '修改物品' : '新增物品'}</h2>
    <div className="usage-fields">
      <label className="field">物品名稱<input required value={draft.name} onChange={(event) => onChange({ name: event.target.value })} placeholder="例如：筆電、羽絨外套" /></label>
      <label className="field">分類（選填）<input list={listId} value={draft.categoryPath} onChange={(event) => onChange({ categoryPath: event.target.value })} placeholder="可打字搜尋記帳分類" />
        <datalist id={listId}>{paths.map((path) => <option key={path} value={path} />)}</datalist></label>
      <label className="field">購買／取得日期<input type="date" required value={draft.purchaseDate} onChange={(event) => onChange({ purchaseDate: event.target.value })} /></label>
      <label className="field">開始使用日（選填）<input type="date" value={draft.startDate} onChange={(event) => onChange({ startDate: event.target.value })} /><small className="field-help">留白就從取得日期開始算。</small></label>
      <label className="field">{item?.moneyCount ? '另外的金額（選填）' : '金額（選填）'}<input type="number" min="0" step="any" value={draft.price ?? ''} onChange={(event) => onChange({ price: parseNumber(event.target.value) })} />
        {!!item?.moneyCount && <small className="field-help">會加到已連結的記帳 {usageAmountLabel(item.moneyAmounts)} 上。</small>}</label>
      <CurrencySelect value={draft.currency} currencies={[...COMMON_CURRENCIES, draft.currency]} allowCustom onChange={(currency) => onChange({ currency })} />
    </div>
    <label className="field">備註（選填）<textarea rows={3} value={draft.note} onChange={(event) => onChange({ note: event.target.value })} /></label>
    <div className="sticky-form-actions"><button type="submit" className="primary" disabled={api.busy}>{api.busy ? '處理中⋯' : '儲存'}</button><button type="button" disabled={api.busy} onClick={onCancel}>取消</button></div>
  </form>;
}

function EndForm({ item, api, onDirty, onClose }: { item: UsageItem; api: UsageApi; onDirty: () => void; onClose: (saved: boolean) => void }) {
  const gross = usageGross(item);
  const [end, setEnd] = useState<UsageEnd>({ endDate: item.endDate || todayKey(), endReason: item.endReason, soldAmount: item.soldAmount,
    soldCurrency: item.soldAmount != null ? item.soldCurrency : gross.length === 1 ? gross[0].currency : 'TWD' });
  const change = (patch: Partial<UsageEnd>) => { setEnd((old) => ({ ...old, ...patch })); onDirty(); };
  const listId = useId();
  const preview = usageCost({ ...item, ...end });
  return <form className="card" onSubmit={async (event) => {
    event.preventDefault();
    if (await api.save(() => api.store.finish(item, end), item.endDate ? '已更正結束資料' : '已結束使用')) onClose(true);
  }}>
    <h2>{item.endDate ? '更正結束資料' : `結束使用「${item.name}」`}</h2>
    <div className="usage-fields">
      <label className="field">結束日<input type="date" required min={usageStart(item)} max={todayKey()} value={end.endDate} onChange={(event) => change({ endDate: event.target.value })} /></label>
      <label className="field">原因（選填）<input list={listId} value={end.endReason} onChange={(event) => change({ endReason: event.target.value })} placeholder="例如：換新、破損" />
        <datalist id={listId}>{END_REASONS.map((reason) => <option key={reason} value={reason} />)}</datalist></label>
      <label className="field">賣出金額（選填）<input type="number" min="0" step="any" value={end.soldAmount ?? ''} onChange={(event) => change({ soldAmount: parseNumber(event.target.value) })} />
        <small className="field-help">會從成本扣掉；不會自動記帳。</small></label>
      <CurrencySelect value={end.soldCurrency} currencies={[...COMMON_CURRENCIES, end.soldCurrency]} onChange={(soldCurrency) => change({ soldCurrency })} />
    </div>
    <p>總共使用 {daysLabel(preview.days)}{preview.daily && `，平均每天 ${usageDailyLabel(preview.daily)}`}</p>
    <div className="sticky-form-actions"><button type="submit" className="primary" disabled={api.busy}>{item.endDate ? '儲存' : '確認結束'}</button><button type="button" disabled={api.busy} onClick={() => onClose(false)}>取消</button></div>
  </form>;
}

function Detail({ item, api, go, onRemoved }: { item: UsageItem; api: UsageApi; go: (view: View) => void; onRemoved: () => void }) {
  const cost = usageCost(item, api.today);
  const linked = item.moneyCount > 0;
  return <>
    <section className="card">
      <h2>{item.name}</h2>
      <div className="stat-grid usage-stats">
        <div className="stat-tile"><div className="stat-label">{item.endDate ? '總共使用' : '已使用'}</div><div className="stat-value">{cost.days.toLocaleString()} <small>天</small></div></div>
        <div className="stat-tile"><div className="stat-label">平均每天</div><div className="stat-value">{cost.daily ? usageDailyLabel(cost.daily) : '—'}</div></div>
        <div className="stat-tile"><div className="stat-label">{item.soldAmount != null ? '實際花費' : '總成本'}</div><div className="stat-value">{cost.net.length ? usageAmountLabel(cost.net) : '—'}</div></div>
      </div>
      <dl className="usage-detail">
        <dt>取得日期</dt><dd>{showDate(item.purchaseDate)}</dd>
        {item.startDate && <><dt>開始使用</dt><dd>{showDate(item.startDate)}</dd></>}
        {item.endDate && <><dt>結束使用</dt><dd>{showDate(item.endDate)}{item.endReason && `・${item.endReason}`}</dd></>}
        {item.soldAmount != null && <><dt>購買成本</dt><dd>{usageAmountLabel(cost.gross) || '—'}</dd><dt>賣出金額</dt><dd>{usageAmountLabel([{ currency: item.soldCurrency, amount: item.soldAmount }])}</dd></>}
        <dt>分類</dt><dd>{item.categoryPath || '未分類'}</dd>
        {item.note && <><dt>備註</dt><dd className="usage-note">{item.note}</dd></>}
      </dl>
      <div className="card-actions">
        <button type="button" className={item.endDate ? '' : 'primary'} disabled={api.busy} onClick={() => go('end')}>{item.endDate ? '更正結束資料' : '結束使用'}</button>
        <button type="button" disabled={api.busy} onClick={() => go('edit')}>修改</button>
        {item.endDate && <button type="button" disabled={api.busy} onClick={() => {
          if (confirm(`確定讓「${item.name}」恢復使用中？結束日、原因${item.soldAmount != null ? '和賣出金額' : ''}會清除。`)) void api.save(() => api.store.restore(item), '已恢復使用中');
        }}>恢復使用中</button>}
        <button type="button" className="danger" disabled={api.busy} onClick={async () => {
          if (confirm(`確定刪除「${item.name}」？${linked ? '記帳會保留，只取消「加入使用追蹤」。' : ''}`) && await api.save(() => api.store.remove(item, api.ledger), '已刪除')) onRemoved();
        }}>刪除</button>
      </div>
    </section>
    <LinkedMoney item={item} api={api} onLink={() => go('link')} />
  </>;
}

function More({ api, snapshot, panel, open }: { api: UsageApi; snapshot: UsageSnapshot; panel: Panel; open: (panel: Panel) => void }) {
  const count = snapshot.issues.length;
  if (panel === 'menu') return <div className="card">
    <MoreMenuRow icon="alert" title="需要處理" detail={count ? `${count} 筆需要確認` : '目前沒有'} warn={count > 0} onClick={() => open('issues')} />
    <MoreMenuRow icon="book" title="資料與試算表" detail={api.local ? '本機測試資料' : '開啟使用追蹤試算表'} onClick={() => open('data')} />
    <VersionMenuRow />
  </div>;
  const link = api.fileUrl && <a href={api.fileUrl} target="_blank" rel="noreferrer">開啟使用追蹤試算表</a>;
  return <><button className="link usage-back" type="button" onClick={() => open('menu')}>‹ 返回更多</button>
    {panel === 'issues' && <section className="card"><h2>需要處理</h2>
      {snapshot.issues.map((issue, index) => <div className="usage-issue" key={index}><p>{issue.message}</p>
        {issue.deleted && api.ledger && <div className="card-actions">
          <button type="button" disabled={api.busy} onClick={() => void api.save(() => api.store.resolveDeleted(issue.deleted!, api.ledger!, 'unlink'), '已取消記帳勾選')}>取消記帳勾選</button>
          <button type="button" disabled={api.busy} onClick={() => void api.save(() => api.store.resolveDeleted(issue.deleted!, api.ledger!, 'restore'), '已恢復物品')}>恢復物品</button></div>}
      </div>)}
      {!count && <p className="muted">目前沒有需要處理的資料。</p>}{link}</section>}
    {panel === 'data' && <section className="card"><h2>資料與試算表</h2><p>{api.local ? '目前使用本機測試模式。' : '生活APP-使用追蹤'}</p>{link}
      <p className="muted">可直接在試算表新增：填 name（名稱）和 purchaseDate（取得日期），回到 APP 重新整理即可。</p></section>}
  </>;
}

export function App() {
  const api = useUsage();
  const { snapshot } = api;
  const [tab, setTab] = useState<Tab>('active');
  const [panel, setPanel] = useState<Panel>('menu');
  const [draft, setDraft] = useState(() => emptyUsageDraft(initialDate));
  const [selected, setSelected] = useState(() => params.get('item') ?? '');
  const [view, setView] = useState<View>('detail');
  const [dirty, setDirty] = useState(false);
  const item = snapshot?.items.find((entry) => entry.id === selected);
  const ended = !!item?.endDate;
  // 結束或恢復使用後，分頁跟著物品移動。
  useEffect(() => { if (item) setTab(ended ? 'ended' : 'active'); }, [item?.id, ended]);
  const leave = () => !dirty || confirm('變更尚未儲存，確定離開嗎？');
  const top = () => window.scrollTo(0, 0);
  const close = (date = todayKey()) => { setSelected(''); setView('detail'); setDirty(false); setDraft(emptyUsageDraft(date)); top(); };
  const toDetail = () => { setView('detail'); setDirty(false); top(); };
  const go = (next: View) => { if (next === 'edit' && item) setDraft({ ...item }); setDirty(false); setView(next); top(); };
  const change = (patch: Partial<UsageDraft>) => { setDraft((old) => ({ ...old, ...patch })); setDirty(true); };
  const changeTab = (next: Tab) => {
    if (api.busy || (next === tab && !item && next !== 'more') || !leave()) return;
    close(tab === 'add' ? draft.purchaseDate : undefined); setTab(next); setPanel('menu');
  };
  const add = async () => {
    const saved = await api.save(() => api.store.add(draft, api.ledger), '已新增物品');
    if (saved) { close(); setTab('active'); setSelected(saved.result); }
  };
  return <div className="app usage-app">
    <header className="topbar"><AppSwitcher current="usage" homeUrl={homeUrl} confirmLeave={dirty} /><h1>使用追蹤</h1>
      <AppTabs items={tabs} current={tab} onChange={changeTab} placement="top" />
      {api.status === 'ready' && <button type="button" className="icon-btn" aria-label="重新整理" disabled={api.busy} onClick={() => { if (leave()) { setDirty(false); void api.refresh(); } }}><Icon name="refresh" /></button>}
    </header>
    {api.status === 'loading' && <p role="status">讀取中⋯</p>}
    {api.status === 'connect' && <GoogleConnectPrompt onConnect={api.connect} busy={api.busy} error={api.error} />}
    {api.error && api.status !== 'connect' && <p className="msg warn" role="alert">{api.error}</p>}
    {api.ledgerError && <p className="msg warn" role="alert">{api.ledgerError}</p>}
    {api.notice && <p className="msg" role="status">{api.notice}</p>}
    {api.status === 'error' && <button onClick={() => void api.refresh()} disabled={api.busy}>重試</button>}
    {api.status === 'ready' && snapshot && <>
      <main>
        {tab !== 'more' && tab !== 'add' && snapshot.issues.length > 0 && !item && <button type="button" className="msg warn usage-alert" onClick={() => { setTab('more'); setPanel('issues'); }}>有 {snapshot.issues.length} 筆資料需要處理</button>}
        {item && <button className="link usage-back" type="button" disabled={api.busy} onClick={() => { if (leave()) view === 'detail' ? close() : toDetail(); }}>‹ {view === 'detail' ? '返回清單' : '返回物品'}</button>}
        {item && view === 'detail' && <Detail item={item} api={api} go={go} onRemoved={() => close()} />}
        {item && view === 'edit' && <ItemForm draft={draft} item={item} api={api} onChange={change} onCancel={() => { if (leave()) toDetail(); }}
          onSave={async () => { if (await api.save(() => api.store.edit(item, draft, api.ledger), '已儲存')) toDetail(); }} />}
        {item && view === 'end' && <EndForm item={item} api={api} onDirty={() => setDirty(true)} onClose={(saved) => { if (saved || leave()) toDetail(); }} />}
        {item && view === 'link' && api.ledger && <MoneyPicker item={item} api={api} onClose={toDetail} />}
        {!item && tab === 'add' && <><WeekDateStrip selected={draft.purchaseDate || todayKey()} setDate={(purchaseDate) => setDraft((old) => ({ ...old, purchaseDate }))} />
          <ItemForm draft={draft} api={api} onChange={change} onSave={() => void add()} onCancel={() => { if (leave()) { close(); setTab('active'); } }} /></>}
        {!item && (tab === 'active' || tab === 'ended') && <ItemList key={tab} snapshot={snapshot} ended={tab === 'ended'} today={api.today} open={(entry) => { setSelected(entry.id); setView('detail'); top(); }} />}
        {!item && tab === 'more' && <More api={api} snapshot={snapshot} panel={panel} open={setPanel} />}
      </main>
      <AppTabs items={tabs} current={tab} onChange={changeTab} placement="bottom" />
    </>}
  </div>;
}
