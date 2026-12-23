import { useState } from 'react';
import { expiryReminderDays, type ExpiryCategory, type ExpiryRule, type ExpirySnapshot, type ExpiryTag } from '@life/db';
import { MoreMenuRow, VersionMenuRow } from '@life/ui/more-menu-row';
import { categoryOptions } from './ExpiryFields';
import type { ExpiryApi } from './useExpiry';
import { MoneyLinkIssues } from './MoneyLink';
import type { ExpiryBatch } from '@life/db';

export type ExpiryPanel = 'menu' | 'tags' | 'rules' | 'issues' | 'data';

function TagRow({ tag, api, snapshot }: { tag: ExpiryTag; api: ExpiryApi; snapshot: ExpirySnapshot }) {
  const [name, setName] = useState(tag.name);
  const count = snapshot.batches.filter((item) => !item.endReason && item.productTagId === tag.id).length;
  return <div className="expiry-setting-row">
    <label className="field">商品標籤<input value={name} onChange={(event) => setName(event.target.value)} /><small className="field-help">使用中 {count} 筆</small></label>
    <button type="button" disabled={api.busy || !name.trim() || name.trim() === tag.name} onClick={() => void api.save(() => api.store.saveTag(name, snapshot, tag), '已儲存商品標籤')}>儲存</button>
    <button type="button" className="danger" disabled={api.busy} onClick={() => {
      if (confirm(`刪除「${tag.name}」？${count} 筆使用中紀錄會改回依分類分組。`)) void api.save(() => api.store.removeTag(tag, snapshot), '已刪除商品標籤');
    }}>刪除</button>
  </div>;
}

function Tags({ api, snapshot }: { api: ExpiryApi; snapshot: ExpirySnapshot }) {
  const [name, setName] = useState('');
  return <section className="card"><h2>商品標籤</h2>
    <form className="expiry-setting-row" onSubmit={async (event) => {
      event.preventDefault();
      if (await api.save(() => api.store.saveTag(name, snapshot), '已新增商品標籤')) setName('');
    }}>
      <label className="field">新增商品標籤<input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：衛生棉 35cm" required /></label>
      <button type="submit" className="primary" disabled={api.busy || !name.trim()}>新增</button>
    </form>
    {snapshot.tags.map((tag) => <TagRow key={`${tag.id}:${tag.name}`} tag={tag} api={api} snapshot={snapshot} />)}
    {!snapshot.tags.length && <p className="muted">尚無商品標籤。</p>}
  </section>;
}

function RuleRow({ category, rule, api, snapshot }: { category: ExpiryCategory; rule?: ExpiryRule; api: ExpiryApi; snapshot: ExpirySnapshot }) {
  const [days, setDays] = useState(rule ? String(rule.days) : '');
  const inherited = expiryReminderDays({ categoryId: category.id, categoryPath: category.path }, snapshot.rules.filter((item) => item.id !== rule?.id), snapshot.defaultDays);
  return <form className="expiry-setting-row" onSubmit={(event) => {
    event.preventDefault(); void api.save(() => api.store.saveRule(category, days === '' ? null : Number(days), snapshot), '已儲存提醒設定');
  }}>
    <label className="field">{category.path}{category.archived ? '（停用）' : ''}
      <input aria-label={`${category.path} 提前天數`} type="number" min="0" step="1" value={days} placeholder={String(inherited)} onChange={(event) => setDays(event.target.value)} />
      <small className="field-help">留白沿用上層／全域設定（目前 {inherited} 天）</small>
    </label>
    <button type="submit" disabled={api.busy || days === (rule ? String(rule.days) : '')}>儲存</button>
  </form>;
}

function Rules({ api, snapshot }: { api: ExpiryApi; snapshot: ExpirySnapshot }) {
  const [globalDays, setGlobalDays] = useState(String(snapshot.defaultDays));
  const [searchAll, setSearchAll] = useState(false);
  const [query, setQuery] = useState('');
  const used = new Set([...snapshot.batches, ...snapshot.rules].map((item) => item.categoryPath));
  const categories = categoryOptions(snapshot, api.metadata).filter((category) => used.has(category.path) || searchAll);
  const filtered = categories.filter((category) => category.path.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <section className="card"><h2>分類提醒設定</h2>
    <form className="expiry-setting-row" onSubmit={(event) => {
      event.preventDefault(); void api.save(() => api.store.saveDefaultDays(Number(globalDays), snapshot), '已儲存全域提醒設定');
    }}>
      <label className="field">全域預設提前天數<input required type="number" min="0" step="1" value={globalDays} onChange={(event) => setGlobalDays(event.target.value)} /></label>
      <button type="submit" disabled={api.busy || globalDays === String(snapshot.defaultDays)}>儲存</button>
    </form>
    <div className="expiry-toolbar"><h3>分類設定</h3><button type="button" disabled={api.busy} onClick={() => {
      if (!searchAll && !api.metadata) void api.loadMetadata(false); setSearchAll(!searchAll);
    }}>{searchAll ? '只看已使用或設定' : '搜尋／新增分類規則'}</button></div>
    <input type="search" aria-label="搜尋分類提醒" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜尋完整分類名稱" />
    {filtered.map((category) => {
      const rule = snapshot.rules.find((item) => (!!category.id && item.categoryId === category.id) || item.categoryPath === category.path);
      return <RuleRow key={`${category.path}:${rule?.days ?? ''}`} category={category} rule={rule} api={api} snapshot={snapshot} />;
    })}
    {!filtered.length && <p className="muted">沒有符合的分類。</p>}
  </section>;
}

export function ExpirySettings({ panel, open, api, snapshot, onRelink }: { panel: ExpiryPanel; open: (panel: ExpiryPanel) => void; api: ExpiryApi; snapshot: ExpirySnapshot; onRelink: (items: ExpiryBatch[]) => void }) {
  if (panel === 'menu') return <div className="card">
    <MoreMenuRow icon="tag" title="商品標籤" detail={`${snapshot.tags.length} 個`} onClick={() => open('tags')} />
    <MoreMenuRow icon="settings" title="分類提醒設定" detail={`全域預設 ${snapshot.defaultDays} 天`} onClick={() => open('rules')} />
    <MoreMenuRow icon="alert" title="需要處理" detail={snapshot.issues.length || api.syncIssues.length ? `${snapshot.issues.length + api.syncIssues.length} 筆需要確認` : '核對效期資料與記帳連動'} warn={snapshot.issues.length > 0 || api.syncIssues.length > 0} onClick={() => open('issues')} />
    <MoreMenuRow icon="book" title="資料與試算表" detail={api.local ? '本機測試資料' : '開啟效期追蹤試算表'} onClick={() => open('data')} />
    <VersionMenuRow />
  </div>;
  return <><button className="link expiry-back" type="button" onClick={() => open('menu')}>‹ 返回更多</button>
    {panel === 'tags' && <Tags api={api} snapshot={snapshot} />}
    {panel === 'rules' && <Rules key={snapshot.defaultDays} api={api} snapshot={snapshot} />}
    {panel === 'issues' && <section className="card"><h2>需要處理</h2>{snapshot.issues.length ? <><p className="muted">請依工作表及列號確認資料，修改後按重新整理。</p><ul>{snapshot.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul></> : <p className="muted">目前沒有需要處理的資料。</p>}
      {api.fileUrl && <a href={api.fileUrl} target="_blank" rel="noreferrer">開啟效期追蹤試算表</a>}</section>}
    {panel === 'issues' && <MoneyLinkIssues api={api} snapshot={snapshot} onRelink={onRelink} />}
    {panel === 'data' && <section className="card"><h2>資料與試算表</h2><p>{api.local ? '目前使用本機測試模式。' : '生活APP-效期追蹤'}</p>
      {api.fileUrl && <a href={api.fileUrl} target="_blank" rel="noreferrer">開啟 Google 試算表</a>}
      <p className="muted">可直接在試算表新增或修改資料，回到 APP 重新整理即可。</p><button type="button" disabled={api.busy} onClick={() => void api.refresh()}>重新整理</button></section>}
  </>;
}
