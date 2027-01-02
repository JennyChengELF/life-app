import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { DateSwitcher } from '@life/ui/date-switcher';
import { budgetMonth, budgetYear, categoryBreakdown, categoryStatisticsAmount, fmtMoney, statisticsCurrencies, statisticsCurrency, statisticsDays, statisticsForPeriod, statisticsMonths, statisticsUnconverted, TWD_TOTAL, type MoneySnapshot, type MonthStats } from '@life/db';
import type { Editing } from '../App';
import { MonthNav } from './common';
import { InstallmentStats } from './InstallmentStats';

type Period = 'month' | 'year' | 'annual';
type StatTab = '收支' | '預算' | '分類' | '分期';
type CategoryKind = '支出' | '收入';
const sum = (values: number[]) => values.reduce((n, value) => n + value, 0);
const pct = (value: number) => `${(value * 100).toFixed(Math.abs(value) >= 0.1 ? 0 : 1)}%`;
const netClass = (value: number) => value < 0 ? 'amt-out' : 'amt-in';
const amount = (value: number, currency: string) => fmtMoney(value, currency, false);
const pathsOf = (stats: MonthStats, kind: CategoryKind) => kind === '支出' ? stats.expenseByPath : stats.incomeByPath;

function YearNav({ year, setYear }: { year: string; setYear: (y: string) => void }) {
  return <DateSwitcher title={`${year} 年`} previousLabel="前一年" nextLabel="後一年" onPrevious={() => setYear(String(Number(year) - 1))} onNext={() => setYear(String(Number(year) + 1))} />;
}

function AnnualTable({ label, totalLabel = '全年合計', children }: { label: string; totalLabel?: string; children: ReactNode }) {
  return <div className="annual-table-scroll" tabIndex={0} role="region" aria-label={`${label}年度明細，可左右滑動`}>
    <table className="annual-table"><thead><tr><th scope="col">{label}</th>{Array.from({ length: 12 }, (_, index) => <th scope="col" key={index}>{index + 1} 月</th>)}<th scope="col">{totalLabel}</th></tr></thead><tbody>{children}</tbody></table>
  </div>;
}

function AnnualRow({ name, values, total, currency = 'TWD', className = '' }: { name: ReactNode; values: number[]; total: number; currency?: string; className?: string }) {
  return <tr className={className}><th scope="row">{name}</th>{values.map((value, index) => <td key={index} className="num">{amount(value, currency)}</td>)}<td className="num annual-total">{amount(total, currency)}</td></tr>;
}

function Breakdown({ byPath, currency, parent = null, depth = 0 }: { byPath: Map<string, number>; currency: string; parent?: string | null; depth?: number }) {
  const [open, setOpen] = useState<string | null>(null);
  const items = categoryBreakdown(byPath, parent);
  const max = Math.max(1, ...items.map((item) => Math.abs(item.amount)));
  return <ul className={`dist ${depth ? 'sub' : ''}`}>{items.map((item) => <li key={item.path + item.name}>
    <button type="button" className={`dist-row ${item.hasChildren ? 'can-open' : ''}`} disabled={!item.hasChildren} aria-expanded={item.hasChildren ? open === item.path : undefined} onClick={() => setOpen(open === item.path ? null : item.path)}>
      <span className="dist-name">{item.hasChildren ? open === item.path ? '▼ ' : '▶ ' : ''}{item.name}</span>
      <span className="dist-bar"><i style={{ width: `${Math.abs(item.amount) / max * 100}%` }} /></span>
      <span className="dist-pct">{pct(item.share)}</span><span className="dist-num">{amount(item.amount, currency)}</span>
    </button>
    {open === item.path && <Breakdown byPath={byPath} currency={currency} parent={item.path} depth={depth + 1} />}
  </li>)}</ul>;
}

function AnnualCategoryRows({ total, months, currency, parent = null, depth = 0 }: { total: Map<string, number>; months: Map<string, number>[]; currency: string; parent?: string | null; depth?: number }) {
  const [open, setOpen] = useState<string | null>(null);
  return <>{categoryBreakdown(total, parent).map((item) => {
    const values = months.map((paths) => categoryStatisticsAmount(paths, item.path, item.path !== parent, currency));
    const label = <span className="annual-category-name" style={{ paddingInlineStart: `${depth * 12}px` }}>{item.hasChildren ? <button type="button" className="link" aria-expanded={open === item.path} onClick={() => setOpen(open === item.path ? null : item.path)}>{open === item.path ? '▼ ' : '▶ '}{item.name}</button> : item.name}</span>;
    return <Fragment key={item.path + item.name}><AnnualRow name={label} values={values} total={item.amount} currency={currency} />
      {open === item.path && item.hasChildren && <AnnualCategoryRows total={total} months={months} currency={currency} parent={item.path} depth={depth + 1} />}</Fragment>;
  })}</>;
}

function FlowTable({ rows, currency, onMonth }: { rows: { key: string; label: string; expense: number; income: number }[]; currency: string; onMonth?: (month: string) => void }) {
  const max = Math.max(1, ...rows.flatMap((row) => [Math.abs(row.expense), Math.abs(row.income)]));
  return <table className="stats-flow-table"><thead><tr><th scope="col">{onMonth ? '月份' : '日期'}</th><th scope="col">支出</th><th scope="col">收入</th><th scope="col">差額</th></tr></thead><tbody>
    {rows.map((row) => <tr key={row.key}>
      <th scope="row">{onMonth ? <button type="button" className="link" onClick={() => onMonth(row.key)}>{row.label}</button> : row.label}</th>
      <td className="num amt-out"><span>{amount(row.expense, currency)}</span><i className="stats-flow-bar out" style={{ width: `${Math.abs(row.expense) / max * 100}%` }} /></td>
      <td className="num amt-in"><span>{amount(row.income, currency)}</span><i className="stats-flow-bar in" style={{ width: `${Math.abs(row.income) / max * 100}%` }} /></td>
      <td className={`num ${netClass(row.income - row.expense)}`}>{amount(row.income - row.expense, currency)}</td>
    </tr>)}
  </tbody></table>;
}

function IncomeStats({ snap, period, month, year, selection, onMonth }: { snap: MoneySnapshot; period: Period; month: string; year: string; selection: string; onMonth: (value: string) => void }) {
  const currency = statisticsCurrency(selection);
  const selected = period === 'month' ? month : year;
  const stats = useMemo(() => statisticsForPeriod(snap, selected, selection), [snap, selected, selection]);
  const months = useMemo(() => period !== 'month' ? statisticsMonths(snap, year, selection) : [], [snap, year, selection, period]);
  const daily = useMemo(() => period === 'month' ? statisticsDays(snap, month, selection) : [], [snap, month, selection, period]);
  const metrics = [
    { name: '總支出', key: 'expense', value: stats.expense, className: 'amt-out' },
    { name: '總收入', key: 'income', value: stats.income, className: 'amt-in' },
    { name: '差額', key: 'net', value: stats.income - stats.expense, className: netClass(stats.income - stats.expense) },
    { name: '實際支出（不含投資類）', key: 'realExpense', value: stats.realExpense, className: 'amt-out' },
    { name: '實際收入（不含投資類）', key: 'realIncome', value: stats.realIncome, className: 'amt-in' },
  ] as const;
  if (period === 'annual') return <section className="card"><h2>收支年度明細（{year} 年）</h2><AnnualTable label="項目">{metrics.map((item) => <AnnualRow key={item.key} name={item.name} values={months.map((row) => item.key === 'net' ? row.income - row.expense : row[item.key])} total={item.value} currency={currency} />)}</AnnualTable></section>;
  return <section className="card">
    <div className="stat-grid">{metrics.map((item) => <div className="stat-tile" key={item.key}><div className="stat-label">{item.name}</div><div className={`stat-value ${item.className}`}>{fmtMoney(item.value, currency)}</div></div>)}</div>
    <h2>{period === 'month' ? '每日收支' : '每月收支'}</h2>
    {period === 'month' ? daily.length ? <FlowTable currency={currency} rows={daily.map((row) => ({ ...row, key: row.date, label: `${Number(row.date.slice(8))} 日` }))} /> : <p className="muted">這個月還沒有收支。</p>
      : <FlowTable currency={currency} onMonth={onMonth} rows={months.map((row) => ({ ...row, key: row.month, label: `${Number(row.month.slice(5))} 月` }))} />}
  </section>;
}

function BudgetStats({ snap, period, month, year }: { snap: MoneySnapshot; period: Period; month: string; year: string }) {
  const [metric, setMetric] = useState<'put' | 'used' | 'available'>('used');
  const monthly = useMemo(() => period === 'month' ? budgetMonth(snap, month) : null, [snap, month, period]);
  const annual = useMemo(() => period !== 'month' ? budgetYear(snap, year) : [], [snap, year, period]);
  if (period === 'annual') {
    const totalFor = (row: typeof annual[number]) => metric === 'available' ? row.yearEnd : metric === 'used' ? row.totalUsed : row.totalPut;
    return <section className="card"><h2>預算年度明細（{year} 年）</h2>
      <div className="seg stats-choice" aria-label="年度預算項目">{([['put', '放入'], ['used', '使用'], ['available', '月底可用']] as const).map(([key, label]) => <button type="button" key={key} className={metric === key ? 'active' : ''} onClick={() => setMetric(key)}>{label}</button>)}</div>
      <AnnualTable label="預算" totalLabel={metric === 'available' ? '年底可用' : '全年合計'}>{annual.map((row) => <AnnualRow key={row.budget.id} name={row.budget.name} values={row[metric]} total={totalFor(row)} />)}
        <AnnualRow name="合計" className="stats-table-total" values={Array.from({ length: 12 }, (_, index) => sum(annual.map((row) => row[metric][index])))} total={sum(annual.map(totalFor))} /></AnnualTable>
    </section>;
  }
  const rows = monthly ? monthly.rows.map((row) => ({ id: row.budget.id, name: row.budget.name, put: row.allocated + row.income, used: row.used, available: row.available }))
    : annual.map((row) => ({ id: row.budget.id, name: row.budget.name, put: row.totalPut, used: row.totalUsed, available: row.yearEnd }));
  return <section className="card"><h2>{period === 'month' ? '本月預算' : '全年預算'}</h2>
    <div className="stat-grid"><div className="stat-tile"><div className="stat-label">{period === 'month' ? '本月' : '全年'}放入</div><div className="stat-value">{fmtMoney(sum(rows.map((row) => row.put)))}</div></div><div className="stat-tile"><div className="stat-label">使用</div><div className="stat-value amt-out">{fmtMoney(sum(rows.map((row) => row.used)))}</div></div><div className="stat-tile"><div className="stat-label">{period === 'month' ? '月底' : '年底'}可用</div><div className={`stat-value ${netClass(sum(rows.map((row) => row.available)))}`}>{fmtMoney(sum(rows.map((row) => row.available)))}</div></div></div>
    <table className="stats-flow-table budget-stats-table"><thead><tr><th scope="col">預算</th><th scope="col">放入</th><th scope="col">使用</th><th scope="col">可用</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><th scope="row">{row.name}</th><td className="num">{amount(row.put, 'TWD')}</td><td className="num amt-out">{amount(row.used, 'TWD')}</td><td className={`num ${netClass(row.available)}`}>{amount(row.available, 'TWD')}</td></tr>)}
      <tr className="stats-table-total"><th scope="row">合計</th>{(['put', 'used', 'available'] as const).map((key) => <td key={key} className="num">{amount(sum(rows.map((row) => row[key])), 'TWD')}</td>)}</tr></tbody></table>
  </section>;
}

function CategoryStats({ snap, period, month, year, selection }: { snap: MoneySnapshot; period: Period; month: string; year: string; selection: string }) {
  const currency = statisticsCurrency(selection);
  const [kind, setKind] = useState<CategoryKind>('支出');
  const selected = period === 'month' ? month : year;
  const stats = useMemo(() => statisticsForPeriod(snap, selected, selection), [snap, selected, selection]);
  const monthly = useMemo(() => period === 'annual' ? statisticsMonths(snap, year, selection) : [], [snap, year, selection, period]);
  const paths = pathsOf(stats, kind);
  return <section className="card"><h2>{period === 'annual' ? '分類年度明細' : '分類統計'}</h2>
    <div className="seg stats-choice" aria-label="收支分類">{(['支出', '收入'] as const).map((value) => <button key={value} type="button" className={kind === value ? 'active' : ''} onClick={() => setKind(value)}>{value}</button>)}</div>
    {!paths.size ? <p className="muted">這段期間沒有{kind}分類紀錄。</p> : period === 'annual' ? <AnnualTable label="分類">
      <AnnualCategoryRows key={`${year}:${selection}:${kind}`} total={paths} months={monthly.map((row) => pathsOf(row, kind))} currency={currency} />
      <AnnualRow name="合計" className="stats-table-total" values={monthly.map((row) => kind === '支出' ? row.expense : row.income)} total={kind === '支出' ? stats.expense : stats.income} currency={currency} />
    </AnnualTable> : <><Breakdown key={`${selected}:${selection}:${kind}`} byPath={paths} currency={currency} /><p className="hint">點有 ▶ 的分類展開，子分類百分比佔上一層金額的比例。</p></>}
  </section>;
}

export function StatsView({ snap, initialMonth, onEdit }: { snap: MoneySnapshot; initialMonth: string; onEdit: (editing: Editing) => void }) {
  const [tab, setTab] = useState<StatTab>('收支');
  const [period, setPeriod] = useState<Period>('month');
  const [month, setMonth] = useState(initialMonth);
  const [year, setYear] = useState(initialMonth.slice(0, 4));
  const [selection, setSelection] = useState(TWD_TOTAL);
  const currencies = useMemo(() => statisticsCurrencies(snap), [snap]);
  const activeCurrency = currencies.includes(selection) ? selection : TWD_TOTAL;
  const updateMonth = (value: string) => { setMonth(value); setYear(value.slice(0, 4)); };
  const updateYear = (value: string) => { setYear(value); setMonth(`${value}-${month.slice(5)}`); };
  const currencyPicker = tab === '收支' || tab === '分類';
  const unconverted = useMemo(() => currencyPicker && activeCurrency === TWD_TOTAL ? statisticsUnconverted(snap, period === 'month' ? month : year) : [], [snap, period, month, year, activeCurrency, currencyPicker]);
  return <>
    <nav className="seg money-stats-tabs" aria-label="記帳統計">{(['收支', '預算', '分類', '分期'] as const).map((item) => <button type="button" key={item} className={tab === item ? 'active' : ''} aria-pressed={tab === item} onClick={() => setTab(item)}>{item}</button>)}</nav>
    {tab === '分期' ? <InstallmentStats snap={snap} onEdit={onEdit} /> : <>
      <section className="card stats-controls">
        <div className="seg stats-choice" aria-label="統計期間">{([['month', '月'], ['year', '年'], ['annual', '年度明細']] as const).map(([key, label]) => <button type="button" key={key} className={period === key ? 'active' : ''} onClick={() => setPeriod(key)}>{label}</button>)}</div>
        {period === 'month' ? <MonthNav month={month} setMonth={updateMonth} /> : <YearNav year={year} setYear={updateYear} />}
        {currencyPicker && <label className="field">統計幣別<select value={activeCurrency} onChange={(e) => setSelection(e.target.value)}>{currencies.map((currency) => <option key={currency} value={currency}>{currency === TWD_TOTAL ? '台幣加總' : currency === 'TWD' ? '台幣原幣' : `${currency} 原幣`}</option>)}</select></label>}
        {unconverted.length > 0 && <p className="hint warn">尚有未換算台幣的外幣交易 {sum(unconverted.map((item) => item.count))} 筆（{unconverted.map((item) => `${item.currency} ${item.count} 筆`).join('、')}），可切換原幣查看。</p>}
      </section>
      {tab === '收支' && <IncomeStats snap={snap} period={period} month={month} year={year} selection={activeCurrency} onMonth={(value) => { updateMonth(value); setPeriod('month'); }} />}
      {tab === '預算' && <BudgetStats snap={snap} period={period} month={month} year={year} />}
      {tab === '分類' && <CategoryStats snap={snap} period={period} month={month} year={year} selection={activeCurrency} />}
    </>}
  </>;
}
