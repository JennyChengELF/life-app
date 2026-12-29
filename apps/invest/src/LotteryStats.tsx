import { useMemo, useState } from 'react';
import { fmtMoney, investRealizedResults, lotteryFunds, lotteryStats, todayKey, type investPortfolio, type InvestAsset, type InvestSnapshot, type Lottery } from '@life/db';
import { format } from './display';
import { marketValueTwd } from './InvestmentViews';

type Period = 'month' | 'year' | 'all';

/** （2026-12-29 使用者決定：成績與費用依實際申購日歸屬期間，申購資金與股票損益顯示目前狀況。） */
export function LotteryStats({ snap, lotteries, portfolio, onAsset }: {
  snap: InvestSnapshot; lotteries: Lottery[]; portfolio: ReturnType<typeof investPortfolio>; onAsset: (asset: InvestAsset) => void;
}) {
  const today = todayKey();
  const [period, setPeriod] = useState<Period>('year');
  const [month, setMonth] = useState(today.slice(0, 7));
  const [year, setYear] = useState(today.slice(0, 4));
  const [broker, setBroker] = useState('');
  const [symbol, setSymbol] = useState('');
  const assets = new Map(snap.assets.map((asset) => [asset.id, asset]));
  const active = lotteries.filter((l) => !l.removePending);
  const brokers = [...new Set(active.map((l) => l.broker).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
  const stocks = [...new Map(active.flatMap((l) => { const asset = assets.get(l.asset); return asset ? [[asset.symbol, asset.name] as const] : []; }))].sort(([a], [b]) => a.localeCompare(b));
  const rows = active.filter((l) => (!broker || l.broker === broker) && (!symbol || assets.get(l.asset)?.symbol === symbol));
  const years = [...new Set([today.slice(0, 4), ...active.map((l) => (l.appliedDate || l.closeDate || l.openDate).slice(0, 4)).filter(Boolean)])].sort().reverse();
  const stats = lotteryStats(rows, period === 'month' ? month : period === 'year' ? year : ''), funds = lotteryFunds(rows);
  const results = useMemo(() => new Map(investRealizedResults(snap.assets, snap.events, today, portfolio.gains).map((row) => [row.asset.id, row])), [snap, today, portfolio]);
  // 只有「不納入一般投資統計」的標的在這裡看損益，避免和一般投資統計重複。
  const held = [...new Set(rows.map((l) => l.asset))].flatMap((id) => {
    const asset = assets.get(id), position = portfolio.positions.get(id), realized = results.get(id);
    return asset?.excludeStats && (position?.quantity || position?.incomplete || realized) ? [{ asset, position, realized }] : [];
  });
  const card = (label: string, value: string | number, hint?: string) => <div key={label}><dt>{label}</dt><dd>{value}{hint && <small>{hint}</small>}</dd></div>;
  return <>
    <section className="card"><h2>股票抽籤</h2>
      <div className="seg lottery-tabs" role="group" aria-label="統計期間">{([['month', '月'], ['year', '年'], ['all', '全部']] as const).map(([key, label]) =>
        <button type="button" key={key} aria-pressed={period === key} className={period === key ? 'active' : ''} onClick={() => setPeriod(key)}>{label}</button>)}</div>
      <div className="invest-grid">
        {period === 'month' && <label className="field">月份<input type="month" value={month} onChange={(e) => setMonth(e.currentTarget.value || today.slice(0, 7))} /></label>}
        {period === 'year' && <label className="field">年份<select value={year} onChange={(e) => setYear(e.currentTarget.value)}>{years.map((item) => <option key={item}>{item}</option>)}</select></label>}
        <label className="field">券商<select value={broker} onChange={(e) => setBroker(e.currentTarget.value)}><option value="">全部券商</option>{brokers.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label className="field">股票<select value={symbol} onChange={(e) => setSymbol(e.currentTarget.value)}><option value="">全部股票</option>{stocks.map(([code, name]) => <option key={code} value={code}>{code} {name !== code && name}</option>)}</select></label>
      </div></section>
    <section className="card"><h2>抽籤成績</h2><dl className="lottery-stats">
      {card('中籤率', stats.rate == null ? '—' : `${format(Math.round(stats.rate * 1000) / 10)}%`, '中籤 ÷（中籤＋未中籤）')}
      {card('實際參加', `${stats.joined} 次`)}{card('中籤', `${stats.won} 次`)}{card('未中籤', `${stats.lost} 次`)}{card('等待開獎', `${stats.waiting} 次`)}{card('有意申購', `${stats.planned} 次`)}</dl>
      {stats.abandoned + stats.chargeFailed + stats.invalid > 0 && <p className="hint">另有放棄申購 {stats.abandoned} 次、扣款失敗 {stats.chargeFailed} 次、不合格 {stats.invalid} 次，不計入參加次數與中籤率。</p>}</section>
    <section className="card"><h2>抽籤費用</h2>
      <p className="hint">以已確認的實際扣款減退款計算，還沒記帳的也包含在內。等待開獎的費用含可能退回的通知費。</p><dl className="lottery-stats">
        {card('費用合計', fmtMoney(stats.fees.total))}{card('申購手續費', fmtMoney(stats.fees.applyFee))}{card('中籤通知費', fmtMoney(stats.fees.noticeFee))}
        {card('中籤，已計入股票成本', fmtMoney(stats.fees.won))}{card('未中籤／不合格', fmtMoney(stats.fees.spent))}{card('等待開獎', fmtMoney(stats.fees.waiting))}</dl>
      {stats.won > 0 && <p>中籤股票價款 {fmtMoney(stats.wonPrincipal)}，含費用成本 <strong>{fmtMoney(stats.wonCost)}</strong></p>}</section>
    <section className="card"><h2>目前申購資金</h2><p className="hint">不受上方期間影響。</p><dl className="lottery-stats">
      {([['已申購，待扣款', funds.applied], ['已扣款，待開獎', funds.charged], ['未中籤或不合格，待退款', funds.refund], ['中籤，待股票入帳', funds.listing]] as const).map(([label, item]) => card(label, fmtMoney(item.amount), `${item.count} 筆`))}</dl></section>
    <section className="card"><h2>抽籤股票損益</h2><p className="hint">列出有抽籤紀錄、且設為「不納入一般投資統計」的標的，累計至今天。同一標的有一般買進時一起計算。</p>
      {held.length ? <ul className="app-row-list">{held.map(({ asset, position, realized }) => {
        const value = position ? marketValueTwd(position) : null, gain = value == null || position?.twdCost == null ? null : value - position.twdCost;
        return <li key={asset.id}><button type="button" className="app-row" onClick={() => onAsset(asset)}><span className="app-row-main"><strong>{asset.symbol} {asset.name !== asset.symbol && asset.name}</strong>
          {asset.account && <small>{asset.account}</small>}
          {position && position.quantity > 0 && <small>成本 {fmtMoney(position.twdCost)} · 市值 {value == null ? '待估值' : fmtMoney(value)} · 帳面損益 {fmtMoney(gain)}</small>}
          {position?.incomplete && <small className="invest-row-alert">買進資料待補</small>}
          {realized && <small>已實現損益 {realized.saleMissing ? '待補' : fmtMoney(realized.saleGain)}{(realized.dividend !== 0 || realized.dividendMissing > 0) && ` · 配息 ${realized.dividendMissing ? '待補' : fmtMoney(realized.dividend)}`}</small>}
        </span><span className="app-row-value">{format(position?.quantity ?? 0)} 股</span></button></li>;
      })}</ul> : <p className="hint">目前沒有符合的標的。</p>}</section>
  </>;
}
