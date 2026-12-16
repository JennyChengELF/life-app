import { accountLabel, monthlyReconcileRows, type MoneySnapshot } from '@life/db';
import { MonthNav } from './common';

export function MonthlyReconcileView({ snap, month, setMonth, onOpen, onAccounts }: {
  snap: MoneySnapshot;
  month: string;
  setMonth: (month: string) => void;
  onOpen: (account: string, completedCloseDate?: string) => void;
  onAccounts: () => void;
}) {
  const rows = monthlyReconcileRows(snap, month);
  return (
    <section className="card">
      <h2>每月對帳清單</h2>
      <MonthNav month={month} setMonth={setMonth} />
      {rows.length ? (
        <ul className="app-row-list">
          {rows.map(({ account, statement }) => {
            const completed = statement != null && statement.doneAt != null;
            return (
              <li key={statement?.id ?? account.id}>
                <button type="button" className="app-row" onClick={() => onOpen(account.name, completed ? statement.closeDate : undefined)}>
                  <span className="app-row-main">
                    <strong>{accountLabel(account)}</strong>
                    <small>{statement?.closeDate.replaceAll('-', '/') ?? '—'}</small>
                  </span>
                  <span className={`app-row-value tag ${completed ? 'ok' : 'warn'}`}>
                    {completed ? '已對帳' : '未對帳'}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : <p className="hint">目前沒有列入的帳戶。可到帳戶編輯勾選「列入每月對帳清單」。</p>}
      <button type="button" className="link" onClick={onAccounts}>管理帳戶</button>
    </section>
  );
}
