import { useMemo, useState } from 'react';
import { emptyForm, filterInstallments, fmtMoney, installmentGroups, installmentOverview, todayKey, type InstallmentAmount, type MoneySnapshot } from '@life/db';
import type { Editing } from '../App';

const amountText = (amounts: InstallmentAmount[]) => amounts.length ? amounts.map((item) => fmtMoney(item.amount, item.currency)).join('、') : fmtMoney(0);

export function InstallmentStats({ snap, onEdit }: { snap: MoneySnapshot; onEdit: (editing: Editing) => void }) {
  const today = todayKey();
  const groups = useMemo(() => installmentGroups(snap, today), [snap, today]);
  const overview = useMemo(() => installmentOverview(groups, today), [groups, today]);
  const [status, setStatus] = useState<'active' | 'completed' | 'all'>('active');
  const [year, setYear] = useState('');
  const [account, setAccount] = useState('');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const years = [...new Set(groups.flatMap((group) => group.periods.map((period) => period.txn.date.slice(0, 4))))].sort().reverse();
  const accounts = [...new Set(groups.flatMap((group) => group.accounts))].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
  const filtered = filterInstallments(groups, { status, year, account, query });

  return <>
    <section className="card">
      <h2>分期總覽</h2>
      <div className="stat-grid">
        <div className="stat-tile"><div className="stat-label">尚未完成</div><div className="stat-value">{overview.count} 筆</div></div>
        <div className="stat-tile"><div className="stat-label">剩餘金額</div><div className="stat-value amt-out">{amountText(overview.remaining)}</div></div>
        <div className="stat-tile"><div className="stat-label">本月分期金額</div><div className="stat-value">{amountText(overview.currentMonth)}</div></div>
      </div>
      <h3>未來各月預計付款金額</h3>
      {!overview.futureMonths.length ? <p className="muted">目前沒有未來的分期付款。</p> : <table className="stats-flow-table"><thead><tr><th scope="col">月份</th><th scope="col">分期金額</th></tr></thead><tbody>
        {overview.futureMonths.map((item) => <tr key={item.month}><th scope="row">{item.month.replace('-', ' 年 ')} 月</th><td className="num amt-out">{amountText(item.amounts)}</td></tr>)}
      </tbody></table>}
    </section>
    <section className="card">
      <h2>分期紀錄</h2>
      <div className="seg installment-status" aria-label="分期狀態">{([['active', '進行中'], ['completed', '已完成'], ['all', '全部']] as const).map(([key, label]) => <button type="button" key={key} className={status === key ? 'active' : ''} aria-pressed={status === key} onClick={() => setStatus(key)}>{label}</button>)}</div>
      <div className="installment-filters">
        <label className="field">年份<select value={year} onChange={(e) => setYear(e.target.value)}><option value="">全部年份</option>{years.map((value) => <option key={value} value={value}>{value} 年</option>)}</select></label>
        <label className="field">信用卡／付款帳戶<select value={account} onChange={(e) => setAccount(e.target.value)}><option value="">全部帳戶</option>{accounts.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
        <label className="field installment-query">關鍵字搜尋<input type="search" placeholder="項目、店家、備註或分類" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      </div>
      <p className="hint">共 {filtered.length} 筆；日期到達的期別視為已發生。</p>
      {!filtered.length && <p className="muted">沒有符合條件的分期紀錄。</p>}
      {filtered.map((group) => <div key={group.id} className="installment-group">
        <button type="button" className="installment-group-head" aria-expanded={expanded === group.id} onClick={() => setExpanded(expanded === group.id ? null : group.id)}>
          <div className="installment-name"><strong>{expanded === group.id ? '▼ ' : '▶ '}{group.name}</strong><small>{group.accounts.join('、')}</small><small>結束月份 {group.endDate.slice(0, 7)} · {group.completed ? '已完成' : '進行中'}</small></div>
          <div className="installment-numbers"><span>原始總額 <b>{amountText(group.original)}</b></span><span>進度 <b>{group.occurred} / {group.count} 期</b></span><span>剩餘 {group.remainingCount} 期 <b className="amt-out">{amountText(group.remaining)}</b></span></div>
        </button>
        {group.missingCount > 0 && <p className="hint warn">缺少 {group.missingCount} 期期別紀錄，金額依現有紀錄顯示。</p>}
        {group.legacy && !group.missingCount && <p className="hint">舊分期，總額依各期紀錄合計。</p>}
        {expanded === group.id && <div className="installment-periods">{group.periods.map(({ txn, index, count, payment }) => <div key={txn.id} className="installment-period-row">
          <div><b>第 {index} / {count} 期</b><small>{txn.date} · {txn.date <= today ? '已發生' : '未發生'}</small></div>
          <b className="num">{fmtMoney(payment.amount, payment.currency)}</b>
          <button type="button" onClick={() => onEdit({ form: emptyForm(), txn, back: { tab: 'stats' } })}>查看記帳</button>
        </div>)}</div>}
      </div>)}
    </section>
  </>;
}
