import { useMemo, useState } from 'react';
import { Icon } from '@life/ui/icon';
import type { Account, MoneySnapshot } from '@life/db';
import {
  accountBalance,
  accountLabel,
  canReconcile,
  cardOriginal,
  cardTxnStatus,
  checkDiff,
  defaultCloseDate,
  emptyForm,
  fmtMoney,
  monthlyCloseDate,
  reconciledAccountsByTxn,
  statementPeriodOptions,
  stmtAmount,
  todayKey,
  toHHmm,
  txnTitle,
  vouchersOf,
} from '@life/db';
import type { MoneyApi } from '../useMoney';
import type { Editing } from '../App';
import { AccountForm } from './SettingsView';
import { DepositList } from './Deposits';
import { CheckForm, defaultCheckDate, DiffText } from './Stocktake';
import { dayLabel, subText } from './LedgerView';
import { MonthNav } from './common';
import { AutoPayCard } from './AutoPayCard';

/**
 * 帳戶明細頁（2026-11-18 確認：點帳戶進來）：餘額、這個帳戶的交易、修改帳戶 / 帳單對帳 / 盤點
 */
export function AccountDetail({
  api,
  snap,
  acc,
  onBack,
  backLabel = '帳戶',
  onEdit,
  openReconcile,
  onOpenAccount,
  month,
  setMonth,
  fromMonthly,
  reconcileCloseDate,
}: {
  api: MoneyApi;
  snap: MoneySnapshot;
  acc: Account;
  onBack: () => void;
  backLabel?: string;
  onEdit: (e: Editing) => void;
  openReconcile: (closeDate: string) => void;
  onOpenAccount: (name: string) => void;
  month: string;
  setMonth: (month: string) => void;
  fromMonthly?: boolean;
  reconcileCloseDate?: string;
}) {
  const [panel, setPanel] = useState<'edit' | 'check' | null>(null);
  const [checkDate, setCheckDate] = useState(() => defaultCheckDate(snap));
  const card = acc.type === '信用卡';
  const showReconcileStatus = card || acc.type === '銀行';
  const reconciled = useMemo(() => showReconcileStatus ? reconciledAccountsByTxn(snap) : null, [showReconcileStatus, snap]);
  const bal = accountBalance(acc, snap.txns);
  const statementOptions = statementPeriodOptions(snap.statements, acc.name);
  const statements = statementOptions.map(({ statement }) => statement);
  const monthStatements = statements.filter((s) => s.closeDate.startsWith(month));
  // （2026-12-17 使用者決定：從每月清單進來沿用所選月份。）
  const closeDate = fromMonthly
    ? (reconcileCloseDate?.startsWith(month) ? reconcileCloseDate : monthStatements.find((s) => s.doneAt == null)?.closeDate ?? monthStatements[0]?.closeDate ?? monthlyCloseDate(acc, month))
    : statements[0] && !statements[0].doneAt ? statements[0].closeDate : defaultCloseDate(acc, todayKey());
  const payFrom = card && acc.autoPayAccount ? snap.accounts.find((a) => a.name === acc.autoPayAccount) : undefined;
  const checks = snap.balanceChecks.filter((c) => c.account === acc.name).reverse();
  const txns = snap.txns.filter((t) => t.date.startsWith(month) && (stmtAmount(t, acc) !== 0 || cardOriginal(t, acc) != null));
  const back: Editing['back'] = { tab: 'accounts' };
  const byDay = new Map<string, typeof txns>();
  for (const t of txns) byDay.set(t.date, [...(byDay.get(t.date) ?? []), t]);
  const toggle = (p: 'edit' | 'check') => setPanel(panel === p ? null : p);

  return (
    <>
      <section className="card">
        <div className="page-head">
          <button className="link" onClick={onBack}>
            ‹ {backLabel}
          </button>
          <h2>{accountLabel(acc)}</h2>
        </div>
        <p className="muted small">
          {[acc.org, acc.type, acc.currency !== 'TWD' ? acc.currency : null, card && acc.closingDay ? `每月 ${acc.closingDay} 號結帳` : null, card && acc.dueDay ? `${acc.dueDay} 號繳款` : null]
            .filter(Boolean)
            .join('・')}
        </p>
        {card && acc.autoPayAccount && (
          payFrom?.type === '銀行' && payFrom.currency === acc.currency && !payFrom.archived
            ? <p className="muted small">自動扣款：<button className="link small" onClick={() => onOpenAccount(payFrom.name)}>{accountLabel(payFrom)}</button></p>
            : <p className="warn-text small">自動扣款帳戶「{acc.autoPayAccount}」找不到、已停用，或類型、幣別不符，請在「修改帳戶」重新選擇</p>
        )}
        <div className="big-balance">
          {bal == null ? (
            <span className="muted">沒設期初餘額</span>
          ) : card ? (
            <>
              未繳 <b className="num">{fmtMoney(Math.max(0, -bal), acc.currency)}</b>
              {bal > 0 && <small className="muted">（溢繳 {fmtMoney(bal, acc.currency)}）</small>}
            </>
          ) : (
            <b className={`num ${bal < 0 ? 'amt-out' : ''}`}>{fmtMoney(bal, acc.currency)}</b>
          )}
        </div>
        <div className="add-bar">
          <button className={panel === 'edit' ? 'active' : ''} onClick={() => toggle('edit')}>
            ✏️ 修改帳戶
          </button>
          {canReconcile(acc) && <button onClick={() => openReconcile(closeDate)}>🧾 帳單對帳</button>}
          <button className={panel === 'check' ? 'active' : ''} onClick={() => toggle('check')}>
            <Icon name="calculator" size={18} className="inline-icon" /> 盤點
          </button>
        </div>
        {panel === 'edit' && <AccountForm api={api} snap={snap} acc={acc} onDone={() => setPanel(null)} />}
        {panel === 'check' && (
          <div className="subbox">
            <label className="field">
              盤點哪一天的餘額（那天結束時）
              <input type="date" value={checkDate} onChange={(e) => e.target.value && setCheckDate(e.target.value)} />
            </label>
            <CheckForm api={api} snap={snap} acc={acc} date={checkDate} onDone={() => setPanel(null)} />
          </div>
        )}
        {acc.type === '定存' && <DepositList api={api} snap={snap} acc={acc} />}
        {acc.type === '禮券' && <div className="subbox">
          <h3>票券管理</h3>
          {acc.openingBalance != null && <p className="hint">帳戶舊餘額與既有未分配票券的交易仍保留，新取得票券可在下方管理。</p>}
          <div className="add-bar">
            <button onClick={() => onEdit({ form: { ...emptyForm('轉帳'), toAccount: acc.name }, back })}>購買／兌換</button>
            <button onClick={() => onEdit({ form: { ...emptyForm('收入'), account: acc.name }, back })}>免費取得</button>
            <button onClick={() => onEdit({ form: { ...emptyForm('支出'), account: acc.name }, back })}>使用票券</button>
          </div>
          {vouchersOf(snap.txns, snap.accounts, todayKey()).filter((v) => v.accountId === acc.id).map((v) => {
            const expired = !!v.expiryDate && v.expiryDate < todayKey();
            const source = snap.txns.find((t) => t.id === v.transactionId);
            return <div key={v.id} className="list-row">
              <div className="grow"><b>{v.label || '票券'}</b><div className="muted small">{v.expiryDate ?? '無期限'}{expired ? '（已過期）' : v.balance <= 0 ? '（已用完）' : ''}</div></div>
              <span className="num">{fmtMoney(expired ? 0 : v.balance, acc.currency)} / {fmtMoney(v.amount, acc.currency)}</span>
              {source && <button className="link" onClick={() => onEdit({ form: emptyForm(), txn: source, back })}>明細</button>}
            </div>;
          })}
        </div>}
      </section>

      <AutoPayCard snap={snap} acc={acc} onOpenAccount={onOpenAccount} />

      {checks.length > 0 && (
        <section className="card">
          <h2>盤點紀錄</h2>
          {checks.slice(0, 6).map((c) => {
            const d = checkDiff(acc, c, snap.txns);
            return (
              <div className="check-hist" key={c.id}>
                <span className="num">{c.date.replace(/-/g, '/')}</span>
                <span className="num">實際 {fmtMoney(c.actual, acc.currency)}</span>
                <span className="grow">
                  {d.original != null && d.original !== d.now && (
                    <span className="muted small">
                      原本 <DiffText diff={d.original} currency={acc.currency} /> → 現在{' '}
                    </span>
                  )}
                  <DiffText diff={d.now} currency={acc.currency} />
                </span>
                {d.now != null && d.now !== 0 && (
                  <button
                    onClick={() =>
                      confirm(`找不到原因的差額 ${fmtMoney(Math.abs(d.now!), acc.currency)}，記為盤點${(acc.type === '信用卡' ? -d.now! : d.now!) > 0 ? '收入' : '支出'}讓餘額對得上？儲存後可補分類與預算。`) && api.run((s) => s.adjustBalance(c))
                    }
                  >
                    調整差額
                  </button>
                )}
                <button className="link small danger-text" onClick={() => confirm('刪除這次盤點？') && api.run((s) => s.deleteBalanceCheck(c))}>
                  刪除
                </button>
              </div>
            );
          })}
          <p className="hint">有差額時，先照實際日期補登漏記的，差額會自動重算；找不到原因再按「調整差額」。</p>
        </section>
      )}

      {canReconcile(acc) && statements.length > 0 && (
        <section className="card">
          <h2>帳單</h2>
          <select aria-label="選擇帳單" value="" onChange={(e) => e.currentTarget.value && openReconcile(e.currentTarget.value)}>
            <option value="">請選擇帳單</option>
            {statementOptions.map(({ statement, label }) => <option key={statement.id} value={statement.closeDate}>{label}</option>)}
          </select>
        </section>
      )}

      <section className="card">
        <MonthNav month={month} setMonth={setMonth} />
        {txns.length === 0 && <p className="muted">這個月沒有紀錄</p>}
        {[...byDay].map(([date, list]) => (
          <div key={date}>
            <div className="day-head">{dayLabel(date)}</div>
            <ul className="tx-list">
              {list.map((t) => {
                const amt = stmtAmount(t, acc);
                const original = t.twdAmount == null ? cardOriginal(t, acc) : null;
                const status = card ? cardTxnStatus(snap, t, acc.name) : null;
                // 帳戶的錢變多 = 綠；信用卡刷卡（欠款變多）= 紅
                const more = card ? (original ?? amt) < 0 : amt > 0;
                return (
                  <li key={t.id} className="tx-row" onClick={() => onEdit({ form: emptyForm(), txn: t, back })}>
                    <span className="muted small num">{t.dateOnly ? '' : toHHmm(t.time)}</span>
                    <div className="tx-main">
                      <div className="tx-title">
                        {txnTitle(t)}
                        {status && <span className={`tag ${status === '已繳' ? 'ok' : status === '未出帳' ? 'dim' : 'warn'}`}>{status}</span>}
                        {reconciled?.get(t.id)?.has(acc.name) && <span className="tag ok">已對帳</span>}
                      </div>
                      <div className="tx-sub">{subText(t, snap.sharedTags)}</div>
                    </div>
                    <div className={`tx-amt ${more ? 'amt-in' : 'amt-out'}`}>
                      {more ? '+' : '−'}
                      {original != null ? <>{fmtMoney(Math.abs(original), t.origCurrency!)}<small className="muted"> 台幣未換算</small></> : fmtMoney(Math.abs(amt), acc.currency)}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </section>
    </>
  );
}
