import { useEffect, useMemo, useState } from 'react';
import { blankRecurring, emptyForm, fmtMoney, latestRecurringRules, moneyReminderSettings, RECURRING_CYCLES, recurringItems, recurringLinkCandidates, recurringList, startOfDay, todayKey, txnCurrency, txnTitle, type MoneySnapshot, type RecurringInput, type RecurringItem, type RecurringRule, type Txn } from '@life/db';
import { BudgetSelect } from '@life/ui/budget-select';
import { OrganizationPicker } from '@life/ui/organization-picker';
import { CategoryPicker } from './CategoryPicker';
import { AccountSelect } from './common';
import type { Editing } from '../App';
import type { MoneyApi } from '../useMoney';

const statusText = { overdue: '已逾期', due: '今日到期', upcoming: '即將到期', future: '預定', completed: '已完成', skipped: '已跳過' };
const statusColor = { overdue: 'overdue', due: 'warn', upcoming: 'warn', future: 'future', completed: 'ok', skipped: 'muted' };

function ruleAmount(rule: RecurringRule, snap: MoneySnapshot) {
  const account = snap.accounts.find((a) => a.id === rule.accountId);
  return `${rule.estimated ? '約 ' : ''}${account ? fmtMoney(rule.amount, account.currency) : rule.amount.toLocaleString('zh-TW')}`;
}

export function recurringEntry(item: RecurringItem, snap: MoneySnapshot): Editing {
  const rule = item.rule;
  const account = snap.accounts.find((a) => a.id === rule.accountId && !a.archived);
  const category = snap.categories.find((c) => c.id === rule.categoryId && c.kind === rule.kind && !c.archived);
  const budget = snap.budgets.find((b) => b.id === rule.budgetId && !b.archived);
  const store = snap.orgs.find((o) => o.id === rule.storeId && !o.archived);
  return { form: { ...emptyForm(rule.kind, startOfDay(item.dueDate)), account: account?.name ?? null,
    store: store?.name ?? null, cats: [{ category: category?.path ?? null, budget: budget?.name ?? null, amount: rule.amount, note: rule.name }],
    note: rule.note || null }, recurring: { id: item.id, ruleId: rule.id, dueDate: item.dueDate, name: rule.name }, back: { tab: 'recurring' } };
}

function RuleEditor({ api, snap, rule, close }: { api: MoneyApi; snap: MoneySnapshot; rule?: RecurringRule; close: () => void }) {
  const [draft, setDraft] = useState<RecurringInput>(rule ?? blankRecurring());
  const [amountText, setAmountText] = useState(rule ? String(rule.amount) : '');
  const [categoryPath, setCategoryPath] = useState(snap.categories.find((c) => c.id === rule?.categoryId)?.path ?? null);
  const set = (patch: Partial<RecurringInput>) => setDraft((previous) => ({ ...previous, ...patch }));
  const account = snap.accounts.find((a) => a.id === draft.accountId);
  const budget = snap.budgets.find((b) => b.id === draft.budgetId);
  const store = snap.orgs.find((o) => o.id === draft.storeId);
  return <form className="card" onSubmit={async (event) => {
    event.preventDefault();
    const saved = await api.run((db) => db.saveRecurring({ ...draft, amount: amountText === '' ? NaN : Number(amountText),
      categoryId: snap.categories.find((c) => c.path === categoryPath && c.kind === draft.kind)?.id ?? '' }, rule));
    if (saved) { api.showToast({ kind: 'info', text: '已儲存固定收支' }); close(); }
  }}>
    <h2>{rule ? '修改固定收支' : '新增固定收支'}</h2>
    <label className="field">名稱<input required value={draft.name} onChange={(e) => set({ name: e.target.value })} /></label>
    <label className="field">收支類型<select value={draft.kind} onChange={(e) => { set({ kind: e.target.value as RecurringInput['kind'], categoryId: '' }); setCategoryPath(null); }}>
      <option>支出</option><option>收入</option>
    </select></label>
    <OrganizationPicker label="店家／對象（選填）" value={store?.name ?? null} organizations={snap.orgs} busy={api.busy}
      onSelect={(o) => set({ storeId: o?.id ?? '' })} onCreate={async (name) => {
        const added = await api.run((db) => db.addOrg(name));
        if (!added) return false;
        set({ storeId: added.id }); return true;
      }} />
    <AccountSelect snap={snap} label="帳戶（選填）" value={account?.name ?? null} extraChoices={[{ value: '', label: '稍後再選帳戶' }]}
      onChange={(name) => set({ accountId: snap.accounts.find((a) => a.name === name)?.id ?? '' })} />
    <label className="field">金額類型<select value={draft.estimated ? 'estimated' : 'fixed'} onChange={(e) => set({ estimated: e.target.value === 'estimated' })}>
      <option value="fixed">固定金額</option><option value="estimated">預估金額</option>
    </select></label>
    <label className="field">金額{account ? `（${account.currency}）` : ''}<input required type="number" min="0" step="any" value={amountText} onChange={(e) => setAmountText(e.target.value)} /></label>
    <div className="field"><label>記帳分類（選填）</label><CategoryPicker key={draft.kind} api={api} snap={snap} kind={draft.kind} value={categoryPath} onChange={setCategoryPath} />
      {categoryPath && <button type="button" className="link small" onClick={() => setCategoryPath(null)}>清除分類</button>}</div>
    <BudgetSelect snap={snap} kind={draft.kind} value={budget?.name ?? null} onChange={(name) => set({ budgetId: snap.budgets.find((b) => b.name === name)?.id ?? '' })} />
    <label className="field">週期<select value={draft.cycle} onChange={(e) => set({ cycle: e.target.value as RecurringInput['cycle'] })}>
      {Object.entries(RECURRING_CYCLES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>
    {draft.cycle === 'custom' && <label className="field">每幾天<input required min="1" step="1" type="number" value={draft.everyDays ?? ''} onChange={(e) => set({ everyDays: e.target.value === '' ? null : Number(e.target.value) })} /></label>}
    <label className="field">首次／調整後下次到期日<input required type="date" value={draft.startDate} onChange={(e) => set({ startDate: e.target.value })} /></label>
    {rule && <p className="hint field-help">保留原訂日期可沿用原週期，修改日期或其他設定影響今天起的期數；已處理或過去的期別保留。</p>}
    <label className="field">結束日期（選填）<input type="date" min={draft.startDate} value={draft.endDate} onChange={(e) => set({ endDate: e.target.value })} /></label>
    {draft.kind === '支出' && <>
      <label className="check"><input type="checkbox" checked={draft.reminderEnabled !== false} onChange={(e) => set({ reminderEnabled: e.target.checked })} /> 提醒這筆固定支出</label>
      <label className="field">提前提醒天數（選填）<input type="number" min="0" max="365" step="1" disabled={draft.reminderEnabled === false} placeholder={`沿用設定 ${moneyReminderSettings(snap.settings).recurringDays} 天`} value={draft.reminderDays ?? ''} onChange={(e) => set({ reminderDays: e.target.value === '' ? null : Number(e.target.value) })} /></label>
    </>}
    <label className="field">備註（選填）<textarea value={draft.note} onChange={(e) => set({ note: e.target.value })} /></label>
    <label className="field">狀態<select value={draft.archived ? 'archived' : 'active'} onChange={(e) => set({ archived: e.target.value === 'archived' })}>
      <option value="active">啟用</option><option value="archived">停用</option>
    </select></label>
    <div className="sticky-form-actions"><button className="primary" type="submit" disabled={api.busy}>儲存</button><button type="button" onClick={close}>取消</button></div>
  </form>;
}

function LinkExisting({ item, api, snap, close }: { item: RecurringItem; api: MoneyApi; snap: MoneySnapshot; close: () => void }) {
  const [month, setMonth] = useState(item.dueDate.slice(0, 7));
  const [query, setQuery] = useState('');
  const { category, txns } = useMemo(() => recurringLinkCandidates(item, snap), [item, snap]);
  const candidates = txns.filter((t) => t.date.startsWith(month) &&
    [txnTitle(t), t.account, t.store, t.note, t.amount, ...t.lines.map((l) => l.note)].some((part) => String(part ?? '').toLowerCase().includes(query.trim().toLowerCase())));
  return <section className="card">
    <h2>連到既有記帳</h2><p>{item.rule.name} · {item.dueDate}</p>
    {category && <p className="hint">只列出「{category}」分類的記帳。</p>}
    <label className="field">選擇月份<input type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></label>
    <label className="field">搜尋交易<input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="店家、內容、帳戶或金額" /></label>
    {!candidates.length && <p className="muted">{query.trim() ? '沒有符合搜尋的記帳。' : category ? `這個月沒有「${category}」分類的可連結記帳。若當初選了其他分類，請先修改那筆記帳的分類。` : '這個月沒有可連結的記帳。'}</p>}
    {candidates.map((t) => <div className="recurring-row" key={t.id}>
      <div><strong>{txnTitle(t)}</strong><small>{t.date} · {t.account ?? ''} · {fmtMoney(t.amount ?? 0, txnCurrency(t, snap.accounts))}</small></div>
      <button type="button" disabled={api.busy} onClick={async () => {
        if (!confirm(`將 ${t.date} 的「${txnTitle(t)}」連結到 ${item.dueDate} ${item.rule.name}？`)) return;
        if (await api.run((db) => db.linkRecurring(item.id, item.rule.id, t.id))) close();
      }}>連結</button>
    </div>)}
    <button type="button" onClick={close}>返回固定收支</button>
  </section>;
}

export function RecurringView({ api, snap, month, setMonth, onEdit }: { api: MoneyApi; snap: MoneySnapshot; month: string; setMonth: (month: string) => void; onEdit: (editing: Editing) => void }) {
  const [editor, setEditor] = useState<RecurringRule | 'new' | null>(null);
  const [linking, setLinking] = useState<RecurringItem | null>(null);
  const [history, setHistory] = useState(false);
  const today = todayKey();
  const items = useMemo(() => recurringItems(snap, today), [snap, today]);
  const rules = latestRecurringRules(snap.recurringRules ?? []).sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name, 'zh-Hant'));
  const { months, selected, rows: display } = recurringList(items, history, month);
  // 選取的年月全部處理完後回到顯示全部。
  useEffect(() => { if (month && !selected) setMonth(''); }, [month, selected]);
  const editTxn = (txn: Txn) => onEdit({ form: emptyForm(), txn, back: { tab: 'recurring' } });
  if (editor) return <RuleEditor api={api} snap={snap} rule={editor === 'new' ? undefined : editor} close={() => setEditor(null)} />;
  if (linking) return <LinkExisting api={api} snap={snap} item={linking} close={() => setLinking(null)} />;
  return <>
    <section className="card">
      <div className="recurring-heading"><h2>固定收支</h2><button type="button" className="primary" onClick={() => setEditor('new')}>＋ 新增固定收支</button></div>
      <div className="row recurring-filter"><button type="button" className={!history ? 'primary' : ''} onClick={() => setHistory(false)}>待處理</button><button type="button" className={history ? 'primary' : ''} onClick={() => setHistory(true)}>處理紀錄</button></div>
      {!history && months.length > 0 && <label className="field">年月<select value={selected} onChange={(e) => setMonth(e.target.value)}>
        <option value="">全部待處理</option>
        {months.map(({ value, count }) => <option key={value} value={value}>{Number(value.slice(0, 4))} 年 {Number(value.slice(5))} 月（{count} 筆）</option>)}
      </select></label>}
      {!display.length && <p className="muted">{history ? '目前沒有處理紀錄。' : '目前沒有待處理的固定收支。'}</p>}
      {display.map((item) => <div className="recurring-row" key={item.id}>
        <div><strong>{item.rule.name}</strong><small>{item.dueDate} · {item.rule.kind} · {snap.accounts.find((a) => a.id === item.rule.accountId)?.name ?? '帳戶待選'}</small>
          <small className={statusColor[item.status]}>{statusText[item.status]}{item.txn && ` · 實際記帳 ${item.txn.date}`}</small></div>
        <div className="recurring-right"><strong>{item.txn ? fmtMoney(item.txn.amount ?? 0, txnCurrency(item.txn, snap.accounts)) : ruleAmount(item.rule, snap)}</strong>
          <div className="recurring-actions">{item.txn ? <button type="button" onClick={() => editTxn(item.txn!)}>查看記帳</button>
            : item.status === 'skipped' ? <button type="button" disabled={api.busy} onClick={() => void api.run((db) => db.skipRecurring(item.id, item.rule.id, false))}>恢復待處理</button>
            : <><button type="button" className="primary" disabled={api.busy} onClick={() => onEdit(recurringEntry(item, snap))}>記帳</button>
              <button type="button" onClick={() => setLinking(item)} disabled={api.busy}>連到既有記帳</button>
              <button type="button" disabled={api.busy} onClick={() => { if (confirm(`跳過 ${item.dueDate} ${item.rule.name}？`)) void api.run((db) => db.skipRecurring(item.id, item.rule.id)); }}>跳過本期</button></>}
          </div>
        </div>
      </div>)}
    </section>
    <section className="card"><h2>固定收支設定</h2>
      {!rules.length && <p className="muted">尚未建立固定收支。</p>}
      {rules.map((rule) => <div className="recurring-row" key={rule.seriesId}>
        <div><strong>{rule.name}</strong><small>{rule.kind} · {RECURRING_CYCLES[rule.cycle]}{rule.cycle === 'custom' && `（${rule.everyDays} 天）`} · {rule.archived ? '停用' : '啟用'}</small></div>
        <div className="recurring-right"><strong>{ruleAmount(rule, snap)}</strong><button type="button" onClick={() => setEditor(rule)}>編輯</button></div>
      </div>)}
    </section>
  </>;
}
