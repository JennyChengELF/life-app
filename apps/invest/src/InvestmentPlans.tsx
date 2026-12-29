import { useState } from 'react';
import {
  blankPlan, fmtMoney, INVEST_KINDS, investDate, latestPlans, PLAN_CYCLES, PLAN_MODES, planEnded, planEvents, planItems, planLinkCandidates, planTotals, todayKey,
  type BrokerSettings, type InvestEvent, type InvestPlan, type InvestSnapshot, type MoneySnapshot, type PlanCycle, type PlanInput, type PlanItem, type PlanMode,
} from '@life/db';
import { AccountSelect } from '@life/ui/account-select';
import { Icon } from '@life/ui/icon';
import { formatInvestmentAmount } from './display';

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
export const planStatusText = { overdue: '已逾期', due: '今日到期', upcoming: '即將到期', future: '預定', completed: '已完成', skipped: '已跳過' };
const amountText = (plan: PlanInput) => `${fmtMoney(plan.amount, plan.currency)}${plan.fee ? ` ＋手續費 ${fmtMoney(plan.fee, plan.currency)}` : ''}`;
const stateText = (plan: PlanInput) => plan.paused ? '已暫停' : planEnded(plan) ? '已結束' : '啟用中';

function cycleText(plan: PlanInput) {
  if (plan.mode === 'flexible') return PLAN_MODES.flexible;
  if (plan.cycle === 'weekly') return `每週${plan.weekdays.map((day) => WEEKDAYS[day]).join('、')}`;
  if (plan.cycle === 'monthly') return `每月 ${plan.monthDays.join('、')} 日`;
  if (plan.cycle === 'months') return `每隔 ${plan.every} 個月`;
  if (plan.cycle === 'days') return `每隔 ${plan.every} 天`;
  return `每年 ${Number(plan.startDate.slice(5, 7))} 月 ${Number(plan.startDate.slice(8))} 日`;
}

function totalsText(totals: ReturnType<typeof planTotals>) {
  const amounts = totals.amounts.map(([currency, amount]) => formatInvestmentAmount(amount, currency)).join(' · ');
  return `${totals.count} 次 · 實際投入 ${amounts || (totals.missing ? '待補' : formatInvestmentAmount(0, 'TWD'))}${totals.missing && amounts ? `（另 ${totals.missing} 筆未填實扣）` : ''}`;
}

function PlanForm({ plan, snap, money, brokers, busy, onSave, onCancel }: {
  plan?: InvestPlan; snap: InvestSnapshot; money: MoneySnapshot | null; brokers: BrokerSettings[]; busy: boolean;
  onSave: (plan: PlanInput) => void; onCancel: () => void;
}) {
  const [draft, setDraft] = useState<PlanInput>(plan ?? blankPlan());
  const [amount, setAmount] = useState(plan ? String(plan.amount) : '');
  const [fee, setFee] = useState(plan ? String(plan.fee) : '');
  const [pickedAccount, setPickedAccount] = useState(!!plan);
  const [pickedDays, setPickedDays] = useState(!!plan);
  const set = (value: Partial<PlanInput>) => setDraft((previous) => ({ ...previous, ...value }));
  const asset = snap.assets.find((item) => item.id === draft.asset);
  const accounts = money?.accounts ?? [];
  const usual = asset?.kind === 'stock' ? brokers.find((item) => item.name === asset.account)?.accountId : '';
  const accountId = pickedAccount ? draft.accountId : accounts.some((item) => item.id === usual && !item.archived) ? usual! : '';
  const account = accounts.find((item) => item.id === accountId);
  // 有扣款帳戶時依帳戶幣別，否則依標的計價幣別。
  const currency = account?.currency ?? (accountId && plan ? plan.currency : asset?.currency || 'TWD');
  const regular = draft.mode === 'regular';
  const total = (Number(amount) || 0) + (Number(fee) || 0);
  const toggle = (key: 'weekdays' | 'monthDays', day: number) => {
    if (key === 'monthDays') setPickedDays(true);
    set({ [key]: draft[key].includes(day) ? draft[key].filter((item) => item !== day) : [...draft[key], day].sort((a, b) => a - b) });
  };
  return <form className="card" onSubmit={(event) => {
    event.preventDefault();
    onSave({ ...draft, accountId, currency, amount: amount === '' ? NaN : Number(amount), fee: Number(fee) });
  }}>
    <h2>{plan ? '修改投資計畫' : '新增投資計畫'}</h2>
    {plan && <p className="hint">修改只影響今天起尚未處理的期別，已完成、已跳過和逾期的期別保留。</p>}
    <div className="invest-grid">
      <label className="field">計畫名稱<input required value={draft.name} onChange={(e) => set({ name: e.currentTarget.value })} /></label>
      <label className="field">投資標的<select required value={draft.asset} onChange={(e) => {
        const next = snap.assets.find((item) => item.id === e.currentTarget.value);
        set({ asset: next?.id ?? '', ...(next?.kind === 'policy' && { mode: 'regular' as const }) });
      }}><option value="">選擇標的</option>{snap.assets.map((item) => <option key={item.id} value={item.id}>
        {item.symbol} {item.name}{item.account ? ` · ${item.account}` : ''}</option>)}</select></label>
      <label className="field">計畫類型<select value={draft.mode} disabled={asset?.kind === 'policy'} onChange={(e) => set({ mode: e.currentTarget.value as PlanMode })}>
        {Object.entries(PLAN_MODES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label className="field">每次預計投入金額（{currency}）<input required type="number" min="0" step="any" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.currentTarget.value)} /></label>
      <label className="field">預計手續費（{currency}，另加）<input type="number" min="0" step="any" inputMode="decimal" value={fee} onChange={(e) => setFee(e.currentTarget.value)} />
        {total > 0 && <small className="field-help">預計總扣款 {formatInvestmentAmount(total, currency)}</small>}</label>
      {regular && <label className="field">扣款週期<select value={draft.cycle} onChange={(e) => set({ cycle: e.currentTarget.value as PlanCycle })}>
        {Object.entries(PLAN_CYCLES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>}
      {regular && (draft.cycle === 'months' || draft.cycle === 'days') && <label className="field">間隔{draft.cycle === 'months' ? '月數' : '天數'}
        <input required type="number" min="1" step="1" value={draft.every ?? ''} onChange={(e) => set({ every: e.currentTarget.value === '' ? null : Number(e.currentTarget.value) })} /></label>}
      <label className="field">開始日期<input required type="date" value={draft.startDate} onChange={(e) => {
        const startDate = e.currentTarget.value;
        set({ startDate, ...(startDate && !pickedDays && { monthDays: [Number(startDate.slice(8))] }) });
      }} />{draft.startDate && draft.startDate < todayKey() && regular && !plan && <small className="field-help">從今天起產生期別，之前的買進可在計畫詳情中歸入。</small>}</label>
      <label className="field">結束日期（選填）<input type="date" min={draft.startDate} value={draft.endDate} onChange={(e) => set({ endDate: e.currentTarget.value })} /></label>
      {regular && <label className="field">提前幾天提醒<input required type="number" min="0" max="365" step="1" value={Number.isNaN(draft.remindDays) ? '' : draft.remindDays}
        onChange={(e) => set({ remindDays: e.currentTarget.valueAsNumber })} /></label>}
      <label className="field">狀態<select value={draft.paused ? 'paused' : 'active'} onChange={(e) => set({ paused: e.currentTarget.value === 'paused' })}>
        <option value="active">啟用</option><option value="paused">暫停</option></select></label>
    </div>
    {regular && draft.cycle === 'weekly' && <div className="field" role="group" aria-label="每週扣款日">每週扣款日（可多選）
      <div className="chips invest-plan-days">{WEEKDAYS.map((label, day) => <button type="button" key={day} aria-pressed={draft.weekdays.includes(day)}
        className={`chip${draft.weekdays.includes(day) ? ' active' : ''}`} onClick={() => toggle('weekdays', day)}>{label}</button>)}</div></div>}
    {regular && draft.cycle === 'monthly' && <div className="field" role="group" aria-label="每月扣款日">每月扣款日（可多選）
      <div className="invest-plan-month">{Array.from({ length: 31 }, (_, index) => index + 1).map((day) => <button type="button" key={day} aria-pressed={draft.monthDays.includes(day)}
        className={`chip${draft.monthDays.includes(day) ? ' active' : ''}`} onClick={() => toggle('monthDays', day)}>{day}</button>)}</div>
      {draft.monthDays.some((day) => day > 28) && <small className="field-help">沒有這一天的月份會改用月底，下個月恢復原定日期。</small>}</div>}
    {!regular && <label className="field">券商買進條件（選填）<textarea value={draft.condition} placeholder="例如：低於平均值時買進" onChange={(e) => set({ condition: e.currentTarget.value })} /></label>}
    {money ? <AccountSelect label="扣款帳戶（選填）" accounts={accounts} value={account?.name ?? null} extraChoices={account ? [{ value: '', label: '暫不指定' }] : []}
      onChange={(name) => { setPickedAccount(true); set({ accountId: accounts.find((item) => item.name === name)?.id ?? '' }); }} />
      : <p className="hint">{busy ? '讀取帳戶中…' : '無法讀取帳戶，可先儲存計畫，之後再選扣款帳戶。'}</p>}
    <label className="field">備註（選填）<textarea value={draft.note} onChange={(e) => set({ note: e.currentTarget.value })} /></label>
    <div className="sticky-form-actions"><button type="submit" className="btn primary" disabled={busy}>儲存計畫</button>
      <button type="button" className="btn" disabled={busy} onClick={onCancel}>取消</button></div>
  </form>;
}

/** 從某一期進來只連一筆；從計畫詳細頁進來可勾選多筆（2026-12-29 使用者決定）。 */
function LinkExisting({ plan, item, snap, busy, onLink, onCancel }: {
  plan: InvestPlan; item?: PlanItem; snap: InvestSnapshot; busy: boolean; onLink: (events: InvestEvent[]) => void; onCancel: () => void;
}) {
  const [month, setMonth] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const { months, rows } = planLinkCandidates(snap, plan, item?.plan);
  const shown = rows.filter((event) => investDate(event).startsWith(month));
  const chosen = rows.filter((event) => picked.includes(event.id));
  const hidden = chosen.filter((event) => !shown.includes(event)).length;
  const allShown = shown.length > 0 && shown.every((event) => picked.includes(event.id));
  const detail = (event: InvestEvent) => <><strong>{investDate(event)} {INVEST_KINDS[event.kind]}</strong>
    <small>{event.quantity ?? '待補'} 股／單位 · {formatInvestmentAmount(event.cashAmount, event.cashCurrency)}</small></>;
  return <section className="card">
    <h2>{item ? '連結既有投資' : '歸入既有投資'}</h2>
    <p className="hint">{plan.name}{item ? ` · 原定 ${item.dueDate}，請選一筆買進` : ' · 可勾選多筆，每筆保留各自的成交日期'}</p>
    <label className="field">成交月份<select value={month} onChange={(e) => setMonth(e.currentTarget.value)}>
      <option value="">全部月份</option>{months.map((value) => <option key={value} value={value}>{Number(value.slice(0, 4))} 年 {Number(value.slice(5))} 月</option>)}</select></label>
    {!shown.length && <p className="hint">{month ? `這個月沒有可連結的買進紀錄${rows.length > 0 ? `，其他月份還有 ${rows.length} 筆` : ''}。`
      : `計畫期間（${plan.startDate.slice(0, 7)} 起${plan.endDate && `，至 ${plan.endDate.slice(0, 7)}`}）沒有可連結的買進紀錄。`}</p>}
    {item ? shown.map((event) => <div className="invest-plan-row" key={event.id}>
      <div>{detail(event)}</div>
      <button type="button" className="btn" disabled={busy} onClick={() => onLink([event])}>連結</button>
    </div>) : <>
      {shown.length > 0 && <button type="button" className="link small" disabled={busy} onClick={() => {
        const ids = shown.map((event) => event.id);
        setPicked((current) => allShown ? current.filter((id) => !ids.includes(id)) : [...new Set([...current, ...ids])]);
      }}>{allShown ? '取消全選' : `全選（${shown.length} 筆）`}</button>}
      {shown.map((event) => <label className="invest-plan-row invest-plan-pick" key={event.id}>
        <input type="checkbox" checked={picked.includes(event.id)} disabled={busy}
          onChange={() => setPicked((current) => current.includes(event.id) ? current.filter((id) => id !== event.id) : [...current, event.id])} />
        <div>{detail(event)}</div>
      </label>)}
      {hidden > 0 && <p className="hint">已勾選的還有 {hidden} 筆在其他月份，會一起連結。</p>}</>}
    <div className="sticky-form-actions">
      {!item && <button type="button" className="btn primary" disabled={busy || !chosen.length} onClick={() => onLink(chosen)}>確認連結{chosen.length > 0 && `（${chosen.length} 筆）`}</button>}
      <button type="button" className="btn" disabled={busy} onClick={onCancel}>返回</button></div>
  </section>;
}

type View = { page: 'list' } | { page: 'form' | 'detail'; seriesId: string } | { page: 'link'; seriesId: string; item?: PlanItem; from: View };

/** （2026-12-29 使用者決定：「更多」與「新增」共用同一個投資計畫畫面。） */
export function InvestmentPlans({ snap, money, brokers, busy, onSave, onSkip, onLink, onRegister, onOpen }: {
  snap: InvestSnapshot; money: MoneySnapshot | null; brokers: BrokerSettings[]; busy: boolean;
  onSave: (plan: PlanInput, existing?: InvestPlan) => Promise<boolean>; onSkip: (item: PlanItem, skipped: boolean) => void;
  onLink: (events: InvestEvent[], seriesId: string, periodId?: string) => Promise<boolean>;
  onRegister: (plan: InvestPlan, item?: PlanItem) => void; onOpen: (event: InvestEvent) => void;
}) {
  const [view, setView] = useState<View>({ page: 'list' });
  const [history, setHistory] = useState(false);
  const today = todayKey(), month = today.slice(0, 7);
  const items = planItems(snap, today);
  const plans = latestPlans(snap.plans).sort((a, b) => Number(a.paused || planEnded(a)) - Number(b.paused || planEnded(b)) || a.name.localeCompare(b.name, 'zh-Hant'));
  const plan = view.page === 'list' ? undefined : plans.find((item) => item.seriesId === view.seriesId);
  const assetName = (id: string) => { const asset = snap.assets.find((item) => item.id === id); return asset ? `${asset.symbol} ${asset.name}`.trim() : '標的待補'; };
  const next = (seriesId: string) => items.find((item) => item.plan.seriesId === seriesId && item.dueDate >= today && !['completed', 'skipped'].includes(item.status));
  const handled = (item: PlanItem) => item.status === 'completed' || item.status === 'skipped';

  const row = (item: PlanItem) => <div className="invest-plan-row" key={item.id}>
    <div><strong>{item.plan.name}</strong><small>{item.dueDate} · {assetName(item.plan.asset)} · {amountText(item.plan)}</small>
      <small className={`invest-plan-${item.status}`}>{planStatusText[item.status]}{item.event && ` · 實際成交 ${investDate(item.event)} · ${formatInvestmentAmount(item.event.cashAmount, item.event.cashCurrency)}`}</small></div>
    <div className="invest-plan-buttons">{item.event ? <button type="button" className="btn" onClick={() => onOpen(item.event!)}>查看投資</button>
      : item.status === 'skipped' ? <button type="button" className="btn" disabled={busy} onClick={() => onSkip(item, false)}>恢復待處理</button>
      : <><button type="button" className="btn primary" disabled={busy} onClick={() => onRegister(item.plan, item)}>登記買進</button>
        <button type="button" className="btn" disabled={busy} onClick={() => setView({ page: 'link', seriesId: item.plan.seriesId, item, from: view })}>連結既有投資</button>
        <button type="button" className="btn" disabled={busy} onClick={() => { if (window.confirm(`跳過 ${item.dueDate} 的「${item.plan.name}」？`)) onSkip(item, true); }}>跳過本期</button></>}</div>
  </div>;

  if (view.page === 'form') return <PlanForm key={view.seriesId || 'new'} plan={plan} snap={snap} money={money} brokers={brokers} busy={busy}
    onCancel={() => setView(plan ? { page: 'detail', seriesId: plan.seriesId } : { page: 'list' })}
    onSave={async (draft) => { if (await onSave(draft, plan)) setView(plan ? { page: 'detail', seriesId: plan.seriesId } : { page: 'list' }); }} />;
  if (view.page === 'link' && plan) return <LinkExisting plan={plan} item={view.item} snap={snap} busy={busy} onCancel={() => setView(view.from)}
    onLink={async (events) => { if (await onLink(events, plan.seriesId, view.item?.id)) setView(view.from); }} />;
  if (view.page === 'detail' && plan) {
    const events = planEvents(snap.events, plan.seriesId).sort((a, b) => investDate(b).localeCompare(investDate(a)));
    const own = items.filter((item) => item.plan.seriesId === plan.seriesId);
    const waiting = own.filter((item) => !handled(item)), skipped = own.filter((item) => item.status === 'skipped');
    const canBuy = plan.mode === 'flexible' && !plan.paused && !planEnded(plan);
    return <>
      <button type="button" className="link more-back" onClick={() => setView({ page: 'list' })}><Icon name="left" size={18} /> 返回投資計畫</button>
      <section className="card">
        <h2>{plan.name}</h2>
        <p className="hint">{PLAN_MODES[plan.mode]} · {stateText(plan)} · {assetName(plan.asset)}</p>
        <p>每次 {amountText(plan)} · 預計總扣款 {fmtMoney(plan.amount + plan.fee, plan.currency)}</p>
        {plan.mode === 'regular' && <p>{cycleText(plan)} · 提前 {plan.remindDays} 天提醒</p>}
        {plan.condition && <p>買進條件：{plan.condition}</p>}
        <p className="hint">{plan.startDate} 起{plan.endDate && `，至 ${plan.endDate}`}{plan.accountId && money && ` · ${money.accounts.find((item) => item.id === plan.accountId)?.name ?? '帳戶已不存在'}`}</p>
        {plan.note && <p className="hint">{plan.note}</p>}
        <p>本月 {totalsText(planTotals(snap.events, plan.seriesId, month, today))}</p>
        <p>累計 {totalsText(planTotals(snap.events, plan.seriesId, '', today))}</p>
        <div className="invest-actions">
          {canBuy && <button type="button" className="btn primary" disabled={busy} onClick={() => onRegister(plan)}>登記買進</button>}
          <button type="button" className="btn" onClick={() => setView({ page: 'link', seriesId: plan.seriesId, from: view })}>歸入既有投資</button>
          <button type="button" className="btn" onClick={() => setView({ page: 'form', seriesId: plan.seriesId })}><Icon name="pencil" size={16} /> 修改</button>
          <button type="button" className="btn" disabled={busy} onClick={() => void onSave({ ...plan, paused: !plan.paused }, plan)}>{plan.paused ? '恢復啟用' : '暫停'}</button>
        </div>
      </section>
      {waiting.length > 0 && <section className="card"><h2>待處理與下次預定</h2>{waiting.map(row)}</section>}
      <section className="card"><h2>歷史成交</h2>
        {!events.length && <p className="hint">還沒有成交紀錄。</p>}
        {events.map((event) => <div className="invest-plan-row" key={event.id}>
          <div><strong>{investDate(event)} {INVEST_KINDS[event.kind]}</strong><small>{event.quantity ?? '待補'} 股／單位 · {formatInvestmentAmount(event.cashAmount, event.cashCurrency)}
            {event.planPeriodId && ` · 原定 ${event.planPeriodId.slice(-10)}`}</small></div>
          <button type="button" className="btn" onClick={() => onOpen(event)}>查看投資</button></div>)}
      </section>
      {skipped.length > 0 && <section className="card"><h2>已跳過</h2>{skipped.map(row)}</section>}
    </>;
  }
  const shown = items.filter((item) => history ? handled(item) : !handled(item));
  return <>
    <section className="card">
      <div className="invest-plan-heading"><h2>投資計畫</h2><button type="button" className="btn primary" onClick={() => setView({ page: 'form', seriesId: '' })}>＋ 新增計畫</button></div>
      {!plans.length && <p className="hint">還沒有投資計畫。可建立定期定額，或由券商依條件買進的定額不定期計畫。</p>}
      {plans.map((item) => {
        const upcoming = next(item.seriesId);
        return <div className="invest-plan-row" key={item.seriesId}>
          <div><strong>{item.name}</strong><small>{assetName(item.asset)} · {cycleText(item)} · {stateText(item)}</small>
            <small>每次 {amountText(item)}</small>
            <small>本月 {totalsText(planTotals(snap.events, item.seriesId, month, today))}</small>
            {upcoming && <small>下次預定 {upcoming.dueDate}</small>}</div>
          <div className="invest-plan-buttons">
            {item.mode === 'flexible' && !item.paused && !planEnded(item) && <button type="button" className="btn primary" disabled={busy} onClick={() => onRegister(item)}>登記買進</button>}
            <button type="button" className="btn" onClick={() => setView({ page: 'detail', seriesId: item.seriesId })}>詳細</button></div>
        </div>;
      })}
    </section>
    {items.length > 0 && <section className="card">
      <h2>定期期別</h2>
      <div className="invest-actions" role="group" aria-label="期別狀態">
        <button type="button" className={history ? 'btn' : 'btn primary'} aria-pressed={!history} onClick={() => setHistory(false)}>待處理</button>
        <button type="button" className={history ? 'btn primary' : 'btn'} aria-pressed={history} onClick={() => setHistory(true)}>處理紀錄</button></div>
      {!shown.length && <p className="hint">{history ? '目前沒有處理紀錄。' : '目前沒有待處理的期別。'}</p>}
      {(history ? [...shown].reverse() : shown).map(row)}
    </section>}
  </>;
}
