import { useEffect, useState } from 'react';
import { fmtMoney, impliedInvestPrice, INVEST_KINDS, investmentMemo, investOriginal, isLotteryMoney, LOTTERY_PROGRESS, LOTTERY_SIDES, lotteryMoneySide, lotteryProgress, lotteryTotal, sideAmounts, type Txn } from '@life/db';
import type { MoneyApi } from '../useMoney';

const quantityFormat = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 10 });

export function investUrl(values: Record<string, string>) {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set('investEditor', '1');
  if (new URLSearchParams(location.search).has('local')) url.searchParams.set('local', '');
  for (const [key, value] of Object.entries(values)) url.searchParams.set(key, value);
  return url.href;
}

/** 股票抽籤的扣款／退款：顯示各檔金額與目前進度，修改抽籤資料到投資 APP。 */
function LotteryEntry({ txn, api }: { txn: Txn; api: MoneyApi }) {
  const [detail, setDetail] = useState<Awaited<ReturnType<MoneyApi['lotteryDetail']>> | null>(null);
  const [error, setError] = useState('');
  const { lotteryDetail } = api;
  const side = lotteryMoneySide(txn);
  useEffect(() => {
    let live = true;
    void lotteryDetail(txn).then((result) => { if (live) { setDetail(result); setError(result.length ? '' : '找不到連結的抽籤紀錄。'); } })
      .catch(() => { if (live) setError('無法讀取抽籤明細，可重開這筆交易再試。'); });
    return () => { live = false; };
  }, [txn, lotteryDetail]);
  return <section className="card">
    <h2>股票抽籤{LOTTERY_SIDES[side]}{detail && detail.length > 1 ? `（${detail.length} 檔）` : ''}</h2>
    {!detail?.length && <p className="hint">{error || '讀取抽籤明細中…'}</p>}
    <ul className="invest-money-links">{detail?.map(({ lottery, asset }) => <li key={lottery.id}>
      <strong>{asset ? `${asset.symbol} ${asset.name !== asset.symbol ? asset.name : ''}` : '標的待補'}</strong>
      <p>{LOTTERY_PROGRESS[lotteryProgress(lottery)]} · {LOTTERY_SIDES[side]} {fmtMoney(lotteryTotal(sideAmounts(lottery, side)))}</p>
      <a className="link" href={investUrl({ fromMoney: '1', lottery: lottery.id, date: txn.date })}>查看或修改抽籤</a></li>)}</ul>
  </section>;
}

export function InvestEntry({ txn, api }: { txn: Txn; api: MoneyApi }) {
  return isLotteryMoney(txn) ? <LotteryEntry txn={txn} api={api} /> : <InvestmentEntry txn={txn} api={api} />;
}

function InvestmentEntry({ txn, api }: { txn: Txn; api: MoneyApi }) {
  const [detail, setDetail] = useState<Awaited<ReturnType<MoneyApi['investmentDetail']>> | null>(null);
  const [error, setError] = useState('');
  const investmentId = txn.investmentId;
  const { investmentDetail } = api;
  useEffect(() => {
    if (!investmentId) return;
    let live = true;
    void investmentDetail(txn.id).then((result) => {
      if (!live) return;
      if (result.length) setDetail(result);
      else setError('找不到連結的投資紀錄。');
    }).catch(() => { if (live) setError('無法讀取投資明細，可重開這筆交易再試。'); });
    return () => { live = false; };
  }, [txn.id, investmentId, investmentDetail]);

  if (!investmentId) {
    if (txn.direction !== '出' && txn.direction !== '入') return null;
    if (!txn.lines.some((line) => line.category?.startsWith('投資'))) return null;
    return <section className="card"><a className="link" href={investUrl({ moneyTxn: txn.id, date: txn.date })}>補填或連結投資明細</a></section>;
  }
  return <section className="card">
    <h2>投資明細{detail && detail.length > 1 ? `（${detail.length} 筆）` : ''}</h2>
    {!detail && <p className="hint">{error || '讀取投資明細中…'}</p>}
    <ul className="invest-money-links">{detail?.map(({ event, asset }) => {
      const estimate = asset ? impliedInvestPrice(event, asset) : null;
      const original = investOriginal(event);
      const unit = asset?.kind === 'stock' ? '股' : '單位';
      // （2026-12-15 使用者決定：現金股利顯示通知單的符合資格股數／單位，空白才提示待補。）
      const quantityText = event.kind === 'dividend'
        ? `符合資格${asset?.kind === 'stock' ? '股數' : '單位數'} ${event.eligible == null ? '待補' : quantityFormat.format(event.eligible)} ${unit}`
        : event.kind === 'rebate' ? `折讓 ${fmtMoney(event.cashAmount, event.cashCurrency)}` : `${event.quantity ?? '待補'} ${unit}`;
      return <li key={event.id}>
        <strong>{INVEST_KINDS[event.kind]}{asset && ` · ${asset.symbol} ${asset.name}`}</strong>
        {asset && <p>{event.kind === 'rebate' ? `${event.cashDate} 入帳` : event.tradeDate || '成交日待補'} · {quantityText}
          {event.price != null && ` · ${asset.kind === 'stock' ? '成交價' : '淨值'} ${event.price} ${asset.currency}`}
          {estimate != null && ` · ${asset.kind === 'fund' && event.kind === 'buy' ? '推算淨值' : '推算單價'} ${estimate} ${asset.currency}`}
          {event.fx != null && ` · ${event.fxSource === 'reference' ? '參考匯率' : event.fxSource === 'inferred' ? '推算匯率' : '匯率'} ${event.fx}`}
          {original != null && ` · 原幣金額 ${asset.currency === 'TWD' ? fmtMoney(original) : `${original} ${asset.currency}`}`}</p>}
        {asset && event.moneyMode === 'generated' && <p className="hint">自動摘要 · {investmentMemo(event, asset)}</p>}
        <a className="link" href={investUrl({ fromMoney: '1', event: event.id, date: txn.date })}>修改投資交易</a>
      </li>;
    })}</ul>
    {txn.direction === '出' && !txn.investmentGenerated &&
      <a className="link" href={investUrl({ moneyTxn: txn.id, date: txn.date })}>補填或連結其他投資明細</a>}
  </section>;
}
