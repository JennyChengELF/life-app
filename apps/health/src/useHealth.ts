import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Backend, ConditionSnapshot, HealthSnapshot } from '@life/db';
import { AuthError, ConditionStore, GoogleAuth, LocalBackend, SheetsBackend, HealthStore, PeriodStore } from '@life/db';

const CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() ?? '';
/** 網址加 ?local 可強制用本機測試模式 */
const FORCE_LOCAL = new URLSearchParams(location.search).has('local');

export type Status = 'starting' | 'need-connect' | 'loading' | 'ready' | 'error';

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error';
  undo?: () => void;
}

export function useHealth() {
  const { backend, auth, store, periodStore, conditionStore } = useMemo(() => {
    const auth = CLIENT_ID && !FORCE_LOCAL ? new GoogleAuth(CLIENT_ID) : null;
    const backend: Backend = auth ? new SheetsBackend(auth) : new LocalBackend();
    return { backend, auth, store: new HealthStore(backend), periodStore: new PeriodStore(backend), conditionStore: new ConditionStore(backend, 'health') };
  }, []);

  const [status, setStatus] = useState<Status>('starting');
  const [snap, setSnap] = useState<HealthSnapshot | null>(null);
  const [conditions, setConditions] = useState<ConditionSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  /** 初始化（確認試算表）只做一次；同時呼叫的會共用同一個 */
  const initPromise = useRef<Promise<void> | null>(null);
  const periodInitPromise = useRef<Promise<void> | null>(null);
  const toastTimer = useRef<number>();

  const showToast = useCallback((t: Omit<Toast, 'id'>, ms = 6000) => {
    window.clearTimeout(toastTimer.current);
    setToast({ ...t, id: Date.now() });
    toastTimer.current = window.setTimeout(() => setToast(null), ms);
  }, []);

  const handleError = useCallback(
    (e: unknown) => {
      if (e instanceof AuthError) {
        setStatus('need-connect');
        setError(e.message);
        return;
      }
      showToast({ text: e instanceof Error ? e.message : String(e), kind: 'error' }, 8000);
    },
    [showToast],
  );

  const load = useCallback(async () => {
    if (!initPromise.current) {
      initPromise.current = (backend instanceof SheetsBackend ? backend.init(['health', 'hub']) : backend.init()).catch((e) => {
        initPromise.current = null; // 失敗的話下次再試
        throw e;
      });
    }
    await initPromise.current;
    const [s, conditionData] = await Promise.all([store.load(), conditionStore.load()]);
    setSnap(s);
    setConditions(conditionData);
    setStatus('ready');
    setError(null);
  }, [backend, store, conditionStore]);

  // 開啟時
  useEffect(() => {
    (async () => {
      try {
        if (auth) {
          await auth.prepare();
          if (!auth.isSignedIn()) {
            setStatus('need-connect');
            return;
          }
        }
        setStatus('loading');
        await load();
      } catch (e) {
        if (e instanceof AuthError) {
          setStatus('need-connect');
        } else {
          setStatus('error');
          setError(e instanceof Error ? e.message : String(e));
        }
      }
    })();
  }, [auth, load]);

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
      handleError(e);
    } finally {
      setBusy(false);
    }
  }, [load, handleError]);

  /** 執行寫入：可先在畫面上樂觀更新，寫完再重新讀取 */
  const run = useCallback(
    async <T>(action: (s: HealthStore) => Promise<T>, optimistic?: (s: HealthSnapshot) => HealthSnapshot): Promise<T | undefined> => {
      if (optimistic) setSnap((s) => (s ? optimistic(s) : s));
      setBusy(true);
      try {
        const result = await action(store);
        await load();
        return result;
      } catch (e) {
        handleError(e);
        try {
          await load();
        } catch {
          /* 讀取也失敗就算了，錯誤訊息已顯示 */
        }
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [store, load, handleError],
  );

  const loadPeriodCycles = useCallback(async () => {
    periodInitPromise.current ??= (backend instanceof SheetsBackend ? backend.init(['period']) : backend.init())
      .catch((e) => { periodInitPromise.current = null; throw e; });
    await periodInitPromise.current;
    return (await periodStore.load(Date.now(), { repairMissingIds: false })).cycles;
  }, [backend, periodStore]);
  const runConditions = async (action: (store: ConditionStore) => Promise<void>) => (
    await run(async () => { await action(conditionStore); return true; })
  ) === true;

  const signOut = useCallback(() => {
    auth?.signOut();
    initPromise.current = null;
    periodInitPromise.current = null;
    setSnap(null);
    setConditions(null);
    setStatus('need-connect');
  }, [auth]);

  return {
    mode: backend.kind,
    status,
    snap,
    conditions,
    runConditions,
    error,
    busy,
    toast,
    showToast,
    dismissToast: () => setToast(null),
    connect,
    refresh,
    loadPeriodCycles,
    run,
    signOut,
    fileUrl: (f: 'water' | 'health') => backend.fileUrl(f),
  };
}

export type HealthApi = ReturnType<typeof useHealth>;
