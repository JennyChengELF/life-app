import { useState } from 'react';
import type { Account, BrokerSettings, BrokerSettingsChange, InvestAsset } from '@life/db';
import { AccountSelect } from '@life/ui/account-select';

type Draft = { accountId: string; rate: string };

/** （2026-12-29 使用者決定：沿用券商機構資料，每家設一個預設交割帳戶及可留空的折讓比例。） */
export function BrokerSettingsView({ brokers, assets, accounts, busy, onSave }: {
  brokers: BrokerSettings[]; assets: InvestAsset[]; accounts: Account[]; busy: boolean;
  onSave: (changes: BrokerSettingsChange[]) => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const used = assets.filter((asset) => asset.kind === 'stock' && asset.account).map((asset) => asset.account);
  const names = [...new Set([...used, ...brokers.filter((item) => item.accountId || item.rebateRate != null || (item.kind === '證券' && !item.archived))
    .map((item) => item.name)])].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
  const saved = (name: string): Draft => {
    const item = brokers.find((broker) => broker.name === name);
    return { accountId: item?.accountId ?? '', rate: item?.rebateRate == null ? '' : String(item.rebateRate) };
  };
  const changes = names.flatMap((name): BrokerSettingsChange[] => {
    const draft = drafts[name];
    const before = saved(name);
    if (!draft || (draft.accountId === before.accountId && draft.rate === before.rate)) return [];
    return [{ name, accountId: draft.accountId, rebateRate: draft.rate === '' ? null : Number(draft.rate) }];
  });
  return <form className="card" onSubmit={(event) => { event.preventDefault(); onSave(changes); }}>
    <h2>券商設定</h2>
    <p className="hint">買進、賣出、股利、折讓共用預設交割帳戶，新增紀錄時自動帶入。變更只影響之後的新紀錄。</p>
    {!names.length && <p className="hint">還沒有券商。請先到「標的與保單」替股票填上券商。</p>}
    {names.map((name) => {
      const draft = drafts[name] ?? saved(name);
      const update = (value: Partial<Draft>) => setDrafts((previous) => ({ ...previous, [name]: { ...draft, ...value } }));
      const account = accounts.find((item) => item.id === draft.accountId);
      return <details className="invest-trade-month" key={name} open={names.length === 1 || undefined}>
        <summary>{name}<small className="muted"> · {account?.name ?? (draft.accountId ? '帳戶已不存在' : '帳戶未設定')} · 折讓 {draft.rate ? `${draft.rate}%` : '未設定'}</small></summary>
        <AccountSelect label="預設交割帳戶" accounts={accounts} value={account?.name ?? null} disabled={busy}
          extraChoices={account ? [{ value: '', label: '不設定' }] : []}
          onChange={(value) => update({ accountId: accounts.find((item) => item.name === value)?.id ?? '' })} />
        <label className="field">預設手續費折讓比例（%，可留空）
          <input type="number" inputMode="decimal" min="0" max="100" step="any" value={draft.rate} disabled={busy}
            onChange={(event) => update({ rate: event.currentTarget.value })} />
          <small className="field-help">退回的手續費占原手續費的比例。例：原手續費 NT$100、退回 NT$72，填 72。</small>
        </label>
      </details>;
    })}
    <div className="sticky-form-actions"><button type="submit" className="btn primary" disabled={busy || !changes.length}>儲存</button></div>
  </form>;
}
