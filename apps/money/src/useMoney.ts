import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Backend, CalendarSnapshot, MoneySnapshot, TxnInput } from '@life/db';
import { AuthError, CalendarStore, GoogleAuth, InvestMoney, InvestStore, investmentsForMoney, isLotteryMoney, LotteryMoney, LotteryStore, lotteriesForMoney, lotteryMoneySide, LocalBackend, SheetsBackend, MoneyStore, ExpiryStore, type ExpirySnapshot, type Txn } from '@life/db';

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

export function useMoney() {
  const { backend, auth, store } = useMemo(() => {
    const auth = CLIENT_ID && !FORCE_LOCAL ? new GoogleAuth(CLIENT_ID) : null;
    const backend: Backend = auth ? new SheetsBackend(auth) : new LocalBackend();
    return { backend, auth, store: new MoneyStore(backend) };
  }, []);

  const [status, setStatus] = useState<Status>('starting');
  const [snap, setSnap] = useState<MoneySnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  /** 初始化（確認試算表）只做一次；同時呼叫的會共用同一個 */
  const initPromise = useRef<Promise<void> | null>(null);
  const toastTimer = useRef<number>();
  const investInit = useRef<Promise<void> | null>(null);
  const expirySnapshot = useRef<Promise<ExpirySnapshot> | null>(null);
  const expiryGroup = useCallback(async (groupId: string) => {
    expirySnapshot.current ??= (async () => {
      if (backend instanceof SheetsBackend && !backend.fileUrl('expiry')) await backend.init(['expiry']);
      return new ExpiryStore(backend).load();
    })().catch((cause) => { expirySnapshot.current = null; throw cause; });
    return (await expirySnapshot.current).batches.filter((item) => item.expiryGroupId === groupId);
  }, [backend]);

  const calendarSnapshot = useRef<Promise<CalendarSnapshot> | null>(null);
  /** 選行程用；第一次打開記帳表單時讀一次，重新整理後再讀。 */
  const loadCalendar = useCallback(async () => {
    calendarSnapshot.current ??= (async () => {
      await (backend instanceof SheetsBackend ? backend.init(['calendar', 'hub']) : backend.init());
      return new CalendarStore(backend).load(Date.now(), { includeTags: false });
    })().catch((cause) => { calendarSnapshot.current = null; throw cause; });
    return calendarSnapshot.current;
  }, [backend]);

  const connectInvest = useCallback(async () => {
    investInit.current ??= (backend instanceof SheetsBackend ? backend.init(['invest']) : backend.init())
      .catch((e) => { investInit.current = null; throw e; });
    await investInit.current;
  }, [backend]);

  const investmentDetail = useCallback(async (moneyId: string) => {
    await connectInvest();
    const snapshot = await new InvestStore(backend).load(true);
    return investmentsForMoney(snapshot.events, moneyId).map((event) => ({
      event, asset: snapshot.assets.find((asset) => asset.id === event.asset),
    }));
  }, [backend, connectInvest]);

  /** 這筆記帳對應的股票抽籤（扣款或退款） */
  const lotteryDetail = useCallback(async (txn: Txn) => {
    await connectInvest();
    const [lotteries, assets] = await Promise.all([new LotteryStore(backend).load(), new InvestStore(backend).loadAssets()]);
    return lotteriesForMoney(lotteries, txn.id, lotteryMoneySide(txn)).map((lottery) => ({ lottery, asset: assets.find((asset) => asset.id === lottery.asset) }));
  }, [backend, connectInvest]);

  const deleteLinkedTxn = useCallback(async (txn: Txn) => {
    if (txn.investmentId) {
      await connectInvest();
      if (isLotteryMoney(txn)) { await new LotteryMoney(backend, store).deleteFromMoney(txn); return; }
      const bridge = new InvestMoney(backend);
      const rows = investmentsForMoney((await bridge.investments.load(true)).events, txn.id);
      const generated = rows.find((row) => row.moneyMode === 'generated');
      if (generated) { await bridge.remove(generated); return; }
      for (const row of rows) if (row.moneyMode === 'linked') await bridge.unlink(row);
    }
    await store.deleteTxn(txn);
  }, [backend, connectInvest, store]);

  const saveInvestmentCash = useCallback(async (input: TxnInput, txn: Txn) => {
    await connectInvest();
    return isLotteryMoney(txn) ? new LotteryMoney(backend, store).saveFromMoney(input, txn) : new InvestMoney(backend).saveFromMoney(input, txn);
  }, [backend, connectInvest, store]);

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
    expirySnapshot.current = null;
    if (!initPromise.current) {
      initPromise.current = (backend instanceof SheetsBackend ? backend.init(['hub', 'money', 'health']) : backend.init()).catch((e) => {
        initPromise.current = null; // 失敗的話下次再試
        throw e;
      });
    }
    await initPromise.current;
    const s = await store.load();
    setSnap(s);
    setStatus('ready');
    setError(null);
  }, [backend, store]);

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
    calendarSnapshot.current = null;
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
    async <T>(action: (s: MoneyStore) => Promise<T>, optimistic?: (s: MoneySnapshot) => MoneySnapshot): Promise<T | undefined> => {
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

  const signOut = useCallback(() => {
    auth?.signOut();
    initPromise.current = null;
    investInit.current = null;
    calendarSnapshot.current = null;
    setSnap(null);
    setStatus('need-connect');
  }, [auth]);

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
    investmentDetail,
    lotteryDetail,
    expiryGroup,
    loadCalendar,
    saveInvestmentCash,
    deleteLinkedTxn,
    signOut,
    fileUrl: () => backend.fileUrl('money'),
  };
}

export type MoneyApi = ReturnType<typeof useMoney>;
