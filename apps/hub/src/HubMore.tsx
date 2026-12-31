import { useState } from 'react';
import { HUB_TIMELINE_OPTIONS, type HubTimelineKind } from '@life/db';
import { Icon, type IconName } from '@life/ui/icon';
import { LIFE_APPS, resolveAppOrder, type LifeAppKey } from '@life/ui/app-switcher';
import { VersionMenuRow } from '@life/ui/more-menu-row';
import { PersonDirectory, type PersonRecordHref } from './PersonDirectory';
import { OrganizationDirectory, type OrganizationRecordHref } from './OrganizationDirectory';
import { isTagHash, TagDirectory } from './TagDirectory';
import type { useHub } from './useHub';

type Hub = ReturnType<typeof useHub>;
export type EditState = 'clean' | 'dirty' | 'saving';
type Page = 'data' | 'settings' | 'order' | 'people' | 'organizations' | 'tags';

const PAGES: Record<Page, { label: string; icon: IconName }> = {
  settings: { label: '首頁設定', icon: 'settings' },
  order: { label: '功能排序', icon: 'more' },
  // （2026-12-14 使用者決定：入口及頁面標題使用「人際關係清單」。）
  people: { label: '人際關係清單', icon: 'user' },
  organizations: { label: '店家／機構清單', icon: 'home' },
  tags: { label: '標籤清單', icon: 'tag' },
  data: { label: '資料與試算表', icon: 'clipboard' },
};

export function HubMore({ hub, timelineKinds, appOrder, canLeave, onEditState, recordHref }: {
  hub: Hub;
  timelineKinds: HubTimelineKind[];
  appOrder: string[] | null;
  canLeave: () => boolean;
  onEditState: (state: EditState) => void;
  recordHref: PersonRecordHref & OrganizationRecordHref;
}) {
  const [page, setPage] = useState<Page | null>(() => location.hash === '#people' ? 'people' : location.hash === '#organizations' ? 'organizations' : isTagHash(location.hash) ? 'tags' : null);
  if (!page) return (
    <section className="hub-more-menu">
      <h2>更多</h2>
      {(Object.keys(PAGES) as Page[]).map((key) => (
        <button type="button" className="hub-more-row" key={key} onClick={() => setPage(key)}>
          <Icon name={PAGES[key].icon} /><b>{PAGES[key].label}</b><Icon name="right" />
        </button>
      ))}
      <VersionMenuRow />
    </section>
  );

  const url = page === 'data' ? hub.fileUrl() : null;
  return (
    <section className="card hub-more-page">
      <button type="button" className="link hub-more-back" onClick={() => {
        if (!canLeave()) return;
        onEditState('clean');
        setPage(null);
      }}><Icon name="left" size={18} /> 返回更多</button>
      <h2>{PAGES[page].label}</h2>
      {page === 'data' && (hub.mode === 'local'
        ? <p className="muted">本機測試模式：資料只存在這個瀏覽器。</p>
        : url
          ? <a className="btn" href={url} target="_blank" rel="noreferrer">開啟「生活APP－綜合」試算表 ↗</a>
          : <p className="muted">目前沒有可開啟的試算表。</p>)}
      {page === 'settings' && <TimelineSettings kinds={timelineKinds} save={hub.saveTimelineKinds} onEditState={onEditState} />}
      {page === 'order' && <AppOrderSettings order={appOrder} save={hub.saveAppOrder} onEditState={onEditState} />}
      {page === 'people' && <PersonDirectory hub={hub} canLeave={canLeave} onEditState={onEditState} recordHref={recordHref} />}
      {page === 'tags' && <TagDirectory hub={hub} recordHref={recordHref} />}
      {page === 'organizations' && <OrganizationDirectory hub={hub} canLeave={canLeave} onEditState={onEditState} recordHref={recordHref} />}
    </section>
  );
}

function AppOrderSettings({ order, save, onEditState }: {
  order: string[] | null;
  save: Hub['saveAppOrder'];
  onEditState: (state: EditState) => void;
}) {
  const original = resolveAppOrder(order).slice(1).map((app) => app.key);
  const [draft, setDraft] = useState<LifeAppKey[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const current = draft ?? original;

  const change = (next: LifeAppKey[]) => {
    const changed = next.some((key, index) => key !== original[index]);
    setDraft(changed ? next : null);
    setMessage(null);
    onEditState(changed ? 'dirty' : 'clean');
  };
  const move = (from: number, to: number) => {
    if (busy || from === to || from < 0 || to < 0 || to >= current.length) return;
    const next = [...current];
    next.splice(to, 0, ...next.splice(from, 1));
    change(next);
  };

  return <form onSubmit={async (event) => {
    event.preventDefault();
    if (!draft || busy) return;
    setBusy(true);
    onEditState('saving');
    setMessage(null);
    try {
      await save(draft);
      setDraft(null);
      onEditState('clean');
      setMessage({ text: '已儲存功能順序。', error: false });
    } catch (error) {
      onEditState('dirty');
      setMessage({ text: error instanceof Error ? error.message : '儲存失敗', error: true });
    } finally {
      setBusy(false);
    }
  }}>
    <p className="muted">綜合首頁固定在第一個。拖曳項目或按上、下箭頭調整其餘功能，儲存後所有 APP 使用相同順序。</p>
    <ol className="hub-app-order">
      <li className="fixed"><Icon name="home" /><span>綜合首頁</span><small>固定第一個</small></li>
      {current.map((key, index) => {
        const app = LIFE_APPS.find((item) => item.key === key)!;
        return <li key={key} draggable={!busy} onDragStart={(event) => event.dataTransfer.setData('text/plain', key)} onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
          event.preventDefault();
          const from = current.indexOf(event.dataTransfer.getData('text/plain') as LifeAppKey);
          move(from, index);
        }}>
          <Icon name={app.icon} /><span>{app.label}</span>
          <button type="button" className="icon-btn" disabled={busy || index === 0} onClick={() => move(index, index - 1)} aria-label={`${app.label}往上移`}><Icon name="up" /></button>
          <button type="button" className="icon-btn" disabled={busy || index === current.length - 1} onClick={() => move(index, index + 1)} aria-label={`${app.label}往下移`}><Icon name="down" /></button>
        </li>;
      })}
    </ol>
    {message && <p className={message.error ? 'msg warn' : 'msg info'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    <div className="sticky-form-actions"><button type="submit" className="primary" disabled={!draft || busy}>{busy ? '儲存中⋯⋯' : '儲存順序'}</button></div>
  </form>;
}

function TimelineSettings({ kinds, save, onEditState }: {
  kinds: HubTimelineKind[];
  save: Hub['saveTimelineKinds'];
  onEditState: (state: EditState) => void;
}) {
  const [draft, setDraft] = useState<HubTimelineKind[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const selected = draft ?? kinds;
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      if (!draft || busy) return;
      setBusy(true);
      onEditState('saving');
      setMessage(null);
      try {
        await save(draft);
        setDraft(null);
        onEditState('clean');
        setMessage({ text: '已儲存首頁設定。', error: false });
      } catch (error) {
        onEditState('dirty');
        setMessage({ text: error instanceof Error ? error.message : '儲存失敗', error: true });
      } finally {
        setBusy(false);
      }
    }}>
      <fieldset className="hub-timeline-options" disabled={busy}>
        <legend>時間軸顯示的紀錄</legend>
        {HUB_TIMELINE_OPTIONS.map(([key, label]) => (
          <label key={key}>
            <input type="checkbox" checked={selected.includes(key)} onChange={(event) => {
              const next = event.target.checked ? [...selected, key] : selected.filter((kind) => kind !== key);
              const changed = next.length !== kinds.length || next.some((kind) => !kinds.includes(kind));
              setDraft(changed ? next : null);
              setMessage(null);
              onEditState(changed ? 'dirty' : 'clean');
            }} />
            {label}
          </label>
        ))}
      </fieldset>
      {message && <p className={message.error ? 'msg warn' : 'msg info'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
      <div className="card-actions">
        <button type="submit" className="primary" disabled={!draft || busy}>{busy ? '儲存中⋯⋯' : '儲存首頁設定'}</button>
      </div>
    </form>
  );
}
