import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addSharedOrganization, AuthError, blankAsset, DEFAULT_LOTTERY_SETTINGS, LotteryMoney, LOTTERY_SIDES, sideMode, sideMoneyId, blankInvestEvent, dividendEligibility, dividendEstimate, fmtMoney, GoogleAuth, INVEST_KINDS, InvestMoney, investDate,
  investPortfolio, investRealizedResults, investmentsForMoney, isInvestmentCashBatch, canRebate, planEventDraft, planReminders, loadBrokerSettings, loadSharedOrganizations, saveBrokerSettings, LocalBackend, parseDateText, SheetsBackend, todayKey, txnCurrency,
  type Account, type BrokerSettings, type BrokerSettingsChange, type InvestAsset, type InvestEvent, type InvestPlan, type InvestSnapshot, type Lottery, type LotterySide, type MoneySnapshot, type PlanInput, type PlanItem, type SharedOrganization, type Txn,
} from '@life/db';
import { AppSwitcher } from '@life/ui/app-switcher';
import { GoogleConnectPrompt } from '@life/ui/google-connect-prompt';
import { AppTabs, type AppTabItem } from '@life/ui/app-tabs';
import { Icon } from '@life/ui/icon';
import { MoreMenuRow, VersionMenuRow } from '@life/ui/more-menu-row';
import { OrganizationPicker } from '@life/ui/organization-picker';
import { AccountSelect } from '@life/ui/account-select';
import { COMMON_CURRENCIES, CurrencySelect } from '@life/ui/currency-select';
import { WeekDateStrip } from '@life/ui/week-date-strip';
import { BrokerSettingsView } from './BrokerSettingsView';
import { CashBatch } from './CashBatch';
import { InvestmentPlans, planStatusText } from './InvestmentPlans';
import { LotteryManager, LotterySettings, type LotteryView } from './Lottery';
import { LotteryStats } from './LotteryStats';
import { RebateForm, RebateSummary } from './RebateForm';
import { InvestmentCategorySettings } from './InvestmentCategorySettings';
import { dividendHint, Editor } from './Editor';
import { format, formatInvestmentAmount } from './display';
import { AssetDetail, AssetDirectory, assetKinds, DayInvestmentList, InvestmentAllocation, InvestmentCalendar, marketValueTwd } from './InvestmentViews';
import { refreshQuotes } from './quotes';

type Tab = 'add' | 'calendar' | 'stats' | 'more';
// （2026-12-19 使用者決定：統計四個區塊以按鈕切換，預設持有成分。）
const statsTabs = ['持有成分', '目前持有', '現金股利', '已實現損益與配息', '股票抽籤'] as const;
type StatsTab = typeof statsTabs[number];
const tabs: AppTabItem<Tab>[] = [
  { key: 'add', label: '新增', icon: 'plus' }, { key: 'calendar', label: '日曆', icon: 'calendar' },
  { key: 'stats', label: '統計', icon: 'chart' }, { key: 'more', label: '更多', icon: 'more' },
];
const params = new URLSearchParams(location.search);
const date = parseDateText(params.get('date') ?? '') ?? todayKey();
const viaMoney = params.has('fromMoney');
const requestedEvent = params.get('event');
const requestedAsset = location.hash.startsWith('#asset/') ? decodeURIComponent(location.hash.slice(7)) : '';
const requestedLottery = params.get('lottery');
const oldMoney = params.get('moneyTxn');
const clientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim();
const home = import.meta.env.DEV ? `http://${location.hostname}:5172/` : '../';
const moneyUrl = (id?: string) => {
  const url = new URL(import.meta.env.DEV ? `http://${location.hostname}:5176/` : '../money/', location.href);
  if (params.has('local')) url.searchParams.set('local', '');
  if (id) {
    url.hash = `edit/money/${encodeURIComponent(id)}`;
    url.searchParams.set('fromInvest', '1');
  }
  return url.href;
};

// 股票交易可選交割帳戶及折讓帳戶，需要記帳的帳戶清單。
const needsMoney = (event: InvestEvent, assets: InvestAsset[]) => !!event.moneyId || !!event.cashAccount || event.kind === 'dividend' ||
  assets.find((asset) => asset.id === event.asset)?.kind === 'stock';

export function App() {
  const [{ auth, backend, bridge, lottery }] = useState(() => {
    const auth = clientId && !params.has('local') ? new GoogleAuth(clientId) : null;
    const backend = auth ? new SheetsBackend(auth) : new LocalBackend();
    const bridge = new InvestMoney(backend);
    return { auth, backend, bridge, lottery: new LotteryMoney(backend, bridge.money) };
  });
  const [snap, setSnap] = useState<InvestSnapshot | null>(null);
  const [lotteries, setLotteries] = useState<Lottery[]>([]);
  const [lotteryView, setLotteryView] = useState<LotteryView>(requestedLottery ? { page: 'detail', id: requestedLottery } : { page: 'list' });
  const [money, setMoney] = useState<MoneySnapshot | null>(null);
  const [brokers, setBrokers] = useState<BrokerSettings[]>([]);
  const [rebateFor, setRebateFor] = useState('');
  const [tab, setTab] = useState<Tab>(viaMoney || oldMoney || requestedEvent ? 'add' : requestedAsset ? 'more' : 'calendar');
  const [statsTab, setStatsTab] = useState<StatsTab>('持有成分');
  const [realizedAssetId, setRealizedAssetId] = useState('');
  const [addMode, setAddMode] = useState<'investment' | 'cash' | 'plans' | 'lottery' | null>(requestedLottery ? 'lottery' : viaMoney || oldMoney || requestedEvent ? 'investment' : null);
  const [planDraft, setPlanDraft] = useState<InvestEvent | null>(null);
  const [batchVersion, setBatchVersion] = useState(0);
  const [day, setDay] = useState(date);
  const [event, setEvent] = useState<InvestEvent | null>(null);
  const [editorVersion, setEditorVersion] = useState(0);
  const [asset, setAsset] = useState<InvestAsset | null>(null);
  const [organizations, setOrganizations] = useState<SharedOrganization[]>([]);
  const [assetId, setAssetId] = useState(requestedAsset);
  const [morePage, setMorePage] = useState<'assets' | 'plans' | 'brokers' | 'lottery' | 'categories' | 'data' | null>(requestedAsset ? 'assets' : null);
  const [status, setStatus] = useState<'loading' | 'connect' | 'ready' | 'error'>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const started = useRef(false);
  const running = useRef(false);
  const initialized = useRef<Promise<void> | null>(null);
  const cashInitialized = useRef<Promise<void> | null>(null);
  const organizationInitialized = useRef<Promise<void> | null>(null);
  const loadedRoute = useRef(false);
  const quotesLoaded = useRef(false);
  const store = bridge.investments;

  async function loadMoney() {
    if (!cashInitialized.current) {
      cashInitialized.current = (backend instanceof SheetsBackend ? backend.init(['hub', 'money']) : backend.init())
        .catch((e) => { cashInitialized.current = null; throw e; });
    }
    await cashInitialized.current;
    const [next, settings] = await Promise.all([bridge.money.load(), loadBrokerSettings(backend)]);
    setMoney(next);
    setBrokers(settings);
    return next;
  }

  function fail(err: unknown) {
    setError(err instanceof Error ? err.message : String(err));
    if (err instanceof AuthError) { setStatus('connect'); initialized.current = null; cashInitialized.current = null; organizationInitialized.current = null; }
  }

  async function loadOrganizations() {
    organizationInitialized.current ??= (backend instanceof SheetsBackend ? backend.init(['hub']) : backend.init())
      .catch((error) => { organizationInitialized.current = null; throw error; });
    await organizationInitialized.current;
    setOrganizations(await loadSharedOrganizations(backend));
  }

  useEffect(() => {
    // 依序初始化，避免同時建立同一份綜合試算表。
    if (asset) void (async () => { await loadOrganizations(); if (!money) await loadMoney(); })().catch(fail);
  }, [asset]);

  async function load() {
    if (!initialized.current) {
      initialized.current = (backend instanceof SheetsBackend ? backend.init(['invest']) : backend.init())
        .catch((e) => { initialized.current = null; throw e; });
    }
    await initialized.current;
    const [next, draws] = await Promise.all([store.load(true), lottery.lotteries.load()]);
    setSnap(next);
    setLotteries(draws);
    setStatus('ready');
    if (loadedRoute.current) return;
    loadedRoute.current = true;
    if (requestedEvent) {
      const row = next.events.find((e) => e.id === requestedEvent);
      if (row) setEvent(row); else setError('找不到這筆投資紀錄');
    }
    if (viaMoney || oldMoney || next.events.some((e) => e.id === requestedEvent && needsMoney(e, next.assets))) await loadMoney();
  }

  async function run<T>(action: () => Promise<T>): Promise<T | undefined> {
    if (running.current) return;
    running.current = true;
    setBusy(true); setError(''); setNotice('');
    try { return await action(); } catch (err) { fail(err); }
    finally { running.current = false; setBusy(false); }
  }

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        if (auth) {
          await auth.prepare();
          if (!auth.isSignedIn()) { setStatus('connect'); return; }
        }
        await load();
      } catch (err) { setStatus('error'); fail(err); }
    })();
  }, []);

  useEffect(() => {
    if (tab !== 'stats' || !snap || quotesLoaded.current) return;
    quotesLoaded.current = true;
    void run(async () => {
      const result = await refreshQuotes(store, snap.assets);
      await load();
      if (result.failed) setNotice(`${result.failed} 檔未能更新，仍顯示上次的報價。可在「更多」手動補。`);
    });
  }, [tab, Boolean(snap)]);

  const openLottery = (view: LotteryView = { page: 'list' }) => {
    setEvent(null); setPlanDraft(null); setRebateFor(''); setAsset(null); setLotteryView(view); setTab('add'); setAddMode('lottery');
    if (!money) void run(async () => { await loadMoney(); });
  };
  const showLottery = (view: LotteryView) => { setLotteryView(view); window.scrollTo(0, 0); };
  const open = (row: InvestEvent) => {
    if (row.lotteryId) { openLottery({ page: 'detail', id: row.lotteryId }); return; }
    setEvent(row); setPlanDraft(null); setRebateFor(''); setTab('add'); setAddMode('investment');
    if (investDate(row)) setDay(investDate(row));
    if (needsMoney(row, snap?.assets ?? []) && !money) void run(async () => { await loadMoney(); });
  };
  const openAsset = (row: InvestAsset) => {
    setAsset(null); setAssetId(row.id); setMorePage('assets'); setTab('more');
  };
  const after = async (id: string, warning?: string) => {
    await load();
    setPlanDraft(null);
    if (warning) { setNotice(warning); return; }
    if (viaMoney && !oldMoney) {
      const row = (await store.load(true)).events.find((x) => x.id === id);
      if (row?.moneyId && !row.pending) { location.href = moneyUrl(row.moneyId); return; }
    }
    if (oldMoney) {
      await loadMoney();
      setEvent(null);
      setEditorVersion((n) => n + 1);
      setNotice('已儲存投資連結。可繼續補其他標的，或返回原記帳。');
      return;
    }
    setEvent(null); setAddMode(null); setTab('calendar');
  };
  const save = (draft: InvestEvent, cash: boolean) => void run(() => saveDraft(draft, cash));
  const saveDraft = async (draft: InvestEvent, cash: boolean) => {
    if (oldMoney && !draft.moneyId) {
      const ledger = money ?? await loadMoney();
      const txn = ledger.txns.find((t) => t.id === oldMoney);
      if (!txn) throw new Error('找不到原本的記帳交易');
      const account = ledger.accounts.find((a) => a.name === txn.account);
      const source = { ...draft, cashDate: txn.date, cashAccount: txn.account ?? '', cashCurrency: account?.currency ?? draft.cashCurrency };
      const id = await bridge.link(source, oldMoney);
      await after(id);
      return;
    }
    if (cash) {
      if (!money) await loadMoney();
      const result = await bridge.generate(draft);
      if (result.error) {
        await load();
        const saved = (await store.load(true)).events.find((e) => e.id === result.id);
        if (saved) setEvent(saved);
        setNotice(`投資已儲存，記帳待同步：${result.error}`);
        return;
      }
      await after(result.id);
    } else {
      await after(await bridge.saveStandalone(draft));
    }
  };
  const storeBrokers = async (changes: BrokerSettingsChange[]) => {
    await saveBrokerSettings(backend, changes);
    setBrokers(await loadBrokerSettings(backend));
  };
  const saveRebates = (rows: InvestEvent[], broker?: BrokerSettingsChange) => void run(async () => {
    const adding = !rows[0]?.id;
    if (adding) await store.addRebates(rows);
    else await saveDraft(rows[0], rows[0].moneyMode === 'generated');
    if (adding) {
      setDay(rows[0].cashDate);
      setRebateFor('');
      await load();
      setEvent(null); setAddMode(null); setTab('calendar');
    }
    if (broker) {
      try { await storeBrokers([broker]); }
      catch (error) { throw new Error(`折讓已儲存，但券商預設比例沒有更新：${error instanceof Error ? error.message : String(error)}`); }
    }
  });
  // 抽籤寫入後，買進、標的與記帳一起重讀。
  const lotteryRun = async <T,>(action: () => Promise<T>, message?: string) => {
    let result: T | undefined, done = false;
    await run(async () => {
      try { result = await action(); done = true; }
      finally { await load(); if (cashInitialized.current) await loadMoney(); }
      if (message) setNotice(message);
    });
    return done ? result : undefined;
  };
  const quickAsset = async (text: string, defaults?: Partial<InvestAsset>) => {
    let id: string | undefined;
    await run(async () => {
      const saved = await store.addAssetBySymbol(text, defaults);
      await load();
      id = saved;
    });
    return id;
  };
  const addOrganization = (name: string, kind = '證券') => run(async () => {
    // 名單與券商欄位來自綜合試算表，不需要先開記帳。
    if (!organizationInitialized.current) await loadOrganizations();
    await organizationInitialized.current;
    const org = await addSharedOrganization(backend, name, kind);
    if (org.archived || org.kind !== kind) throw new Error(`「${name}」已存在，但類別不是「${kind}」或已停用，請到綜合的店家／機構修改`);
    await loadOrganizations();
    if (money) setBrokers(await loadBrokerSettings(backend));
    return org.name;
  });
  const lotteryDone = (side: LotterySide, ids: string[], action: () => Promise<{ error?: string } | void>, message: string) => void (async () => {
    const result = await lotteryRun(async () => (await action()) ?? {});
    if (!result) return;
    setNotice(result.error ? `抽籤已儲存，${LOTTERY_SIDES[side]}記帳待同步：${result.error}` : message);
    if (addMode === 'cash') setBatchVersion((version) => version + 1);
    else showLottery({ page: 'detail', id: ids[0] });
  })();
  const lotteryCash = {
    onGenerate: (side: LotterySide, entries: Parameters<LotteryMoney['generate']>[1], details: Parameters<LotteryMoney['generate']>[2]) =>
      lotteryDone(side, entries.map((entry) => entry.id), () => lottery.generate(side, entries, details), `已將 ${entries.length} 筆抽籤${LOTTERY_SIDES[side]}產生為一筆記帳。`),
    onConfirm: (side: LotterySide, entries: Parameters<LotteryMoney['confirm']>[1], details: Parameters<LotteryMoney['confirm']>[2]) =>
      lotteryDone(side, entries.map((entry) => entry.id), () => lottery.confirm(side, entries, details), `已確認${LOTTERY_SIDES[side]}，可稍後產生記帳。`),
    onLink: (side: LotterySide, entries: Parameters<LotteryMoney['link']>[1], moneyId: string) =>
      lotteryDone(side, entries.map((entry) => entry.id), () => lottery.link(side, entries, moneyId), `已將 ${entries.length} 筆抽籤${LOTTERY_SIDES[side]}連到既有記帳。`),
  };
  const openPlans = () => {
    setEvent(null); setPlanDraft(null); setTab('add'); setAddMode('plans');
    if (!money) void run(async () => { await loadMoney(); });
  };
  const savePlan = async (plan: PlanInput, existing?: InvestPlan) => {
    let saved = false;
    await run(async () => {
      await store.savePlan(plan, existing);
      saved = true;
      await load();
      setNotice('已儲存投資計畫。');
    });
    return saved;
  };
  const linkPlan = async (rows: InvestEvent[], seriesId: string, periodId?: string) => {
    let saved = false;
    await run(async () => {
      await store.linkPlan(rows.map((row) => row.id), seriesId, periodId);
      saved = true;
      await load();
      setNotice(rows.length > 1 ? `已將 ${rows.length} 筆買進連結投資計畫。` : '已連結投資計畫。');
    });
    return saved;
  };
  const registerPlan = (plan: InvestPlan, item?: PlanItem) => void run(async () => {
    const ledger = money ?? await loadMoney();
    const planned = snap?.assets.find((row) => row.id === plan.asset);
    const account = ledger.accounts.find((row) => row.id === plan.accountId && !row.archived);
    const tradeDate = item?.dueDate ?? todayKey();
    const draft = { ...blankInvestEvent('buy', tradeDate), ...planEventDraft(plan, planned, tradeDate, item?.id) };
    setEvent(null); setRebateFor(''); setDay(tradeDate);
    setPlanDraft({ ...draft, cashAccount: account?.currency === draft.cashCurrency ? account.name : '' });
    setEditorVersion((n) => n + 1);
    setTab('add'); setAddMode('investment');
    window.scrollTo(0, 0);
  });
  const remove = (row: InvestEvent) => {
    if (!window.confirm(row.moneyMode === 'generated' ? '刪除投資及連動記帳？' : '刪除這筆投資紀錄？')) return;
    void run(async () => {
      if (row.moneyId && !money) await loadMoney();
      try { await bridge.remove(row); } finally { await load(); }
      if (viaMoney) { location.href = moneyUrl(); return; }
      setEvent(null); setAddMode(null); setTab('calendar');
    });
  };
  const retry = (row: InvestEvent) => void run(async () => {
    await loadMoney();
    if (row.removePending) await bridge.remove(row);
    else if (row.moneyMode === 'linked') await bridge.link(row, row.moneyId);
    else if (isInvestmentCashBatch(row.moneyId)) {
      try { await bridge.retryCashBatch(row.moneyId); } finally { await load(); }
      await loadMoney();
    }
    else {
      const result = await bridge.generate(row);
      if (result.error) { setNotice(`仍待同步：${result.error}`); return; }
    }
    setEvent(null); await load();
  });
  const asOf = todayKey();
  const positions = useMemo(() => snap && investPortfolio(snap.assets, snap.events, asOf), [snap, asOf]);
  // （2026-12-29 使用者決定：勾選「不納入一般投資統計」的標的，整檔從一般統計排除；成本仍以完整交易計算。）
  const general = useMemo(() => {
    if (!snap || !positions) return null;
    const excluded = new Set(snap.assets.filter((row) => row.excludeStats).map((row) => row.id));
    if (!excluded.size) return { snap, positions };
    return { snap: { ...snap, assets: snap.assets.filter((row) => !excluded.has(row.id)), events: snap.events.filter((row) => !excluded.has(row.asset)) },
      positions: { ...positions, positions: new Map([...positions.positions].filter(([id]) => !excluded.has(id))) } };
  }, [snap, positions]);
  const active = snap?.events.filter((e) => !e.removePending) ?? [];
  const selectedAsset = snap?.assets.find((row) => row.id === assetId);
  const pendingLotteries = new Map<string, { label: string; retry: () => Promise<unknown> }>();
  for (const l of lotteries) {
    const symbol = snap?.assets.find((row) => row.id === l.asset)?.symbol ?? '';
    if (l.removePending) { pendingLotteries.set(l.id, { label: `刪除抽籤 · ${symbol}`, retry: () => lottery.remove(l.id) }); continue; }
    for (const side of ['charge', 'refund'] as const) {
      if (!(side === 'charge' ? l.chargePending : l.refundPending)) continue;
      const moneyId = sideMoneyId(l, side), linked = sideMode(l, side) === 'linked';
      pendingLotteries.set(moneyId, { label: `抽籤${LOTTERY_SIDES[side]}記帳 · ${symbol}`, retry: () => linked ? lottery.retryLink(moneyId, side) : lottery.retry(moneyId, side) });
    }
  }
  const shownLotteries = lotteries.filter((l) => !l.removePending);
  const pendingBatches = new Set<string>();
  const pending = snap?.events.filter((e) => {
    if (!e.pending) return false;
    if (!isInvestmentCashBatch(e.moneyId)) return true;
    if (pendingBatches.has(e.moneyId)) return false;
    pendingBatches.add(e.moneyId);
    return true;
  }) ?? [];
  const oldTxn = money?.txns.find((txn) => txn.id === oldMoney);
  const linkedTxn = oldTxn ?? money?.txns.find((txn) => txn.id === event?.moneyId);
  const moneyGroup = linkedTxn ? investmentsForMoney(active, linkedTxn.id) : [];
  const oldCategory = oldTxn?.lines.find((line) => line.kind === '收入')?.category;
  const reminders = snap ? planReminders({ ...snap, events: active }) : [];
  const editor = event ?? planDraft ?? {
    ...blankInvestEvent(oldTxn?.direction === '入' ? oldCategory?.includes('配息') ? 'dividend' : 'redeem' : 'buy', oldMoney ? '' : day),
    cashDate: oldTxn?.date ?? (viaMoney ? day : ''), cashAmount: oldTxn?.direction === '入' ? oldTxn.amount : null, cashAccount: oldTxn?.account ?? '',
    cashCurrency: money?.accounts.find((a) => a.name === oldTxn?.account)?.currency ?? 'TWD',
  };
  const eventAsset = snap?.assets.find((row) => row.id === event?.asset);
  const rebateSource = event && (event.kind === 'rebate' ? active.find((row) => row.id === event.sourceEvent)
    : rebateFor === event.id && canRebate(event, eventAsset) ? event : undefined);
  const plansView = snap && <InvestmentPlans snap={snap} money={money} brokers={brokers} busy={busy} onSave={savePlan} onLink={linkPlan} onRegister={registerPlan} onOpen={open}
    onSkip={(item, skipped) => void run(async () => { await store.skipPlanPeriod(item.id, skipped); await load(); })} />;
  const changeTab = (next: Tab) => {
    setPlanDraft(null);
    setRebateFor('');
    setTab(next);
    setAsset(null);
    if (next !== 'add') { setEvent(null); setAddMode(null); }
    if (next === 'more') { setMorePage(null); setAssetId(''); }
    if (next !== tab) window.scrollTo(0, 0);
  };
  return <div className="app invest-app">
    <header className="topbar">
      <AppSwitcher current={params.has('investEditor') ? 'money' : 'invest'} homeUrl={home} date={day} />
      <h1>{params.has('investEditor') ? '記帳 · 投資交易' : '投資'}</h1>
      {/* 2026-12-10 使用者決定：電腦版分頁在頁首，手機版分頁在底部。 */}
      <AppTabs items={tabs} current={tab} placement="top" onChange={changeTab} />
      <button type="button" className="icon-btn" aria-label="重新整理" title="重新整理"
        disabled={busy || status !== 'ready'} onClick={() => void run(async () => { await load(); if (cashInitialized.current) await loadMoney(); })}>
        <span className={busy ? 'spin' : ''}><Icon name="refresh" /></span>
      </button>
    </header>
    {error && status !== 'connect' && <p role="alert" className="msg error">{error}</p>}
    {notice && <p role="status" className="msg warn">{notice}</p>}
    {status === 'loading' && <p className="card">讀取投資資料中…</p>}
    {status === 'connect' && <GoogleConnectPrompt busy={busy} error={error} onConnect={() => run(async () => { await auth?.signIn(); await load(); })} />}
    {status === 'error' && <button className="btn" onClick={() => void run(load)}>重試</button>}
    {status === 'ready' && snap && <>
      {viaMoney && <p className="hint"><a className="invest-link" href={moneyUrl()}>回記帳 APP</a></p>}
      {pendingLotteries.size > 0 && <section className="card"><h2>抽籤待同步</h2>{[...pendingLotteries].map(([id, item]) =>
        <div className="invest-actions" key={id}><span>{item.label}</span><button className="btn" disabled={busy} onClick={() => void lotteryRun(async () => {
          if (!cashInitialized.current) await loadMoney();
          await item.retry();
        }, '已完成同步。')}>重試同步</button></div>)}</section>}
      {pending.length > 0 && <section className="card"><h2>待同步</h2>{pending.map((e) =>
        <div className="invest-actions" key={e.id}><span>{isInvestmentCashBatch(e.moneyId) ? '合併記帳'
          : `${INVEST_KINDS[e.kind]} · ${snap.assets.find((a) => a.id === e.asset)?.symbol ?? ''}`}</span>
          <button className="btn" disabled={busy} onClick={() => retry(e)}>重試{e.removePending ? '刪除' : '同步'}</button></div>)}</section>}
      {/* （2026-12-29 使用者決定：到期前依各計畫設定提醒，逾期持續提醒至完成或跳過。） */}
      {reminders.length > 0 && !viaMoney && !oldMoney && (tab === 'calendar' || (tab === 'add' && !addMode)) && <div className="invest-plan-reminders">
        {reminders.map((item) => <button type="button" key={item.id} className="msg warn with-icon" onClick={openPlans}><Icon name="calendar" size={18} className="inline-icon" />
          <span>{item.plan.name} · {item.dueDate} {planStatusText[item.status]} · 預計扣款 {fmtMoney(item.plan.amount + item.plan.fee, item.plan.currency)}</span></button>)}
      </div>}
      {tab === 'add' && <>
        {!addMode && <div className="invest-add-menu">
          <WeekDateStrip selected={day} setDate={setDay} />
          <h2>新增投資紀錄</h2>
          <div className="entry-card-grid">
          <button type="button" disabled={busy} onClick={() => {
            setEvent(null); setPlanDraft(null); setEditorVersion((n) => n + 1); setAddMode('investment');
            if (!money) void run(async () => { await loadMoney(); });
          }}><Icon name="trend" /><b>新增投資</b><small>填寫股票、基金或保單交易</small></button>
          <button type="button" disabled={busy} onClick={() => {
            setEvent(null); setAddMode('cash');
            if (!money) void run(async () => { await loadMoney(); });
          }}><Icon name="wallet" /><b>產生記帳</b><small>合併扣款或連到既有記帳</small></button>
          <button type="button" disabled={busy} onClick={openPlans}><Icon name="calendar" /><b>投資計畫</b><small>定期定額與定額不定期</small></button>
          <button type="button" disabled={busy} onClick={() => openLottery()}><Icon name="tag" /><b>股票抽籤</b><small>申購、開獎、退款與入帳</small></button>
          </div>
        </div>}
        {addMode && !viaMoney && !oldMoney && !event &&
          <button type="button" className="link more-back" onClick={() => { setPlanDraft(null); setAddMode(null); }}><Icon name="left" size={18} /> 更換項目</button>}
        {addMode === 'plans' && plansView}
        {addMode === 'lottery' && <LotteryManager snap={snap} lotteries={shownLotteries} money={money} brokers={brokers} defaults={money?.settings.lottery ?? DEFAULT_LOTTERY_SETTINGS}
          day={day} busy={busy} view={lotteryView} setView={showLottery} moneyUrl={moneyUrl} {...lotteryCash}
          onSave={async (draft) => {
            const result = await lotteryRun(() => lottery.save(draft), '已儲存股票抽籤。');
            if (result?.error) setNotice(`抽籤已儲存，記帳待同步：${result.error}`);
            return result?.id;
          }}
          onSaveMany={async (rows) => {
            const result = await lotteryRun(() => lottery.saveMany(rows), `已儲存 ${rows.length} 筆抽籤結果。`);
            if (result?.error) setNotice(`抽籤已儲存，記帳待同步：${result.error}`);
            return !!result;
          }}
          onCancelCash={(l, side) => {
            const linked = sideMode(l, side) === 'linked';
            if (!window.confirm(linked ? '解除和既有記帳的連結？記帳會保留。' : '取消這筆抽籤產生的記帳？合併記帳只會移除這檔的明細，抽籤紀錄會保留。')) return;
            void lotteryRun(() => lottery.cancel(l.id, side), linked ? '已解除連結。' : '已取消記帳，可再次產生。');
          }}
          onRemove={(l) => {
            if (!window.confirm('刪除這筆抽籤？由它產生的記帳明細和股票買進會一起刪除，手動連結的記帳會保留。')) return;
            void (async () => { if (await lotteryRun(async () => { await lottery.remove(l.id); return true; }, '已刪除抽籤。')) showLottery({ page: 'list' }); })();
          }}
          onQuickAsset={(text, broker) => quickAsset(text, { kind: 'stock', currency: 'TWD', market: 'TW', account: broker, excludeStats: true })}
          onAddBroker={addOrganization} onOpenAsset={openAsset} onLoadMoney={() => void run(async () => { await loadMoney(); })} />}
        {addMode === 'cash' && <CashBatch key={batchVersion} snap={snap} money={money} busy={busy} lotteries={shownLotteries} lotteryCash={lotteryCash}
          onOpenLottery={(id) => openLottery({ page: 'detail', id })}
          onLoadMoney={() => void run(async () => { await loadMoney(); })}
          onCancel={() => setAddMode(null)}
          onEdit={(id) => { const row = active.find((e) => e.id === id); if (row) open(row); }}
          onConfirm={(ids, date, account, categories, details) => void run(async () => {
            try {
              await bridge.generateCashBatch(ids, date, account, categories, details);
              setBatchVersion((version) => version + 1);
              setNotice(`已將 ${ids.length} 筆投資產生為一筆記帳。`);
            } finally { await load(); }
            await loadMoney();
          })}
          onLink={(ids, date, id) => void run(async () => {
            try {
              await bridge.linkCashBatch(ids, id, date);
              setBatchVersion((version) => version + 1);
              setNotice(`已將 ${ids.length} 筆投資連到既有記帳。`);
            } finally { await load(); }
            await loadMoney();
          })} />}
        {addMode === 'investment' && <>
        {linkedTxn && <MoneySummary txn={linkedTxn} money={money!} group={moneyGroup} assets={snap.assets}
          busy={busy} onOpen={open} onAllocate={() => {
            if (!window.confirm('依已連結的買進重建這筆扣款的支出明細？銀行實扣金額會保留。')) return;
            void run(async () => { await bridge.allocatePurchases(linkedTxn.id); await loadMoney(); setNotice('已分列買進明細。'); });
          }} />}
        {oldMoney && !linkedTxn && <p className="hint">{money ? '找不到原本的記帳交易。' : '讀取記帳摘要中…'}</p>}
        {event?.moneyId && !event.pending && !linkedTxn && <div className="invest-actions">
          <a className="invest-link" href={moneyUrl(event.moneyId)}>查看記帳</a></div>}
        {oldMoney && !event && <section className="card"><h2>從既有記帳連到投資</h2><ul className="invest-list">
          {active.filter((e) => !e.moneyId && (!moneyGroup.length || (e.kind === moneyGroup[0].kind && (e.kind === 'buy' || e.kind === 'rebate')))).map((row) => <li key={row.id}><button type="button"
            onClick={() => void run(async () => { await bridge.link(row, oldMoney); await after(row.id); })}>
            {investDate(row)} · {snap.assets.find((a) => a.id === row.asset)?.symbol} · {INVEST_KINDS[row.kind]}</button></li>)}
        </ul></section>}
        {event && isInvestmentCashBatch(event.moneyId) && !event.pending && <div className="invest-actions">
          <button className="btn danger" type="button" disabled={busy} onClick={() => {
            if (!window.confirm('取消這組產生的記帳？投資紀錄會保留，可重新勾選。')) return;
            void run(async () => {
              await bridge.cancelCashBatch(event.moneyId);
              await after(event.id);
              await loadMoney();
            });
          }}>取消產生的記帳</button>
        </div>}
        {event && !event.pending && event.kind !== 'rebate' && !rebateSource && canRebate(event, eventAsset) &&
          <RebateSummary source={event} asset={eventAsset!} events={active} busy={busy} onOpen={open} onAdd={() => {
            setRebateFor(event.id);
            if (!money) void run(async () => { await loadMoney(); });
          }} />}
        {event && !event.pending && rebateSource && eventAsset && <RebateForm key={`${event.id}:${event.moneyId}`}
          source={rebateSource} initial={event.kind === 'rebate' ? event : undefined} asset={eventAsset} assets={snap?.assets ?? []} events={active}
          money={money} brokers={brokers} busy={busy} onSave={saveRebates} onOpenSource={() => open(rebateSource)}
          onCancel={() => {
            if (event.kind !== 'rebate') { setRebateFor(''); return; }
            setEvent(null); setTab('calendar');
          }}
          onUnlink={(row) => void run(async () => { await bridge.unlink(row); await after(row.id); })} onRemove={remove} />}
        {event?.kind === 'rebate' && !event.pending && !rebateSource && <section className="card">
          <p className="msg warn">找不到這筆折讓的原股票交易。</p>
          <button type="button" className="btn danger" disabled={busy} onClick={() => remove(event)}>刪除折讓</button></section>}
        {(!oldMoney || oldTxn) && !event?.pending && !rebateSource && event?.kind !== 'rebate' && <Editor key={event ? `${event.id}:${event.pending}:${event.moneyId}` : `new:${editorVersion}:${oldTxn?.id ?? ''}`}
          initial={editor} day={day} onDate={setDay} snap={snap} money={money} brokers={brokers}
          busy={busy} fromMoney={viaMoney} linking={!!oldMoney} onSave={save}
          onQuickAsset={(text) => quickAsset(text)}
          onCancel={() => {
            setEvent(null);
            if (oldMoney) setEditorVersion((n) => n + 1);
            else if (planDraft) { setPlanDraft(null); setAddMode('plans'); }
            else if (event || viaMoney) setTab('calendar');
            else setAddMode(null);
          }}
          onUnlink={(row) => void run(async () => { await bridge.unlink(row); await after(row.id); })}
          onRemove={remove} />}
        </>}
      </>}
      {tab === 'calendar' && <>
        <InvestmentCalendar day={day} setDate={setDay} events={active} lotteries={shownLotteries} />
        {positions && <DayInvestmentList day={day} snap={snap} shortages={positions.shortages} onOpen={open}
          lotteries={shownLotteries} onOpenLottery={(id) => openLottery({ page: 'detail', id })} />}
      </>}
      {tab === 'stats' && positions && general && <>
        <nav className="seg invest-stats-tabs" aria-label="投資統計">{statsTabs.map((item) => <button type="button" key={item}
          aria-pressed={statsTab === item} className={statsTab === item ? 'active' : ''} onClick={() => setStatsTab(item)}>{item}</button>)}</nav>
        {(statsTab === '持有成分' || statsTab === '目前持有' || statsTab === '股票抽籤') && <div className="invest-actions"><button className="btn" disabled={busy} onClick={() => void run(async () => {
          const result = await refreshQuotes(store, snap.assets, true); await load();
          setNotice(`已更新 ${result.updated} 檔；${result.failed} 檔未能更新。`);
        })}>更新估值</button></div>}
        {statsTab === '持有成分' && <InvestmentAllocation positions={[...general.positions.positions.values()]} />}
        {statsTab === '目前持有' && <Positions snap={general.snap} portfolio={general.positions} onAsset={openAsset} />}
        {statsTab === '現金股利' && <DividendTotals snap={general.snap} />}
        {statsTab === '已實現損益與配息' && <RealizedResults snap={general.snap} portfolio={general.positions} through={asOf} selectedId={realizedAssetId}
          onSelect={setRealizedAssetId} onOpen={open} />}
        {statsTab === '股票抽籤' && <LotteryStats snap={snap} lotteries={shownLotteries} portfolio={positions} onAsset={openAsset} />}
      </>}
      {tab === 'more' && <>
        {!morePage && <nav className="app-menu-rows" aria-label="更多功能">
          <MoreMenuRow icon="trend" title="標的與保單" detail="股票、基金和保單持有紀錄" onClick={() => setMorePage('assets')} />
          <MoreMenuRow icon="calendar" title="投資計畫" detail="定期定額與定額不定期，扣款週期與提醒" onClick={() => {
            setMorePage('plans');
            if (!money) void run(async () => { await loadMoney(); });
          }} />
          <MoreMenuRow icon="bank" title="券商設定" detail="預設交割帳戶與手續費折讓比例" onClick={() => {
            setMorePage('brokers');
            if (!money) void run(loadMoney);
          }} />
          <MoreMenuRow icon="tag" title="股票抽籤設定" detail="預設股數、費用與常用券商" onClick={() => {
            setMorePage('lottery');
            if (!money) void run(loadMoney);
          }} />
          <MoreMenuRow icon="settings" title="記帳分類設定" detail="產生新記帳的預設收入與支出分類" onClick={() => {
            setMorePage('categories');
            if (!money) void run(loadMoney);
          }} />
          <MoreMenuRow icon="clipboard" title="資料與試算表" detail="查看投資資料和估值來源" onClick={() => setMorePage('data')} />
          <VersionMenuRow />
        </nav>}
        {morePage && !assetId && !asset && <button type="button" className="link more-back" onClick={() => setMorePage(null)}>
          <Icon name="left" size={18} /> 返回更多
        </button>}
        {morePage === 'assets' && positions && !asset && (selectedAsset
          ? <AssetDetail key={selectedAsset.id} asset={selectedAsset} position={positions.positions.get(selectedAsset.id)} day={day}
            snap={snap} shortages={positions.shortages} onOpen={open} onEdit={() => setAsset(selectedAsset)} onBack={() => setAssetId('')} />
          : <AssetDirectory assets={snap.assets} positions={positions.positions} onOpen={openAsset} onNew={() => setAsset({ ...blankAsset })} />)}
        {morePage === 'plans' && plansView}
        {morePage === 'brokers' && (money
          ? <BrokerSettingsView brokers={brokers} assets={snap.assets} accounts={money.accounts} busy={busy} onSave={(changes) => void run(async () => {
            await storeBrokers(changes);
            setNotice('已儲存券商設定。');
          })} />
          : <section className="card"><h2>券商設定</h2>
            {busy ? <p className="hint">讀取券商與帳戶中…</p>
              : <button type="button" onClick={() => void run(loadMoney)}>重試讀取券商與帳戶</button>}
          </section>)}
        {morePage === 'lottery' && (money
          ? <LotterySettings defaults={money.settings.lottery ?? DEFAULT_LOTTERY_SETTINGS} brokers={brokers} accounts={money.accounts.filter((row) => row.currency === 'TWD')} busy={busy} onAddBroker={addOrganization}
            onSave={(defaults, broker) => void run(async () => {
              await bridge.money.saveLotterySettings(defaults);
              if (broker) await storeBrokers([broker]);
              await loadMoney();
              setNotice('已儲存股票抽籤設定。');
            })} />
          : <section className="card"><h2>股票抽籤設定</h2>
            {busy ? <p className="hint">讀取設定與帳戶中…</p>
              : <button type="button" onClick={() => void run(loadMoney)}>重試讀取設定與帳戶</button>}
          </section>)}
        {morePage === 'categories' && (money
          ? <InvestmentCategorySettings money={money} busy={busy} onSave={async (defaults) => {
            await run(async () => {
              await bridge.money.saveInvestmentCategoryDefaults(defaults);
              setMoney((current) => current ? { ...current, settings: { ...current.settings, ...defaults } } : current);
              setNotice('已儲存記帳分類設定。');
            });
          }} />
          : <section className="card"><h2>記帳分類設定</h2>
            {busy ? <p className="hint">讀取記帳分類中…</p>
              : <button type="button" onClick={() => void run(loadMoney)}>重試讀取記帳分類</button>}
          </section>)}
        {morePage === 'data' && <section className="card"><h2>資料與試算表</h2>
          {backend.fileUrl('invest') && <a className="invest-link" target="_blank" rel="noreferrer" href={backend.fileUrl('invest')!}>開啟投資試算表</a>}
          {backend.fileUrl('invest') && <p className="hint">補登舊交易請將資料貼成純值到 investEvents，填交易種類、investAssets 的標的編號與成交日或入帳日，再回 APP 重新整理。</p>}
          {backend.fileUrl('invest') && <p className="hint">首次自動查基金淨值時，若 investFundQuotes 顯示外部資料授權提示，可在試算表允許存取，再回來更新估值。</p>}
          {!backend.fileUrl('invest') && <p className="hint">目前使用本機資料。</p>}
        </section>}
      </>}
      {asset && <AssetForm key={asset.id || 'new'} initial={asset} close={() => setAsset(null)} busy={busy} organizations={organizations} accounts={money?.accounts}
        currencies={[...COMMON_CURRENCIES, ...snap.assets.map((item) => item.currency), ...(money?.accounts.map((account) => account.currency) ?? [])]}
        addOrganization={addOrganization} save={(a) => void run(async () => {
        const id = await store.saveAsset(a); setAssetId(id); setAsset(null); await load();
      })} />}
    </>}
    <AppTabs items={tabs} current={tab} placement="bottom" onChange={changeTab} />
  </div>;
}

function MoneySummary({ txn, money, group, assets, busy, onOpen, onAllocate }: {
  txn: Txn; money: MoneySnapshot; group: InvestEvent[]; assets: InvestAsset[];
  busy: boolean; onOpen: (event: InvestEvent) => void; onAllocate: () => void;
}) {
  const bank = money.accounts.find((account) => account.name === txn.account);
  const net = txn.origCurrency && bank?.currency === 'TWD' ? txn.twdAmount : txn.amount;
  return <section className="card">
    <h2>原記帳摘要</h2>
    <p>{txn.date} · {txn.account || '帳戶未填'} · {txn.direction === '入' ? '實收' : '實扣'} {formatInvestmentAmount(net, bank?.currency ?? txnCurrency(txn, money.accounts))}</p>
    {txn.note && <p className="hint">{txn.note}</p>}
    {group.length > 0 && <ul className="invest-list">{group.map((event) => {
      const asset = assets.find((row) => row.id === event.asset);
      return <li key={event.id}><button type="button" onClick={() => onOpen(event)}>
        {asset?.symbol} {asset?.name} · {INVEST_KINDS[event.kind]}{event.pending ? '（待同步）' : ''}
      </button></li>;
    })}</ul>}
    {oldMoney && txn.direction === '出' && <p className="hint">同一筆扣款買多檔時，請分別填各標的的實扣金額。</p>}
    <div className="invest-actions">
      <a className="invest-link" href={moneyUrl(txn.id)}>查看原記帳</a>
      {group.length > 1 && txn.direction === '出' && !isInvestmentCashBatch(txn.id) &&
        <button className="btn" type="button" disabled={busy} onClick={onAllocate}>按標的分列記帳明細</button>}
    </div>
  </section>;
}

function EventList({ title, rows, snap, portfolio, onOpen }: {
  title: string; rows: InvestEvent[]; snap: InvestSnapshot; portfolio: ReturnType<typeof investPortfolio>; onOpen: (event: InvestEvent) => void;
}) {
  return <section className="invest-gain-detail"><h3>{title}</h3>{rows.length ? <ul className="invest-list">
    {rows.map((e) => {
      const a = snap.assets.find((a) => a.id === e.asset);
      const gain = portfolio.gains.get(e.id);
      const hint = dividendHint(e, snap);
      const forecast = a && e.kind === 'dividend' && e.cashAmount == null
        ? dividendEstimate(e, dividendEligibility(e, snap.assets, snap.events), a) : null;
      return <li key={e.id}><button type="button" onClick={() => onOpen(e)}>
        <strong>{e.kind === 'dividend' ? e.cashDate || '發放日待補' : investDate(e)} · {INVEST_KINDS[e.kind]} · {a?.symbol} {a?.name}</strong>
        <small>{e.quantity != null ? `${format(e.quantity)} ${a?.kind === 'stock' ? '股' : '單位'}` : ''}
          {e.cashAmount != null ? ` · ${formatInvestmentAmount(e.cashAmount, e.cashCurrency)}` : ''}
          {forecast != null ? ` · 推算實收 ${formatInvestmentAmount(forecast, e.cashCurrency || '幣別待補')}` : ''}
          {gain?.native != null ? ` · 損益 ${formatInvestmentAmount(gain.native, a?.currency)}` : ''}
          {gain?.twd != null && a?.currency !== 'TWD' ? ` · 台幣損益 ${fmtMoney(gain.twd)}` : ''}</small>
        {hint.startsWith('股數待核對') && <span className="msg warn">{hint}</span>}
        {e.kind === 'dividend' && !e.moneyId && <span className={e.cashDate && e.cashDate <= todayKey() ? 'msg warn' : 'hint'}>尚未連結記帳</span>}
        {e.kind === 'switch' && !e.secondQuantity && <small>待補換入</small>}
        {portfolio.shortages.has(e.id) && <small>買進資料待補，損益尚未計算</small>}
        {!e.tradeDate && e.kind !== 'dividend' && <small>成交日未提供</small>}
      </button></li>;
    })}
  </ul> : <p className="hint">沒有紀錄</p>}</section>;
}

function RealizedResults({ snap, portfolio, through, selectedId, onSelect, onOpen }: {
  snap: InvestSnapshot; portfolio: ReturnType<typeof investPortfolio>; through: string;
  selectedId: string; onSelect: (id: string) => void; onOpen: (event: InvestEvent) => void;
}) {
  const rows = useMemo(() => investRealizedResults(snap.assets, snap.events, through, portfolio.gains), [snap, through, portfolio.gains]);
  const maxPositive = Math.max(0, ...rows.map((row) => Math.max(0, row.saleGain) + Math.max(0, row.dividend)));
  const maxNegative = Math.max(0, ...rows.map((row) => -Math.min(0, row.saleGain) - Math.min(0, row.dividend)));
  const range = maxPositive + maxNegative || 1;
  const zero = maxNegative / range * 100;
  const amount = (value: number, missing: number) => missing ? `${fmtMoney(value)}（${missing} 筆待補）` : fmtMoney(value);
  return <>
    <section className="card">
      <h2>已實現損益與配息</h2>
      <p className="hint">歷史累計至 {through} ・ 台幣</p>
      {rows.length ? <>
        <div className="invest-gain-legend"><span><i className="gain-sale" />賣出／贖回損益</span><span><i className="gain-dividend" />現金配息</span></div>
        {rows.some((row) => row.total == null) && <p className="hint warn">有資料待補的標的先顯示已計算的金額，合計待補齊後才顯示。</p>}
        <div className="invest-gain-axis" aria-hidden="true"><span style={{ left: `${zero}%` }}>0</span></div>
        <ul className="invest-gain-list">{rows.map((row) => {
          const saleWidth = Math.abs(row.saleGain) / range * 100;
          const dividendWidth = Math.abs(row.dividend) / range * 100;
          const saleLeft = row.saleGain >= 0 ? zero : zero - saleWidth;
          const dividendLeft = row.dividend >= 0 ? zero + Math.max(0, row.saleGain) / range * 100
            : zero + Math.min(0, row.saleGain) / range * 100 - dividendWidth;
          return <li key={row.asset.id}><button type="button" className="invest-gain-row" aria-expanded={row.asset.id === selectedId}
            onClick={() => onSelect(row.asset.id === selectedId ? '' : row.asset.id)}>
            <span className="invest-gain-heading"><strong>{row.asset.symbol} {row.asset.name}<small>{row.asset.account || '券商／保管帳戶待補'}</small></strong>
              <b className={row.total == null ? 'muted' : row.total < 0 ? 'danger-text' : ''}>{row.total == null ? '合計待補' : fmtMoney(row.total)} <Icon name={row.asset.id === selectedId ? 'up' : 'down'} size={16} /></b></span>
            <span className="invest-gain-track" aria-hidden="true">
              <i className="invest-gain-zero" style={{ left: `${zero}%` }} />
              {saleWidth > 0 && <i className="gain-sale" style={{ left: `${saleLeft}%`, width: `${saleWidth}%` }} />}
              {dividendWidth > 0 && <i className="gain-dividend" style={{ left: `${dividendLeft}%`, width: `${dividendWidth}%` }} />}
            </span>
            <span className="invest-gain-amounts"><span>賣出／贖回 {amount(row.saleGain, row.saleMissing)}</span><span>配息 {amount(row.dividend, row.dividendMissing)}</span></span>
          </button>
            {row.asset.id === selectedId && <EventList title="相關交易明細" rows={row.events} snap={snap} portfolio={portfolio} onOpen={onOpen} />}
          </li>;
        })}</ul>
      </> : <p className="hint">目前沒有已實現損益與配息紀錄。</p>}
    </section>
  </>;
}

function DividendTotals({ snap }: { snap: InvestSnapshot }) {
  const totals = new Map<string, { actual: number; estimate: number; missing: number }>();
  for (const e of snap.events) {
    if (e.kind !== 'dividend' || e.removePending || !e.cashDate || e.cashDate > todayKey()) continue;
    const asset = snap.assets.find((a) => a.id === e.asset);
    const currency = e.cashCurrency || asset?.currency || '幣別待補';
    const amounts = totals.get(currency) ?? { actual: 0, estimate: 0, missing: 0 };
    if (e.cashAmount != null) amounts.actual += e.cashAmount;
    else {
      const estimate = asset && dividendEstimate(e, dividendEligibility(e, snap.assets, snap.events), asset);
      if (estimate == null) amounts.missing++;
      else amounts.estimate += estimate;
    }
    totals.set(currency, amounts);
  }
  return <section className="card"><h2>現金股利</h2>
    {totals.size ? [...totals].map(([currency, a]) => <p key={currency}>確認實收 {formatInvestmentAmount(a.actual, currency)}
      {a.estimate > 0 && ` · 另有推算 ${formatInvestmentAmount(a.estimate, currency)}`}{a.missing > 0 && ` · 待補金額 ${a.missing} 筆`}</p>)
      : <p className="hint">還沒有已到發放日的股利</p>}
  </section>;
}

function Positions({ snap, portfolio, onAsset }: {
  snap: InvestSnapshot; portfolio: ReturnType<typeof investPortfolio>; onAsset: (a: InvestAsset) => void;
}) {
  const list = [...portfolio.positions.values()].filter((p) => p.quantity > 0 || p.incomplete);
  const policies = new Map<string, string[]>();
  for (const a of snap.assets.filter((a) => a.kind === 'policy')) {
    const key = a.account || a.symbol;
    policies.set(key, [...(policies.get(key) ?? []), a.id]);
  }
  return <>
    <section className="card"><h2>目前持有</h2>{!list.length && <p>還沒有持有部位</p>}
      {assetKinds.map(({ kind, label }) => {
        const group = list.filter((p) => p.asset.kind === kind);
        return group.length > 0 && <section key={kind} className="invest-trade-group"><h3>{label}</h3>
        <ul className="app-row-list">{group.map((p) => {
        const a = p.asset;
        const value = a.quote == null ? null : p.quantity * a.quote;
        const twd = marketValueTwd(p);
        const average = p.cost != null && p.quantity > 0 ? p.cost / p.quantity : null;
        const displayTotal = (amount: number | null) => a.currency ? fmtMoney(amount, a.currency) : format(amount);
        return <li key={a.id}><button type="button" className="app-row" onClick={() => onAsset(a)}>
          <span className="app-row-main"><strong>{a.symbol} {a.name}</strong>
          <small>{a.account || '券商／保管帳戶待補'}</small>
          <small>{!a.currency && '幣別待補 · '}成本 {displayTotal(p.cost)} · 平均 {fmtMoney(average, a.currency, !!a.currency, 5)} ·
            市值 {displayTotal(value)} · 帳面損益 {displayTotal(value == null || p.cost == null ? null : value - p.cost)}</small>
          {a.currency !== 'TWD' && <small>約合台幣 · 成本 {fmtMoney(p.twdCost)} · 市值 {fmtMoney(twd)} · 帳面損益 {fmtMoney(twd == null || p.twdCost == null ? null : twd - p.twdCost)}</small>}
          <small>價格／淨值 {format(a.quote)} · {a.quoteDate || '未更新'} · {a.quoteSource || '無來源'}{a.kind === 'policy' && ` · 單位數更新至 ${p.lastDate}`}</small>
          {a.quoteFx != null && a.currency !== 'TWD' && <small>估值匯率 {a.quoteFx} · {a.quoteFxDate || '日期未填'}</small>}
          {p.incomplete && <span className="msg warn">買進資料待補</span>}
          {p.quantity > 0 && (twd == null || a.kind === 'pending') && <small className="invest-row-alert">待估值</small>}
          </span>
          <span className="app-row-value">{format(p.quantity)} {a.kind === 'stock' ? '股' : '單位'}</span>
        </button></li>;
      })}</ul></section>;
      })}
    </section>
    {[...policies].map(([name, ids]) => {
      const rows = snap.events.filter((e) => ids.includes(e.asset) && !e.removePending && investDate(e) <= todayKey());
      const totals = (condition: (e: InvestEvent) => boolean) => rows.filter(condition).reduce((sum, e) => {
        const a = snap.assets.find((a) => a.id === e.asset);
        const amount = e.cashCurrency === 'TWD' && e.cashAmount != null ? e.cashAmount
          : a?.currency === 'TWD' ? e.originalAmount : e.fx && e.originalAmount != null ? e.originalAmount * e.fx : null;
        return sum == null || amount == null ? null : sum + amount;
      }, 0 as number | null);
      const valuation = ids.map((id) => portfolio.positions.get(id)).reduce((sum, p) => {
        if (!p || p.quantity === 0) return sum;
        const rate = p.asset.currency === 'TWD' ? 1 : p.asset.quoteFx;
        return sum == null || p.asset.quote == null || rate == null || p.incomplete ? null : sum + p.quantity * p.asset.quote * rate;
      }, 0 as number | null);
      return <section className="card" key={name}><h2>{name}</h2><p>已繳保費 {fmtMoney(totals((e) => e.kind === 'premium'))}</p>
        <p>加值回饋 {fmtMoney(totals((e) => e.kind === 'bonus'))}</p>
        <p>保單內扣費用 {fmtMoney(totals((e) => e.kind === 'insuranceCost' || e.kind === 'policyFee'))}</p>
        <p>目前保單估算價值 {fmtMoney(valuation)}</p></section>;
    })}
  </>;
}

function AssetForm({ initial, close, save, busy, organizations, accounts, currencies, addOrganization }: {
  initial: InvestAsset; close: () => void; save: (a: InvestAsset) => void; busy: boolean;
  organizations: SharedOrganization[]; accounts?: Account[]; addOrganization: (name: string, kind?: string) => Promise<string | undefined>;
  currencies: string[];
}) {
  const [a, set] = useState(initial);
  // （2026-12-29 使用者決定：股票／ETF 只選「證券」類機構；基金可選「銀行」或「證券」，新增時選擇類別。）
  const kinds = a.kind === 'stock' ? ['證券'] : ['證券', '銀行'];
  const chosenOrg = organizations.find((org) => org.name === a.account);
  const wrongKind = a.kind !== 'policy' && chosenOrg && !kinds.includes(chosenOrg.kind ?? '');
  const dividendAccount = accounts?.find((account) => account.id === a.dividendAccountId);
  const field = (key: 'symbol' | 'name' | 'account' | 'market' | 'quoteUrl' | 'quoteDate' | 'quoteFxDate', title: string, type = 'text') =>
    <label className={key === 'quoteUrl' && a.kind === 'fund' ? 'field invest-quote-url' : 'field'}>{title}<input type={type} value={a[key]} onChange={(e) => set({ ...a, [key]: e.currentTarget.value })} /></label>;
  return <form className="card" onSubmit={(ev) => { ev.preventDefault(); save(a); }}>
    <h2>{initial.id ? '編輯標的與估值' : '新增標的'}</h2>
    <div className="invest-grid">
      {field('symbol', '標的代號')}{field('name', '標的名稱')}
      <label className="field">類型<select value={a.kind} onChange={(e) => set({ ...a, kind: e.currentTarget.value as InvestAsset['kind'] })}>
        {a.kind === 'pending' && <option value="pending">類型待補</option>}
        <option value="stock">股票／ETF</option><option value="fund">基金</option><option value="policy">保單基金</option>
      </select></label>
      {a.kind === 'policy' ? field('account', '保單名稱') : <OrganizationPicker label="券商／機構" value={a.account || null}
        organizations={organizations} eligible={(org) => kinds.includes(org.kind ?? '')} busy={busy} createKinds={kinds.length > 1 ? kinds : undefined}
        blockedHint={`這個名稱已存在，但類別不是「${kinds.join('」或「')}」或已停用，請到綜合的店家／機構修改。`}
        onSelect={(org) => set((draft) => ({ ...draft, account: org?.name ?? '' }))}
        onCreate={async (name, kind) => {
          const saved = await addOrganization(name, kind);
          if (!saved) return false;
          set((draft) => ({ ...draft, account: saved }));
          return true;
        }} />}
      <CurrencySelect label="計價幣別（可待補）" value={a.currency} currencies={currencies} allowCustom emptyLabel="待補"
        onChange={(currency) => set((draft) => ({ ...draft, currency }))} />
      {field('market', '市場（例如 TW、US）')}
      {a.kind !== 'stock' && field('quoteUrl', '公開基金淨值網址', 'url')}
      <label className="field">最新價格／淨值<input type="number" step="any" min="0" value={a.quote ?? ''} onChange={(e) =>
        set({ ...a, quote: e.currentTarget.value ? e.currentTarget.valueAsNumber : null, quoteSource: '手動更新', quoteDate: a.quoteDate || todayKey() })} /></label>
      {field('quoteDate', '淨值／報價日期', 'date')}
      <label className="field">估值用台幣匯率<input type="number" step="any" min="0" value={a.quoteFx ?? ''} onChange={(e) =>
        set({ ...a, quoteFx: e.currentTarget.value ? e.currentTarget.valueAsNumber : null, quoteFxDate: a.quoteFxDate || todayKey() })} /></label>
      {field('quoteFxDate', '估值匯率日期', 'date')}
    </div>
    <label className="invest-check"><input type="checkbox" checked={a.excludeStats} onChange={(e) => set({ ...a, excludeStats: e.currentTarget.checked })} />
      <span>不納入一般投資統計<small>持股、市值占比、股利與損益都不計入一般統計；有抽籤紀錄時改在「統計 → 股票抽籤」顯示。交易和記帳照常保存。</small></span></label>
    {wrongKind && <p className="msg warn">「{a.account}」目前的類別是「{chosenOrg.kind ?? '未分類'}」，這個類型請選「{kinds.join('」或「')}」類的機構，或到綜合的店家／機構修改類別。</p>}
    {accounts ? <AccountSelect label="股利入帳帳戶（選填）" accounts={accounts} value={dividendAccount?.name ?? null} disabled={busy}
      extraChoices={a.dividendAccountId ? [{ value: '', label: '不指定' }] : []}
      onChange={(name) => set((draft) => ({ ...draft, dividendAccountId: accounts.find((account) => account.name === name)?.id ?? '' }))} />
      : <p className="hint">讀取股利入帳帳戶中…其他欄位可先填寫。</p>}
    <p className="hint">新增股利／配息時自動帶入；不指定則用券商的預設交割帳戶。每筆仍可更換，只影響之後新增的紀錄。</p>
    {a.kind !== 'stock' && <p className="hint">請填對應基金級別的摩根或鉅亨公開頁。瀚亞可填公開淨值總表，名稱要和網站列出的完整級別及幣別相同。</p>}
    <div className="sticky-form-actions"><button className="btn primary" disabled={busy}>儲存標的</button>
      <button type="button" className="btn" onClick={close}>取消</button></div>
  </form>;
}
