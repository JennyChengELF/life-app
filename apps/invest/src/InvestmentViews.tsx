import { useState, type CSSProperties, type ReactNode } from 'react';
import { fmtMoney, INVEST_KINDS, investDate, lotteryDates, todayKey, type Lottery, type InvestAsset, type InvestEvent, type InvestPosition, type InvestSnapshot } from '@life/db';
import { Icon, type IconName } from '@life/ui/icon';
import { DateSwitcher } from '@life/ui/date-switcher';
import { MonthCalendar } from '@life/ui/month-calendar';
import { dividendHint } from './Editor';
import { format, formatInvestmentAmount } from './display';

export const assetKinds = [
  { kind: 'stock', label: '股票', icon: 'trend', color: '#246dcc' },
  { kind: 'fund', label: '基金', icon: 'wallet', color: '#168477' },
  { kind: 'policy', label: '保單', icon: 'clipboard', color: '#7954b3' },
  { kind: 'pending', label: '類型待補', icon: 'tag', color: '#737b8a' },
] as const satisfies ReadonlyArray<{ kind: InvestAsset['kind']; label: string; icon: IconName; color: string }>;

const unit = (asset?: InvestAsset) => asset?.kind === 'stock' ? '股' : '單位';
const tradeDate = (event: InvestEvent) => event.kind === 'dividend' ? event.cashDate || event.tradeDate : investDate(event);
// （2026-12-13 使用者決定：投資月曆依交易種類分色，同類紀錄當天共用一個點。）
const tradeGroups = {
  buy: { label: '買進', color: '#367fe9' },
  sell: { label: '賣出／贖回', color: '#e56b3f' },
  switch: { label: '基金轉換', color: '#a672e7' },
  dividend: { label: '股利／配息', color: '#23a37a' },
  rebate: { label: '手續費折讓', color: '#2aa5b8' },
  policyFee: { label: '保費與費用', color: '#bc8512' },
  bonus: { label: '保單回饋', color: '#d65096' },
} as const;
type TradeGroup = typeof tradeGroups[keyof typeof tradeGroups];
const tradeGroupList = Object.values(tradeGroups);
// （2026-12-29 使用者決定：股票抽籤另外分類，預計和已完成用顏色區別。）
const lotteryGroups = { planned: { label: '抽籤預計', color: '#9aa3b2' }, done: { label: '抽籤已完成', color: '#5b4bc4' } } as const;
const groupByKind = {
  buy: tradeGroups.buy, sell: tradeGroups.sell, redeem: tradeGroups.sell, switch: tradeGroups.switch,
  rebate: tradeGroups.rebate, dividend: tradeGroups.dividend, stockDividend: tradeGroups.dividend, premium: tradeGroups.policyFee,
  insuranceCost: tradeGroups.policyFee, policyFee: tradeGroups.policyFee, bonus: tradeGroups.bonus,
} satisfies Record<InvestEvent['kind'], TradeGroup>;
const tradeGroup = (event: InvestEvent) => groupByKind[event.kind] ?? tradeGroups.policyFee;
const symbolOrder = new Intl.Collator('zh-TW');

function changes(events: InvestEvent[], assets: InvestAsset[]) {
  return events.flatMap((event) => {
    const date = tradeDate(event);
    const asset = assets.find((item) => item.id === event.asset);
    const group = tradeGroup(event);
    const negative = ['sell', 'redeem', 'switch', 'insuranceCost', 'policyFee'].includes(event.kind);
    const quantity = event.kind === 'dividend' || event.kind === 'rebate' || event.quantity == null ? null : event.quantity * (negative ? -1 : 1);
    const rows = [{ key: event.id, event, asset, date, group, quantity,
      label: event.kind === 'switch' ? '基金轉出' : INVEST_KINDS[event.kind], incoming: false }];
    if (event.kind !== 'switch' || !event.secondDate) return rows;
    return [...rows, { key: `${event.id}:in`, event, asset: assets.find((item) => item.id === event.secondAsset),
      date: event.secondDate, group, label: '基金轉入', quantity: event.secondQuantity, incoming: true }];
  }).filter((row) => row.date);
}

export function InvestmentCalendar({ day, setDate, events, lotteries }: { day: string; setDate: (date: string) => void; events: InvestEvent[]; lotteries: Lottery[] }) {
  type Mark = TradeGroup | typeof lotteryGroups[keyof typeof lotteryGroups];
  const allGroups: Mark[] = [...tradeGroupList, ...(lotteries.length ? [lotteryGroups.planned, lotteryGroups.done] : [])];
  const groupsByDate = new Map<string, Set<Mark>>();
  const record = (date: string, group: Mark) => {
    if (!date) return;
    const groups = groupsByDate.get(date) ?? new Set<Mark>();
    groups.add(group);
    groupsByDate.set(date, groups);
  };
  for (const event of events) {
    const group = tradeGroup(event);
    record(tradeDate(event), group);
    if (event.kind === 'switch') record(event.secondDate, group);
  }
  for (const { date, done } of lotteryDates(lotteries)) record(date, done ? lotteryGroups.done : lotteryGroups.planned);
  return <>
    <MonthCalendar selected={day} setDate={setDate} wrapMarks dayInfo={(date) => {
      const groups = groupsByDate.get(date);
      if (!groups) return null;
      const marks = allGroups.filter((group) => groups.has(group));
      return { marks, label: marks.map(({ label }) => label).join('、') };
    }} />
    <ul className="invest-calendar-legend" aria-label="投資日曆圖例">
      {allGroups.map(({ label, color }) => <li key={label}><i style={{ backgroundColor: color }} aria-hidden="true" />{label}</li>)}
    </ul>
  </>;
}

function TradeRows({ rows, snap, onOpen, shortages }: {
  rows: ReturnType<typeof changes>; snap: InvestSnapshot; shortages: Set<string>; onOpen: (event: InvestEvent) => void;
}) {
  return <ul className="app-row-list">{rows.map(({ key, event, asset, label, quantity, incoming }) => {
    const kind = assetKinds.find((item) => item.kind === asset?.kind) ?? assetKinds[3];
    const hint = dividendHint(event, snap);
    const source = event.kind === 'rebate' ? snap.events.find((item) => item.id === event.sourceEvent) : undefined;
    return <li key={key}><button type="button" className="app-row" onClick={() => onOpen(event)}>
      <span className={`invest-row-icon invest-kind-${kind.kind}`}><Icon name={kind.icon} /></span>
      <span className="app-row-main">
        <strong>{asset ? `${asset.symbol} ${asset.name}` : '標的待補'}</strong>
        <small>{label}{!incoming && event.cashAmount != null && ` · ${fmtMoney(event.cashAmount, event.cashCurrency)}`}</small>
        {shortages.has(event.id) && <small className="invest-row-alert">買進資料待補，損益尚未計算</small>}
        {hint.startsWith('股數待核對') && <small className="invest-row-alert">{hint}</small>}
        {source && <small>原交易 {investDate(source)} {INVEST_KINDS[source.kind]}</small>}
        {(event.kind === 'dividend' || event.kind === 'rebate') && !event.moneyId && <small>尚未連結記帳</small>}
      </span>
      {quantity != null && <strong className={`app-row-value ${quantity < 0 ? 'invest-quantity-out' : 'invest-quantity-in'}`}>
        {quantity > 0 ? '+' : quantity < 0 ? '−' : ''}{format(Math.abs(quantity))} {unit(asset)}
      </strong>}
      {quantity == null && event.kind !== 'dividend' && event.kind !== 'rebate' && <small className="app-row-value">數量待補</small>}
    </button></li>;
  })}</ul>;
}

export function DayInvestmentList({ day, snap, onOpen, shortages, lotteries, onOpenLottery }: {
  lotteries: Lottery[]; onOpenLottery: (id: string) => void;
  day: string; snap: InvestSnapshot; shortages: Set<string>; onOpen: (event: InvestEvent) => void;
}) {
  const rows = changes(snap.events.filter((row) => !row.removePending), snap.assets).filter((row) => row.date === day);
  const draws = lotteryDates(lotteries).filter((row) => row.date === day);
  return <div className="invest-day-list">
    <h2>{day} 投資紀錄</h2>
    {!rows.length && !draws.length && <section className="card"><p className="day-record-empty">這天沒有投資紀錄</p></section>}
    {draws.length > 0 && <section className="card"><h3>股票抽籤</h3><ul className="app-row-list">{draws.map(({ lottery, label, done }) => {
      const asset = snap.assets.find((item) => item.id === lottery.asset);
      return <li key={`${lottery.id}:${label}`}><button type="button" className="app-row" onClick={() => onOpenLottery(lottery.id)}>
        <span className="invest-row-icon"><Icon name="tag" /></span>
        <span className="app-row-main"><strong>{asset ? `${asset.symbol} ${asset.name !== asset.symbol ? asset.name : ''}` : '標的待補'}</strong><small>{label}{lottery.broker && ` · ${lottery.broker}`}</small></span>
        <span className={`lottery-badge ${done ? 'ok' : 'muted'}`}>{done ? '已完成' : '預計'}</span></button></li>;
    })}</ul></section>}
    {assetKinds.map(({ kind, label }) => {
      const group = rows.filter((row) => (row.asset?.kind ?? 'pending') === kind);
      if (!group.length) return null;
      return <section className="card" key={kind}>
        <h3>{kind === 'policy' ? '保險' : label}</h3>
        {tradeGroupList.map((trade) => {
          const items = group.filter((row) => row.group === trade);
          return items.length > 0 && <section key={trade.label} className="invest-trade-group">
            <h4>{trade.label}</h4><TradeRows rows={items} snap={snap} shortages={shortages} onOpen={onOpen} />
          </section>;
        })}
      </section>;
    })}
  </div>;
}

export function marketValueTwd(position: InvestPosition) {
  const { asset, quantity } = position;
  if (quantity <= 0 || asset.quote == null || !asset.currency) return null;
  const fx = asset.currency === 'TWD' ? 1 : asset.quoteFx;
  return fx && fx > 0 ? quantity * asset.quote * fx : null;
}

export function InvestmentAllocation({ positions }: { positions: InvestPosition[] }) {
  const held = positions.filter((position) => position.quantity > 0 || position.incomplete);
  const values = assetKinds.slice(0, 3).map((kind) => ({ ...kind,
    value: held.filter((position) => position.asset.kind === kind.kind && !position.incomplete).reduce((sum, item) => sum + (marketValueTwd(item) ?? 0), 0),
  }));
  const total = values.reduce((sum, item) => sum + item.value, 0);
  const missing = held.filter((item) => item.asset.kind === 'pending' || item.incomplete || marketValueTwd(item) == null).length;
  let angle = 0;
  const colors = values.filter(({ value }) => value > 0).map(({ color, value }) => {
    const start = angle;
    angle += value / total * 100;
    return `${color} ${start}% ${angle}%`;
  });
  const pie = colors.length === 1 ? values.find(({ value }) => value > 0)?.color
    : colors.length ? `conic-gradient(${colors.join(', ')})` : undefined;
  return <section className="card">
    <h2>持有成分</h2>
    <div className="invest-allocation">
      {pie && <div className="invest-allocation-pie" style={{ background: pie }} aria-hidden="true" />}
      <div><p>目前台幣市值合計 <strong>{held.length && missing === held.length ? '—' : fmtMoney(total)}</strong></p>
        {missing > 0 && <p className="hint">{missing} 檔待估值。金額和佔比以已有估值的標的計算。</p>}
        {!total && <p className="hint">目前沒有可顯示的市值佔比。</p>}
        <ul className="app-row-list invest-allocation-legend">{values.map(({ kind, label, value, color }) => <li key={kind}>
          <span><i style={{ '--legend-color': color } as CSSProperties} />{label}</span>
          <strong>{fmtMoney(value)}</strong><span>{total ? `${format(Math.round(value / total * 1000) / 10)}%` : '—'}</span>
        </li>)}</ul>
      </div>
    </div>
  </section>;
}

export function AssetDirectory({ assets, positions, onOpen, onNew }: {
  assets: InvestAsset[]; positions: Map<string, InvestPosition>; onOpen: (asset: InvestAsset) => void; onNew: () => void;
}) {
  const [filter, setFilter] = useState<'all' | 'included' | 'excluded'>('all');
  const shown = assets.filter((asset) => filter === 'all' || asset.excludeStats === (filter === 'excluded'));
  return <section className="card">
    <h2>標的與保單</h2>
    <label className="field">統計歸屬<select value={filter} onChange={(event) => setFilter(event.currentTarget.value as typeof filter)}>
      <option value="all">全部</option><option value="included">納入一般投資統計</option><option value="excluded">不納入一般投資統計</option></select></label>
    {!shown.length && <p className="hint">沒有符合的標的。</p>}
    {assetKinds.map(({ kind, label }) => {
      // （2026-12-13 使用者決定：按類型分組後依代號排序。）
      const group = shown.filter((asset) => asset.kind === kind).sort((a, b) => symbolOrder.compare(a.symbol, b.symbol));
      return group.length > 0 && <section className="invest-trade-group" key={kind}>
        <h3>{kind === 'policy' ? '保險' : label}</h3>
        <ul className="app-row-list">{group.map((asset) => <li key={asset.id}>
          <button type="button" className="app-row" onClick={() => onOpen(asset)}>
            <span className="app-row-main"><strong>{asset.symbol} {asset.name}</strong>
              <small>{[asset.currency, asset.account, asset.excludeStats && '不納入一般統計'].filter(Boolean).join(' · ')}</small></span>
            <span className="app-row-value">{format(positions.get(asset.id)?.quantity ?? 0)} {unit(asset)}</span><Icon name="right" />
          </button>
        </li>)}</ul>
      </section>;
    })}
    <div className="invest-actions"><button className="primary" type="button" onClick={onNew}><Icon name="plus" /> 新增標的</button></div>
  </section>;
}

function PaidDividends({ asset, events }: { asset: InvestAsset; events: InvestEvent[] }) {
  const through = todayKey();
  const cash = new Map<string, number>();
  let shares = 0;
  for (const event of events) {
    const date = tradeDate(event);
    if (!date || date > through) continue;
    if (event.kind === 'dividend' && event.cashAmount != null) {
      const currency = event.cashCurrency.trim().toUpperCase();
      cash.set(currency, (cash.get(currency) ?? 0) + event.cashAmount);
    } else if (event.kind === 'stockDividend') {
      shares += event.quantity ?? 0;
    }
  }
  const amounts = [...cash].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]) => formatInvestmentAmount(amount, currency));
  return <div className="invest-dividend-summary">
    <p>已配息金額 <strong>{amounts.length ? amounts.join(' · ') : '—'}</strong></p>
    <p>已配發{unit(asset) === '股' ? '股數' : '單位數'} <strong>{format(shares)} {unit(asset)}</strong></p>
  </div>;
}

const monthLabel = (month: string) => `${Number(month.slice(0, 4))} 年 ${Number(month.slice(5))} 月`;

function AssetTradeMonth({ month, children }: { month: string; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  return <details className="invest-trade-month" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>{monthLabel(month)}</summary>
    {expanded && children}
  </details>;
}

export function AssetDetail({ asset, position, day, snap, shortages, onOpen, onBack, onEdit }: {
  asset: InvestAsset; position?: InvestPosition; day: string; snap: InvestSnapshot; shortages: Set<string>;
  onOpen: (event: InvestEvent) => void; onBack: () => void; onEdit: () => void;
}) {
  const [month, setMonth] = useState(day.slice(0, 7));
  const listAllMonths = asset.kind === 'stock' || asset.kind === 'fund';
  const events = snap.events.filter((event) => !event.removePending && (event.asset === asset.id || event.secondAsset === asset.id));
  const rows = changes(events, snap.assets).filter((row) => row.asset?.id === asset.id).sort((a, b) => b.date.localeCompare(a.date));
  const months = new Map<string, Map<string, typeof rows>>();
  for (const row of rows) {
    const key = row.date.slice(0, 7);
    const dates = months.get(key) ?? new Map<string, typeof rows>();
    const items = dates.get(row.date) ?? [];
    items.push(row);
    dates.set(row.date, items);
    months.set(key, dates);
  }
  const renderDates = (dates: Map<string, typeof rows>) => [...dates].map(([date, items]) => <section className="invest-trade-group" key={date}>
    <h3>{date}</h3><TradeRows rows={items} snap={snap} shortages={shortages} onOpen={onOpen} />
  </section>);
  const changeMonth = (offset: number) => {
    const [year, current] = month.split('-').map(Number);
    const next = new Date(year, current - 1 + offset, 1);
    setMonth(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`);
  };
  const value = position ? marketValueTwd(position) : null;
  return <>
    <section className="card">
      <button type="button" className="link more-back" onClick={onBack}><Icon name="left" size={18} /> 返回標的與保單</button>
      <h2>{asset.symbol} {asset.name}</h2>
      <p className="hint">{[assetKinds.find(({ kind }) => kind === asset.kind)?.label, asset.currency, asset.account, asset.excludeStats && '不納入一般投資統計'].filter(Boolean).join(' · ')}</p>
      <p>目前持有 <strong>{format(position?.quantity ?? 0)} {unit(asset)}</strong>{value != null && ` · 市值 ${fmtMoney(value)}`}</p>
      <PaidDividends asset={asset} events={events.filter((event) => event.asset === asset.id)} />
      {position && position.quantity > 0 && value == null && <p className="hint">待估值</p>}
      {asset.kind === 'fund' && <div className="invest-valuation-summary">
        <p><span>最新淨值 <strong>{format(asset.quote)}{asset.quote != null && asset.currency && ` ${asset.currency}`}</strong></span><small>報價日期 {asset.quoteDate || '—'}</small></p>
        <p><span>估值用台幣匯率 <strong>{format(asset.quoteFx)}</strong></span><small>估值匯率日期 {asset.quoteFxDate || '—'}</small></p>
      </div>}
      <button type="button" onClick={onEdit}><Icon name="pencil" /> 修改標的</button>
    </section>
    {listAllMonths ? <section className="card">
      <h2>交易紀錄</h2>
      {/* （2026-12-13 使用者決定：股票、基金列出有紀錄的所有月份，預設收合。） */}
      {months.size ? [...months].map(([key, dates]) => <AssetTradeMonth key={key} month={key}>{renderDates(dates)}</AssetTradeMonth>)
        : <p className="hint">沒有交易紀錄</p>}
    </section> : <section className="card">
      <DateSwitcher
        title={<h2>{monthLabel(month)}</h2>}
        previousLabel="上個月"
        nextLabel="下個月"
        onPrevious={() => changeMonth(-1)}
        onNext={() => changeMonth(1)}
      />
      {months.has(month) ? renderDates(months.get(month)!) : <p className="hint">這個月沒有交易紀錄</p>}
    </section>}
  </>;
}
