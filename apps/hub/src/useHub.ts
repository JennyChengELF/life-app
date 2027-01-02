import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Backend, BowelSnapshot, CalendarSnapshot, HealthSnapshot, HubSnapshot, HubTimelineKind, MoneySnapshot, OrganizationDetails, PersonDirectoryChoice, PersonDirectoryChoiceKind, PersonDirectoryDraft, TaiwanCalendarResource, WaterSnapshot } from '@life/db';
import { AuthError, BowelStore, BujoStore, CalendarStore, GoogleAuth, HealthStore, HubStore, installTaiwanCalendarResource, InvestStore, LifeNoteStore, LocalBackend, MoneyStore, openOrganizationFile, OrganizationDirectoryStore, PersonDirectoryStore, renameSharedTag, SheetsBackend, WaterStore, type LifeNote } from '@life/db';

const CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() ?? '';
/** 網址加 ?local 可強制用本機測試模式 */
const FORCE_LOCAL = new URLSearchParams(location.search).has('local');

export type Status = 'starting' | 'need-connect' | 'loading' | 'ready' | 'error';

/**
 * 綜合首頁讀喝水、健康、排便的資料（同一個網站，Google 登入和各 APP 共用）。
 * 首頁只顯示（讀取時和各 APP 一樣會補齊試算表）；要新增 / 修改就跳到那個 APP。
 */
export function useHub() {
  const { backend, auth, water, health, bowel, money, calendar, hubStore, directory, organizations, bujo, investments } = useMemo(() => {
    const auth = CLIENT_ID && !FORCE_LOCAL ? new GoogleAuth(CLIENT_ID) : null;
    const backend: Backend = auth ? new SheetsBackend(auth) : new LocalBackend();
    return { backend, auth, water: new WaterStore(backend, 'hub'), health: new HealthStore(backend, 'hub'), bowel: new BowelStore(backend, 'hub'), money: new MoneyStore(backend, 'hub'), calendar: new CalendarStore(backend), hubStore: new HubStore(backend), directory: new PersonDirectoryStore(backend), organizations: new OrganizationDirectoryStore(backend), bujo: new BujoStore(backend), investments: new InvestStore(backend) };
  }, []);

  const [status, setStatus] = useState<Status>('starting');
  const [waterSnap, setWaterSnap] = useState<WaterSnapshot | null>(null);
  const [healthSnap, setHealthSnap] = useState<HealthSnapshot | null>(null);
  const [bowelSnap, setBowelSnap] = useState<BowelSnapshot | null>(null);
  const [moneySnap, setMoneySnap] = useState<MoneySnapshot | null>(null);
  const [hubSnap, setHubSnap] = useState<HubSnapshot | null>(null);
  const [calendarSnap, setCalendarSnap] = useState<CalendarSnapshot | null>(null);
  const [calendarError, setCalendarError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const initPromise = useRef<Promise<void> | null>(null);
  const taiwanCalendarPromise = useRef<Promise<void> | null>(null);
  const loadedAt = useRef(0);
  const organizationTasks = useRef<ReturnType<BujoStore['loadOrganizationTasks']> | null>(null);
  const organizationNotes = useRef<Promise<LifeNote[]> | null>(null);
  const organizationAssets = useRef<ReturnType<InvestStore['loadAssets']> | null>(null);

  const load = useCallback(async () => {
    if (!initPromise.current) {
      initPromise.current = (backend instanceof SheetsBackend
        ? backend.init(['water', 'health', 'bowel', 'hub', 'money', 'calendar']) : backend.init()).catch((e) => {
        initPromise.current = null;
        throw e;
      });
    }
    await initPromise.current;
    if (!import.meta.env.DEV && !taiwanCalendarPromise.current) {
      taiwanCalendarPromise.current = fetch(`${import.meta.env.BASE_URL}calendar/taiwan-calendar.json`, { cache: 'no-cache' })
        .then(async (response) => {
          if (response.ok) installTaiwanCalendarResource(await response.json() as TaiwanCalendarResource);
        }).catch(() => { /* 沿用內建辦公日曆。 */ });
    }
    const calendarResult = calendar.load(Date.now(), { includePeople: false, includeTags: false })
      .then((snapshot) => ({ snapshot, failed: false }), () => ({ snapshot: null, failed: true }));
    const [w, h, b, s, m, reminders] = await Promise.all([water.load(), health.load(), bowel.load(), hubStore.load(), money.load(), calendarResult]);
    await taiwanCalendarPromise.current;
    setCalendarSnap(reminders.snapshot);
    setCalendarError(reminders.failed);
    setMoneySnap(m);
    setHubSnap(s);
    setWaterSnap(w);
    setHealthSnap(h);
    setBowelSnap(b);
    organizationTasks.current = null;
    organizationNotes.current = null;
    organizationAssets.current = null;
    loadedAt.current = Date.now();
    setStatus('ready');
    setError(null);
  }, [backend, water, health, bowel, money, calendar, hubStore]);

  const fail = useCallback((e: unknown) => {
    if (e instanceof AuthError) {
      setStatus('need-connect');
      setError(e.message);
    } else {
      setStatus('error');
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        if (auth) {
          await auth.prepare();
          if (!auth.isSignedIn()) return setStatus('need-connect');
        }
        setStatus('loading');
        await load();
      } catch (e) {
        fail(e);
      }
    })();
  }, [auth, load, fail]);

  /** 必須由按鈕點擊觸發（瀏覽器才不會擋登入視窗） */
  const connect = useCallback(async () => {
    if (!auth) return;
    try {
      setError(null);
      await auth.signIn();
      setStatus('loading');
      await load();
    } catch (e) {
      setStatus('need-connect');
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [auth, load]);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      await load();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }, [load, fail]);

  // 從各 APP 改完回來（瀏覽器返回、切回分頁）時重新讀取
  useEffect(() => {
    // （2026-12-13 使用者決定：切回分頁時沿用快取，過期才重讀，避免短時間重複消耗配額。）
    const stale = () => Date.now() - loadedAt.current >= 30_000;
    const onShow = (e: PageTransitionEvent) => e.persisted && status === 'ready' && stale() && refresh();
    const onVisible = () => document.visibilityState === 'visible' && status === 'ready' && stale() && refresh();
    window.addEventListener('pageshow', onShow);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('pageshow', onShow);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [status, refresh]);

  const saveTimelineKinds = useCallback(async (kinds: HubTimelineKind[]) => {
    await hubStore.saveTimelineKinds(kinds);
    setHubSnap((snap) => snap && { ...snap, settings: { ...snap.settings, timelineKinds: kinds } });
  }, [hubStore]);

  const saveAppOrder = useCallback(async (keys: string[]) => {
    await hubStore.saveAppOrder(keys);
    setHubSnap((snap) => snap && { ...snap, settings: { ...snap.settings, appOrder: keys } });
  }, [hubStore]);

  const loadPeople = useCallback(() => directory.load(), [directory]);
  const notesReady = useRef(false);
  // （2026-12-13 使用者決定：只有人物詳情切到相關隨記，才按需讀取該人的隨記。）
  const openNotes = useCallback(async () => {
    if (backend instanceof SheetsBackend && !notesReady.current) {
      if (!await backend.openExisting('notes')) return false;
      // 改版後先開綜合時，補上隨記還沒建立的工作表與欄位，才能讀取。
      await backend.init(['notes']);
      notesReady.current = true;
    }
    return true;
  }, [backend]);
  const loadPersonNotes = useCallback(async (personId: string) =>
    await openNotes() ? (await new LifeNoteStore(backend).load({ peopleIds: [personId] })).notes : [], [backend, openNotes]);
  // （2026-12-30 使用者決定：店家／機構切到相關隨記才讀取，換店家或分頁沿用快照。）
  const loadOrganizationNotes = useCallback(() => {
    if (!organizationNotes.current) organizationNotes.current = (async () =>
      await openNotes() ? (await new LifeNoteStore(backend).load()).notes : [])()
      .catch((cause) => { organizationNotes.current = null; throw cause; });
    return organizationNotes.current;
  }, [backend, openNotes]);
  const savePerson = useCallback(async (draft: PersonDirectoryDraft, original: PersonDirectoryDraft | null) => {
    await directory.save(draft, original);
    if (original && draft.nickname.trim() !== original.nickname) {
      try { setMoneySnap(await money.load()); } catch { setMoneySnap(null); }
    }
  }, [directory, money]);
  const updatePersonChoice = useCallback((kind: PersonDirectoryChoiceKind, original: PersonDirectoryChoice, draft: PersonDirectoryChoice) =>
    directory.updateChoice(kind, original, draft), [directory]);
  const loadOrganizations = useCallback(() => organizations.load(), [organizations]);
  const loadOrganizationTasks = useCallback(() => {
    // 2026-12-19 使用者決定：切到相關待辦才讀取，換店家或分頁沿用快照。
    if (!organizationTasks.current) organizationTasks.current = (async () => {
      if (!await openOrganizationFile(backend, 'bujo')) return { tasks: [], schedules: [] };
      return bujo.loadOrganizationTasks();
    })().catch((cause) => { organizationTasks.current = null; throw cause; });
    return organizationTasks.current;
  }, [backend, bujo]);
  const loadOrganizationAssets = useCallback(() => {
    if (!organizationAssets.current) organizationAssets.current = (async () => {
      if (!await openOrganizationFile(backend, 'invest')) return [];
      return investments.loadAssets();
    })().catch((cause) => { organizationAssets.current = null; throw cause; });
    return organizationAssets.current;
  }, [backend, investments]);
  const saveOrganization = useCallback(async (draft: OrganizationDetails, original: OrganizationDetails | null) => {
    const id = await organizations.save(draft, original);
    const name = draft.name.trim();
    if (original && name !== original.name) {
      const from = original.name;
      setMoneySnap((snap) => snap && { ...snap, accounts: snap.accounts.map((a) => a.org === from ? { ...a, org: name } : a),
        txns: snap.txns.map((t) => t.store === from ? { ...t, store: name } : t) });
      setHealthSnap((snap) => snap && { ...snap, labReports: snap.labReports.map((report) => report.place === from ? { ...report, place: name } : report) });
      const rename = (event: CalendarSnapshot['events'][number]) => ({ ...event, startPlace: event.startPlace === from ? name : event.startPlace, endPlace: event.endPlace === from ? name : event.endPlace });
      setCalendarSnap((snap) => snap && { ...snap, events: snap.events.map(rename), recurrenceMasters: snap.recurrenceMasters.map(rename) });
      organizationAssets.current = null;
    }
    return id;
  }, [organizations]);
  const renameTag = useCallback(async (id: string, input: string) => {
    const name = await renameSharedTag(backend, id, input);
    const rename = (tags: MoneySnapshot['sharedTags']) => tags.map((tag) => tag.id === id ? { ...tag, name } : tag)
      .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.name.localeCompare(b.name, 'zh-Hant'));
    setMoneySnap((snap) => snap && { ...snap, sharedTags: rename(snap.sharedTags) });
    setCalendarSnap((snap) => snap && { ...snap, sharedTags: rename(snap.sharedTags) });
  }, [backend]);
  return { mode: backend.kind, status, waterSnap, healthSnap, bowelSnap, moneySnap, hubSnap, calendarSnap, calendarError, error, busy, connect, refresh, saveTimelineKinds, saveAppOrder, loadPeople, loadPersonNotes, savePerson, updatePersonChoice, loadOrganizations, loadOrganizationTasks, loadOrganizationNotes, loadOrganizationAssets, saveOrganization, renameTag, fileUrl: () => backend.fileUrl('hub') };
}
