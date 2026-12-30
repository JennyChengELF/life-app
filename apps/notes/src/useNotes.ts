import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addSharedOrganization, addSharedTag, AuthError, GoogleAuth, LifeNoteStore, loadSharedOrganizations, loadSharedPeople, loadSharedTags, LocalBackend, newId, SheetsBackend,
  type CalendarPerson, type MoodKind, type SharedOrganization, type SharedTag,
} from '@life/db';

const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim();
const forceLocal = new URLSearchParams(location.search).has('local');
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

export function placeLabel(places: SharedOrganization[], id: string) {
  const place = places.find((item) => item.id === id);
  return place ? `${place.name}${place.archived ? '（已停用）' : ''}` : '找不到的地點';
}

export function useNotes(needsNotes: boolean) {
  const { auth, backend, store } = useMemo(() => {
    const auth = clientId && !forceLocal ? new GoogleAuth(clientId) : null;
    const backend = auth ? new SheetsBackend(auth) : new LocalBackend();
    return { auth, backend, store: new LifeNoteStore(backend) };
  }, []);
  const [status, setStatus] = useState<'loading' | 'connect' | 'ready' | 'error'>('loading');
  const [people, setPeople] = useState<CalendarPerson[]>([]);
  const [places, setPlaces] = useState<SharedOrganization[]>([]);
  const [tags, setTags] = useState<SharedTag[]>([]);
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<LifeNoteStore['load']>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempted, setAttempted] = useState(false);
  const started = useRef(false);
  const working = useRef(false);
  const metadataReady = useRef(false);
  const notesReady = useRef(false);

  const readMetadata = async () => {
    if (backend instanceof SheetsBackend && !metadataReady.current) await backend.init(['hub']);
    const [people, tags, places] = await Promise.all([loadSharedPeople(backend), loadSharedTags(backend), loadSharedOrganizations(backend, true)]);
    setPlaces(places);
    setPeople(people);
    setTags(tags);
    metadataReady.current = true;
    setStatus('ready');
  };
  const readNotes = async () => {
    setAttempted(true);
    if (backend instanceof SheetsBackend && !notesReady.current) {
      await backend.init(['notes']);
      notesReady.current = true;
    }
    setSnapshot(await store.load({ repair: true }));
  };
  const fail = (cause: unknown) => {
    setError(errorText(cause));
    if (cause instanceof AuthError) {
      metadataReady.current = false;
      notesReady.current = false;
      setSnapshot(null);
      setAttempted(false);
      setStatus('connect');
    } else if (!metadataReady.current) setStatus('error');
  };
  const run = async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    if (working.current) return undefined;
    working.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      return await action();
    } catch (cause) {
      fail(cause);
      return undefined;
    } finally {
      working.current = false;
      setBusy(false);
    }
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run(async () => {
      if (auth) {
        await auth.prepare();
        if (!auth.isSignedIn()) { setStatus('connect'); return; }
      }
      await readMetadata();
    });
  }, []);
  useEffect(() => {
    if (status === 'ready' && needsNotes && !attempted && !busy) void run(readNotes);
  }, [status, needsNotes, attempted, busy]);

  return {
    status, people, places, tags, snapshot, busy, error, notice, local: !auth, store,
    fileUrl: backend.fileUrl('notes'),
    connect: () => run(async () => { await auth?.signIn(); await readMetadata(); }),
    refresh: (includeNotes = needsNotes) => run(async () => { await readMetadata(); if (includeNotes) await readNotes(); }),
    addTag: (name: string) => run(async () => {
      const id = await addSharedTag(backend, name);
      setTags(await loadSharedTags(backend));
      return id;
    }),
    addPlace: (name: string) => run(async () => {
      const place = await addSharedOrganization(backend, name, '地點');
      setPlaces((current) => [...current.filter((item) => item.id !== place.id), place].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant')));
      return place;
    }),
    // 只補上新的情緒，不重讀整份隨記。
    addMood: (name: string, kind: MoodKind) => run(async () => {
      const id = newId();
      await store.saveMood({ id, name, kind, archived: false }, null);
      setSnapshot((current) => {
        if (!current) return current;
        const last = current.moods.reduce((index, mood, position) => mood.kind === kind ? position + 1 : index, 0);
        const mood = { id, name, kind, sort: Infinity, archived: false, formerNames: [] };
        return { ...current, moods: [...current.moods.slice(0, last), mood, ...current.moods.slice(last)] };
      });
      return id;
    }),
    save: (action: () => Promise<void>, message: string) => run(async () => {
      await action();
      try {
        await readNotes();
      } catch (cause) {
        fail(cause);
        setError(`${message}，但無法重新讀取資料。請按重新整理。`);
      }
      setNotice(message);
      return true;
    }),
  };
}

export type NotesApi = ReturnType<typeof useNotes>;
