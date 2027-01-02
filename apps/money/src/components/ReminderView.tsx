import { useState, type ReactNode } from 'react';
import { addDays, emptyForm, fmtMoney, MONEY_REMINDER_TABS, monthEnd, type MoneyReminderOverview, type MoneyReminderTab, type MoneySnapshot } from '@life/db';
import { Icon } from '@life/ui/icon';
import type { Editing } from '../App';
import type { MoneyApi } from '../useMoney';
import { CheckForm } from './Stocktake';
import { recurringEntry } from './RecurringView';

interface Row {
  id: string;
  name: string;
  detail: string;
  amount?: string;
  date?: string | null;
  reminding: boolean;
  action?: ReactNode;
  extra?: ReactNode;
}

function ReminderRows({ rows, today }: { rows: Row[]; today: string }) {
  const sorted = [...rows].sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'));
  return <>
    {[true, false].map((reminding) => {
      const items = sorted.filter((row) => row.reminding === reminding);
      return <section className="card" key={String(reminding)}>
        <h2>{reminding ? '提醒項目' : '其他尚未結束'}{items.length > 0 && <small className="muted">（{items.length}）</small>}</h2>
        {!items.length && <p className="muted">{reminding ? '目前沒有需要提醒的項目。' : '目前沒有其他尚未結束的項目。'}</p>}
        {items.map((row) => <div key={row.id} className="money-reminder-row">
          <div className="money-reminder-info"><strong>{row.name}</strong><small className={row.date && row.date < today && row.reminding ? 'warn-text' : 'muted'}>{row.detail}</small></div>
          <div className="money-reminder-action">{row.amount && <strong className="num">{row.amount}</strong>}{row.action}</div>
          {row.extra && <div className="money-reminder-extra">{row.extra}</div>}
        </div>)}
      </section>;
    })}
  </>;
}

export function ReminderView({ api, snap, overview, today, tab, setTab, onBack, onSettings, onAccount, onCard, onRecurring, onEdit }: {
  api: MoneyApi; snap: MoneySnapshot; overview: MoneyReminderOverview; today: string; tab: MoneyReminderTab;
  setTab: (tab: MoneyReminderTab) => void; onBack: () => void; onSettings: () => void;
  onAccount: (account: string) => void; onCard: (account: string, closeDate: string) => void;
  onRecurring: (month: string) => void; onEdit: (editing: Editing) => void;
}) {
  const [checking, setChecking] = useState<string | null>(null);
  const currency = (name: string) => snap.accounts.find((account) => account.name === name)?.currency ?? 'TWD';
  const dateDetail = (date: string | null, description: string) => date ? `${description}日 ${date}${date < today ? '・已逾期' : date === today ? '・今日' : ''}` : '未設定期限';
  const openAccount = (name: string, label = '查看') => <button type="button" onClick={() => onAccount(name)}>{label}</button>;
  let rows: Row[] = [];
  switch (tab) {
    case '欠款追蹤': rows = overview.loans.map(({ item, reminding }) => ({ id: `${item.person}:${item.currency}`, name: `${item.person} 欠我`, detail: `已經 ${item.days} 天`, date: addDays(today, -item.days), amount: fmtMoney(item.amount, item.currency), reminding,
      action: <button type="button" onClick={() => onEdit({ form: { ...emptyForm('還款'), person: item.person, sub: '他還我', currency: item.currency }, back: { tab: 'reminders' } })}>記還款</button> })); break;
    case '定存追蹤': rows = overview.deposits.map(({ item, reminding }) => ({ id: item.id, name: item.account, detail: dateDetail(item.maturityDate, '到期'), date: item.maturityDate,
      amount: fmtMoney(item.principal, currency(item.account)), reminding, action: openAccount(item.account, '查看定存') })); break;
    case '票券追蹤': rows = overview.vouchers.map(({ item, reminding }) => ({ id: item.voucherId ?? item.account.id, name: `${item.account.name}${item.label ? `・${item.label}` : ''}`,
      detail: item.expiryDate ? dateDetail(item.expiryDate, '到期') : '無期限', date: item.expiryDate, amount: item.balance == null ? '餘額未知' : fmtMoney(item.balance, item.account.currency), reminding, action: openAccount(item.account.name, '查看票券') })); break;
    case '信用卡繳款': rows = [
      ...overview.cards.map(({ item, reminding }) => ({ id: `${item.account.id}:${item.closeDate}`, name: item.account.name,
        detail: `${dateDetail(item.dueDate, '繳款')}・${item.closeDate} 結帳${item.hasStatement ? '' : '（未建立帳單）'}`, date: item.dueDate,
        amount: item.amount == null ? '應繳金額未知' : fmtMoney(item.amount, item.account.currency), reminding,
        action: <button type="button" onClick={() => onCard(item.account.name, item.closeDate)}>查看帳單</button> })),
      ...overview.shortages.map(({ item, reminding }) => ({ id: `shortage:${item.account.id}`, name: item.account.name, detail: `自動扣款餘額不足${item.nextDue ? `・最早 ${item.nextDue} 繳款` : ''}`, date: item.nextDue,
        amount: `還要補 ${fmtMoney(item.shortage, item.account.currency)}`, reminding, action: openAccount(item.account.name, '查看帳戶') })),
    ]; break;
    case '固定支出': rows = overview.recurring.map(({ item, reminding }) => ({ id: item.id, name: item.rule.name, detail: dateDetail(item.dueDate, '到期'), date: item.dueDate,
      amount: `${item.rule.estimated ? '約 ' : ''}${fmtMoney(item.rule.amount, snap.accounts.find((a) => a.id === item.rule.accountId)?.currency ?? 'TWD')}`, reminding,
      action: <><button type="button" className="primary" disabled={api.busy} onClick={() => onEdit({ ...recurringEntry(item, snap), back: { tab: 'reminders' } })}>記帳</button><button type="button" onClick={() => onRecurring(item.dueDate.slice(0, 7))}>處理本期</button></> })); break;
    case '月底盤點': {
      rows = overview.stocktakes.flatMap((period) => {
        const end = monthEnd(`${period.month}-01`);
        const date = today < end ? today : end;
        return period.pending.map((account) => {
          const id = `${period.month}:${account.id}`;
          return { id, name: account.name, detail: `${period.month} 月底盤點・${period.to} 前`, date: period.to, reminding: period.active,
            action: <button type="button" onClick={() => setChecking(checking === id ? null : id)}>{checking === id ? '取消' : '盤點'}</button>,
            extra: checking === id ? <><p className="hint">{date} 結束時的餘額</p><CheckForm api={api} snap={snap} acc={account} date={date} onDone={() => setChecking(null)} /></> : undefined };
        });
      }); break;
    }
  }
  return <>
    <div className="page-head money-reminder-heading"><button type="button" className="link" onClick={onBack}><Icon name="left" size={18} /> 返回</button><h2>提醒</h2><button type="button" className="link" onClick={onSettings}><Icon name="settings" size={18} /> 設定</button></div>
    <nav className="seg money-reminder-tabs" aria-label="提醒分類">
      {MONEY_REMINDER_TABS.map((item) => <button type="button" key={item} className={tab === item ? 'active' : ''} aria-pressed={tab === item} onClick={() => { setTab(item); setChecking(null); }}>{item}{overview.counts[item] > 0 && <span className="money-reminder-tab-count"> {overview.counts[item]}</span>}</button>)}
    </nav>
    <ReminderRows rows={rows} today={today} />
  </>;
}
