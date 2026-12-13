import { useEffect, useMemo, useRef, useState } from 'react';
import { addSharedTag, AuthError, BujoStore, GoogleAuth, installTaiwanCalendarResource, LocalBackend, SheetsBackend, type BujoSnapshot } from '@life/db';

const clientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim();
const forceLocal = new URLSearchParams(location.search).has('local');

export function useBujo() {
  const { auth, backend, store } = useMemo(() => {
    const auth = clientId && !forceLocal ? new GoogleAuth(clientId) : null;
    const backend = auth ? new SheetsBackend(auth) : new LocalBackend();
    return { auth, backend, store: new BujoStore(backend) };
  }, []);
  const [snap, setSnap] = useState<BujoSnapshot | null>(null);
  const [status, setStatus] = useState<'loading' | 'connect' | 'ready' | 'error'>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const started = useRef(false);
  const initialized = useRef(false);
  const working = useRef(false);
  const loadedAt = useRef(0);

  const load = async () => {
    if (!initialized.current) {
      if (!import.meta.env.DEV) {
        try {
          const response = await fetch('../calendar/taiwan-calendar.json', { cache: 'no-cache' });
          if (response.ok) installTaiwanCalendarResource(await response.json());
        } catch {
          // 無法載入部署資源時使用與行事曆共用的內建資料。
        }
      }
      if (backend instanceof SheetsBackend) await backend.init(['hub', 'calendar', 'bujo']);
      else await backend.init();
      initialized.current = true;
    }
    setSnap(await store.load());
    loadedAt.current = Date.now();
    setStatus('ready');
  };

  const fail = (e: unknown) => {
    setError(e instanceof Error ? e.message : String(e));
    if (e instanceof AuthError) {
      initialized.current = false;
      setStatus('connect');
    }
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        if (auth) {
          await auth.prepare();
          if (!auth.isSignedIn()) return setStatus('connect');
        }
        await load();
      } catch (e) {
        setStatus('error');
        fail(e);
      }
    })();
  }, []);

  const run = async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      return await action();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
      working.current = false;
    }
  };

  const afterSave = async () => {
    try {
      await load();
    } catch (e) {
      fail(e);
      if (!(e instanceof AuthError)) setError('已儲存，但畫面更新失敗。請重新整理。');
    }
  };

  useEffect(() => {
    if (status !== 'ready') return;
    // 短時間切換視窗沿用目前快取；跨 APP 返回會重新載入頁面，手動重新整理也不受影響。
    const refreshLinkedEvents = () => { if (Date.now() - loadedAt.current >= 30_000) void run(load); };
    window.addEventListener('focus', refreshLinkedEvents);
    return () => window.removeEventListener('focus', refreshLinkedEvents);
  }, [status]);

  return {
    snap, status, busy, error, notice, store, local: !auth, fileUrl: backend.fileUrl('bujo'),
    connect: () => run(async () => {
      await auth?.signIn();
      await load();
    }),
    refresh: () => run(load),
    save: (action: () => Promise<void>, message = '已儲存') => run(async () => {
      await action();
      await afterSave();
      setNotice(message);
      return true;
    }),
    addTag: (name: string) => run(async () => {
      const id = await addSharedTag(backend, name);
      await afterSave();
      return id;
    }),
    addPerson: (nickname: string, fullName: string) => run(async () => {
      const id = await store.addPerson(nickname, fullName);
      await afterSave();
      return id;
    }),
    addOrganization: (name: string) => run(async () => {
      const org = await store.addOrganization(name);
      await afterSave();
      if (org.archived) throw new Error('這個機構已停用');
      return org;
    }),
  };
}

export type BujoApi = ReturnType<typeof useBujo>;
