import { useEffect, useMemo, useRef, useState } from 'react';
import { AuthError, ExpiryStore, GoogleAuth, LocalBackend, SheetsBackend, readExpiryMoneyMetadata, todayKey, type ExpirySnapshot } from '@life/db';

const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim();
const forceLocal = new URLSearchParams(location.search).has('local');
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

export function useExpiry() {
  const { auth, backend, store } = useMemo(() => {
    const auth = clientId && !forceLocal ? new GoogleAuth(clientId) : null;
    const backend = auth ? new SheetsBackend(auth) : new LocalBackend();
    return { auth, backend, store: new ExpiryStore(backend) };
  }, []);
  const [status, setStatus] = useState<'loading' | 'connect' | 'ready' | 'error'>('loading');
  const [snapshot, setSnapshot] = useState<ExpirySnapshot | null>(null);
  const [metadata, setMetadata] = useState<Awaited<ReturnType<typeof readExpiryMoneyMetadata>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const started = useRef(false);
  const working = useRef(false);
  const ready = useRef(false);
  const lastDay = useRef(todayKey());

  const read = async () => {
    if (backend instanceof SheetsBackend && !ready.current) await backend.init(['expiry']);
    ready.current = true;
    const next = await store.load();
    setSnapshot(next);
    lastDay.current = todayKey();
    setStatus('ready');
    return next;
  };
  const readMetadata = async (current: ExpirySnapshot, includeCurrencies: boolean) => {
    if (backend instanceof SheetsBackend && !await backend.openExisting('money')) {
      setMetadata({ categories: [], currencies: ['TWD'], currenciesLoaded: includeCurrencies });
      return;
    }
    const next = await readExpiryMoneyMetadata(backend, includeCurrencies);
    if (await store.syncCategories(current, next.categories)) await read();
    setMetadata(next);
  };
  const fail = (cause: unknown) => {
    setError(errorText(cause));
    if (cause instanceof AuthError) {
      ready.current = false;
      setSnapshot(null);
      setMetadata(null);
      setStatus('connect');
    } else if (!ready.current || !snapshot) setStatus('error');
  };
  const run = async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    if (working.current) return undefined;
    working.current = true;
    setBusy(true); setError(''); setNotice('');
    try { return await action(); }
    catch (cause) { fail(cause); return undefined; }
    finally { working.current = false; setBusy(false); }
  };
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run(async () => {
      if (auth) {
        await auth.prepare();
        if (!auth.isSignedIn()) { setStatus('connect'); return; }
      }
      await read();
    });
  }, []);
  useEffect(() => {
    if (status !== 'ready') return;
    // 到期日跨日才重新核對，平常切換、搜尋、排序均使用已載入快照。
    const onDayChange = () => {
      if (lastDay.current !== todayKey() && !working.current) void run(read);
    };
    const timer = window.setInterval(onDayChange, 60_000);
    document.addEventListener('visibilitychange', onDayChange);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onDayChange); };
  }, [status, snapshot]);

  return {
    status, snapshot, metadata, busy, error, notice, store, local: !auth,
    fileUrl: backend.fileUrl('expiry'),
    connect: () => run(async () => { await auth?.signIn(); await read(); }),
    refresh: () => run(async () => { const next = await read(); if (metadata) await readMetadata(next, metadata.currenciesLoaded); }),
    loadMetadata: (includeCurrencies = true) => run(async () => {
      if (snapshot && (!metadata || (includeCurrencies && !metadata.currenciesLoaded))) await readMetadata(snapshot, includeCurrencies);
    }),
    save: (action: () => Promise<void>, message: string) => run(async () => {
      await action();
      try { await read(); }
      catch (cause) { fail(cause); setError(`${message}，但無法重新讀取資料：${errorText(cause)}。請按重新整理。`); }
      setNotice(message);
      return true;
    }),
  };
}

export type ExpiryApi = ReturnType<typeof useExpiry>;
