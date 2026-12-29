import { useMemo } from 'react';
import { categoryMonths, fmtMoney, txnCurrency, txnMyNet, type Category, type CategoryMonth, type MoneySnapshot } from '@life/db';
import { Icon } from '@life/ui/icon';
import type { Editing } from '../App';
import { TxList, dayLabel } from './LedgerView';

/** 正在看哪個分類的交易、展開了哪些月份；修改交易後回來時保留。 */
export interface CategoryLog { id: string; open: string[] }

const monthTitle = (month: string) => `${Number(month.slice(0, 4))} 年 ${Number(month.slice(5))} 月`;

/** （2026-12-29 使用者決定：分類「⋯」可查看含子分類的全部交易，依年月分組、由近到遠，預設只展開本月。） */
export function CategoryTxns({ snap, category, log, setLog, onEdit }: {
  snap: MoneySnapshot; category: Category; log: CategoryLog; setLog: (log: CategoryLog | null) => void; onEdit: (editing: Editing) => void;
}) {
  const months = useMemo(() => categoryMonths(snap, category), [snap, category]);
  const toggle = (month: string) => setLog({ ...log, open: log.open.includes(month) ? log.open.filter((item) => item !== month) : [...log.open, month] });
  return <>
    <button type="button" className="link more-back" onClick={() => setLog(null)}><Icon name="left" size={18} /> 返回分類</button>
    <section className="card">
      <h2>{category.path}</h2>
      <p className="hint">{category.kind}・包含所有子分類的交易。一筆有多個分類時，合計只算這個分類的部分。</p>
      {!months.length && <p className="muted">這個分類還沒有交易紀錄。</p>}
      {months.map((group) => {
        const open = log.open.includes(group.month);
        return <div key={group.month} className="category-month">
          <button type="button" className="category-month-head" aria-expanded={open} onClick={() => toggle(group.month)}>
            <span>{open ? '▼' : '▶'} {monthTitle(group.month)}<small>{group.rows.length} 筆</small></span>
            <strong>{group.totals.map(({ currency, amount }) => fmtMoney(amount, currency)).join('＋')}</strong>
          </button>
          {open && <MonthRows group={group} snap={snap} category={category} onEdit={onEdit} />}
        </div>;
      })}
    </section>
  </>;
}

function MonthRows({ group, snap, category, onEdit }: { group: CategoryMonth; snap: MoneySnapshot; category: Category; onEdit: (editing: Editing) => void }) {
  const amounts = new Map(group.rows.map(({ txn, amount }) => [txn.id, amount]));
  const days = [...new Set(group.rows.map(({ txn }) => txn.date))];
  return <>{days.map((day) => <div key={day}>
    <div className="day-head">{dayLabel(day)}</div>
    <TxList list={group.rows.filter(({ txn }) => txn.date === day).map(({ txn }) => txn)} snap={snap}
      onEdit={(editing) => onEdit({ ...editing, back: { tab: 'categories' } })}
      extra={(txn) => {
        const { expense, income } = txnMyNet(txn), amount = amounts.get(txn.id)!;
        const shown = category.kind === '支出' ? expense - income : income - expense;
        return shown === amount || amount === 0 ? null : `此分類 ${fmtMoney(amount, txnCurrency(txn, snap.accounts))}`;
      }} />
  </div>)}</>;
}
