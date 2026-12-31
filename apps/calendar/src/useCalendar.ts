import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Backend, CalendarSnapshot, MoneySnapshot, RecurrenceShift } from '@life/db';
import { AuthError, CalendarStore, GoogleAuth, installTaiwanCalendarResource, LocalBackend, MoneyStore, SheetsBackend, type TaiwanCalendarResource } from '@life/db';

const CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() ?? '';
const FORCE_LOCAL = new URLSearchParams(location.search).has('local');
const TAIWAN_VERSION_KEY = 'life.calendar.taiwanCalendarVersion';

export type Status = 'starting' | 'need-connect' | 'loading' | 'ready' | 'error';
export interface Toast { id: number; text: string; kind: 'info' | 'error' }

export function useCalendar() {
  const { backend, auth, store, money } = useMemo(() => {
    const auth = CLIENT_ID && !FORCE_LOCAL ? new GoogleAuth(CLIENT_ID) : null;
    const backend: Backend = auth ? new SheetsBackend(auth) : new LocalBackend();
    return { backend, auth, store: new CalendarStore(backend), money: new MoneyStore(backend, 'calendar') };
  }, []);
  const [status, setStatus] = useState<Status>('starting');
  const [snap, setSnap] = useState<CalendarSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const initPromise = useRef<Promise<void> | null>(null);
  const taiwanCalendarPromise = useRef<Promise<boolean> | null>(null);
  const taiwanCalendarNotified = useRef(false);
  const toastTimer = useRef<number>();
  /** 記帳資料只在打開行程時讀一次；重新整理或連結編號變更後標成過期。 */
  const [expenses, setExpenses] = useState<{ snap: MoneySnapshot | null; error: string; stale: number }>({ snap: null, error: '', stale: 0 });
  const moneyInit = useRef<Promise<void> | null>(null);
  const moneyLoad = useRef<Promise<void> | null>(null);

  const showToast = useCallback((t: Omit<Toast, 'id'>, ms = 5500) => {
    window.clearTimeout(toastTimer.current);
    setToast({ ...t, id: Date.now() });
    toastTimer.current = window.setTimeout(() => setToast(null), ms);
  }, []);

  const loadTaiwanCalendar = useCallback(async () => {
    if (!taiwanCalendarPromise.current) taiwanCalendarPromise.current = (async () => {
      try {
        const response = await fetch(`${import.meta.env.BASE_URL}taiwan-calendar.json`, { cache: 'no-cache' });
        if (!response.ok) return false;
        const resource = await response.json() as TaiwanCalendarResource;
        installTaiwanCalendarResource(resource);
        const previous = localStorage.getItem(TAIWAN_VERSION_KEY);
        localStorage.setItem(TAIWAN_VERSION_KEY, resource.version);
        return !!previous && previous !== resource.version;
      } catch {
        // 本機開發或政府來源暫時失敗時，繼續使用程式內建的官方資料。
        return false;
      }
    })();
    return taiwanCalendarPromise.current;
  }, []);

  const load = useCallback(async () => {
    const taiwanCalendarUpdated = await loadTaiwanCalendar();
    if (!initPromise.current) {
      initPromise.current = (backend instanceof SheetsBackend ? backend.init(['calendar', 'hub']) : backend.init()).catch((e) => {
        initPromise.current = null;
        throw e;
      });
    }
    await initPromise.current;
    setSnap(await store.load(Date.now(), { includeOrganizations: true }));
    setStatus('ready');
    setError(null);
    if (taiwanCalendarUpdated && !taiwanCalendarNotified.current) {
      taiwanCalendarNotified.current = true;
      showToast({ kind: 'info', text: '台灣休假與補班資料已更新' });
    }
  }, [backend, loadTaiwanCalendar, showToast, store]);

  const fail = useCallback((e: unknown) => {
    if (e instanceof AuthError) {
      setStatus('need-connect');
      setError(e.message);
    } else showToast({ kind: 'error', text: e instanceof Error ? e.message : String(e) }, 8000);
  }, [showToast]);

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
        if (e instanceof AuthError) setStatus('need-connect');
        else {
          setStatus('error');
          setError(e instanceof Error ? e.message : String(e));
        }
      }
    })();
  }, [auth, load]);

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

  const connectMoney = useCallback(async () => {
    moneyInit.current ??= (backend instanceof SheetsBackend ? backend.init(['money']) : backend.init())
      .catch((e) => { moneyInit.current = null; throw e; });
    await moneyInit.current;
  }, [backend]);

  const loadExpenses = useCallback(async (again = false) => {
    if (again) moneyLoad.current = null;
    moneyLoad.current ??= (async () => {
      try {
        await connectMoney();
        const snap = await money.load();
        setExpenses((old) => ({ ...old, snap, error: '' }));
      } catch (e) {
        moneyLoad.current = null;
        setExpenses((old) => ({ ...old, snap: null, error: e instanceof Error ? e.message : String(e) }));
      }
    })();
    await moneyLoad.current;
  }, [connectMoney, money]);

  const expireExpenses = useCallback(() => {
    moneyLoad.current = null;
    setExpenses((old) => ({ snap: null, error: '', stale: old.stale + 1 }));
  }, []);

  /** 重複行程整批改期後，連到各次的花費跟著換編號。行程已存好，失敗時另外提示。 */
  const moveExpenseLinks = useCallback(async (shift: RecurrenceShift | undefined) => {
    if (!shift) return;
    try {
      await connectMoney();
      if (await money.moveCalendarLinks(shift)) expireExpenses();
    } catch (e) {
      showToast({ kind: 'error', text: `行程已修改，但花費連結沒有更新，請到記帳重新選擇行程（${e instanceof Error ? e.message : String(e)}）` }, 10000);
    }
  }, [connectMoney, money, expireExpenses, showToast]);

  const refresh = useCallback(async () => {
    setBusy(true);
    expireExpenses();
    try { await load(); } catch (e) { fail(e); } finally { setBusy(false); }
  }, [load, fail, expireExpenses]);

  const run = useCallback(async <T,>(action: (s: CalendarStore) => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    try {
      const result = await action(store);
      await load();
      return result;
    } catch (e) {
      fail(e);
      try { await load(); } catch { /* 已顯示原錯誤 */ }
      return undefined;
    } finally { setBusy(false); }
  }, [store, load, fail]);

  return {
    mode: backend.kind,
    status,
    snap,
    error,
    busy,
    toast,
    showToast,
    dismissToast: () => setToast(null),
    connect,
    refresh,
    run,
    expenses,
    loadExpenses,
    moveExpenseLinks,
    fileUrl: () => backend.fileUrl('calendar'),
  };
}

export type CalendarApi = ReturnType<typeof useCalendar>;
