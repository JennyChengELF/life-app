import { useEffect, useMemo, useRef, useState } from 'react';
import { AuthError, GoogleAuth, LocalBackend, SheetsBackend, todayKey, UsageStore, type UsageLedger, type UsageSnapshot } from '@life/db';

const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim();
const forceLocal = new URLSearchParams(location.search).has('local');
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

export function useUsage() {
  const { auth, backend, store } = useMemo(() => {
    const auth = clientId && !forceLocal ? new GoogleAuth(clientId) : null;
    const backend = auth ? new SheetsBackend(auth) : new LocalBackend();
    return { auth, backend, store: new UsageStore(backend) };
  }, []);
  const [status, setStatus] = useState<'loading' | 'connect' | 'ready' | 'error'>('loading');
  const [snapshot, setSnapshot] = useState<UsageSnapshot | null>(null);
  const [ledger, setLedger] = useState<UsageLedger | null>(null);
  const [ledgerError, setLedgerError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [today, setToday] = useState(todayKey);
  const started = useRef(false);
  const working = useRef(false);
  const ready = useRef(false);

  /** 記帳和使用追蹤各讀一次，之後切換分頁、篩選、搜尋都用同一份資料。記帳讀不到時仍顯示原本的物品。 */
  const read = async () => {
    if (backend instanceof SheetsBackend && !ready.current) await backend.init(['usage']);
    ready.current = true;
    let next: UsageLedger | null = null;
    try { next = await store.loadLedger(); setLedgerError(''); }
    catch (cause) {
      if (cause instanceof AuthError) throw cause;
      setLedgerError(`暫時讀不到記帳，先顯示上次核對的資料：${errorText(cause)}`);
    }
    const loaded = await store.load(next);
    setLedger(next);
    setSnapshot(loaded);
    setToday(todayKey());
    setStatus('ready');
    return loaded;
  };
  const fail = (cause: unknown) => {
    setError(errorText(cause));
    if (cause instanceof AuthError) {
      ready.current = false;
      setSnapshot(null);
      setLedger(null);
      setStatus('connect');
    } else setStatus((current) => current === 'ready' ? current : 'error');
  };
  const run = async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    if (working.current) return undefined;
    working.current = true;
    setBusy(true); setError(''); setNotice('');
    try { return await action(); }
    catch (cause) { fail(cause); return undefined; }
    finally { working.current = false; setBusy(false); }
  };
  const removedText = (names: string[]) => names.length ? `記帳已取消，移除：${names.join('、')}` : '';
  const refresh = () => run(async () => { setNotice(removedText((await read()).removed)); });
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run(async () => {
      if (auth) {
        await auth.prepare();
        if (!auth.isSignedIn()) { setStatus('connect'); return; }
      }
      setNotice(removedText((await read()).removed));
    });
  }, []);
  useEffect(() => {
    // 跨日後重新計算天數，不需要重讀資料。
    const onVisible = () => setToday(todayKey());
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  return {
    status, snapshot, ledger, ledgerError, busy, error, notice, today, store, local: !auth, fileUrl: backend.fileUrl('usage'), refresh,
    connect: () => run(async () => { await auth?.signIn(); setNotice(removedText((await read()).removed)); }),
    /** 寫入後重新讀取；失敗也重讀，避免畫面留著和試算表不同的內容 */
    save: <T,>(action: () => Promise<T>, message: string) => run(async () => {
      let result: T;
      try { result = await action(); }
      catch (cause) {
        if (!(cause instanceof AuthError)) { try { await read(); } catch { /* 顯示原本的錯誤即可 */ } }
        throw cause;
      }
      try { await read(); setNotice(message); }
      catch (cause) { fail(cause); setError(`${message}，但無法重新讀取資料：${errorText(cause)}。請按重新整理。`); }
      return { result };
    }),
  };
}

export type UsageApi = ReturnType<typeof useUsage>;
