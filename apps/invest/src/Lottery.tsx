import { useState, type ReactNode } from 'react';
import {
  applyLotteryProgress, awaitingResult, blankLottery, chargeAmounts, duplicateLotteries, fmtMoney, LOTTERY_PROGRESS, LOTTERY_SIDES, lotteryCashDue, lotteryClosed, lotteryEventId, lotteryProgress, lotteryTotal,
  plannedCharge, refundAmounts, setLotteryResult, sideAmounts, sideDate, sideDue, sideMode, sideMoneyId, todayKey,
  type BrokerSettings, type InvestAsset, type InvestSnapshot, type Lottery, type LotteryDefaults, type LotteryProgress, type LotterySide, type MoneySnapshot,
} from '@life/db';
import { AccountSelect } from '@life/ui/account-select';
import { Icon } from '@life/ui/icon';
import { OrganizationPicker } from '@life/ui/organization-picker';
import { AssetPicker } from './AssetPicker';
import { format } from './display';
import { LotteryCash, type LotteryCashActions } from './LotteryCash';

export type LotteryStep = LotterySide | 'listing';
export type LotteryView = { page: 'list'; tab?: ListTab } | { page: 'form'; id?: string } | { page: 'detail'; id: string; step?: LotteryStep; link?: boolean; ask?: boolean };
type ListTab = 'active' | 'draw' | 'history';
const SIDES = ['charge', 'refund'] as const;
// （2026-12-29 使用者決定：股票的券商只選「證券」類機構。）
const BROKER_HINT = '這個名稱已存在，但類別不是「證券」或已停用，請到綜合的店家／機構修改。';
const min = (a: string, b: string) => a < b ? a : b;
/** 預計日已到就用預計日，否則用今天。 */
const actualDate = (due: string, today: string) => due && due <= today ? due : today;
export const lotteryAssets = (assets: InvestAsset[]) => assets.filter((asset) => asset.kind === 'stock' || asset.kind === 'pending');
const canRefund = (l: Lottery) => l.outcome === 'lost' || (l.outcome === 'invalid' && !!l.chargedDate) || (l.outcome === 'chargeFailed' && !!l.chargedDate);
const canCharge = (l: Lottery) => !!l.appliedDate && !l.chargedDate && ['', 'won', 'lost'].includes(l.outcome);

export interface LotteryActions extends LotteryCashActions {
  onSave: (l: Lottery) => Promise<string | undefined>;
  onSaveMany: (rows: Lottery[]) => Promise<boolean>;
  onCancelCash: (l: Lottery, side: LotterySide) => void;
  onRemove: (l: Lottery) => void;
  onQuickAsset: (text: string, broker: string) => Promise<string | undefined>;
  onAddBroker: (name: string) => Promise<string | undefined>;
  onOpenAsset: (asset: InvestAsset) => void;
  onLoadMoney: () => void;
}
type Props = LotteryActions & {
  snap: InvestSnapshot; lotteries: Lottery[]; money: MoneySnapshot | null; brokers: BrokerSettings[]; defaults: LotteryDefaults; day: string; busy: boolean;
  view: LotteryView; setView: (view: LotteryView) => void; moneyUrl: (id: string) => string;
};

/** （2026-12-29 使用者決定：抽籤流程進度與記帳狀態分開；清單依目前階段提供直接操作。） */
export function LotteryManager(props: Props) {
  const { view, setView, lotteries, money, busy } = props;
  const current = 'id' in view ? lotteries.find((l) => l.id === view.id) : undefined;
  if (view.page === 'form') {
    if (!view.id && !money) return <section className="card"><h2>新增股票抽籤</h2>{busy ? <p className="hint">讀取預設設定與帳戶中…</p>
      : <button type="button" className="btn" onClick={props.onLoadMoney}>重試讀取帳戶</button>}</section>;
    if (!view.id || current) return <LotteryForm key={view.id ?? 'new'} {...props} initial={current} />;
  }
  if (view.page === 'detail' && current) return <LotteryDetail key={`${current.id}:${view.step ?? ''}`} {...props} lottery={current} step={view.step} link={view.link} ask={view.ask} />;
  return <LotteryList {...props} initialTab={view.page === 'list' ? view.tab : undefined} setTab={(tab) => setView({ page: 'list', tab })} />;
}

function useNames({ snap }: Pick<Props, 'snap'>) {
  return (l: Lottery) => { const asset = snap.assets.find((item) => item.id === l.asset); return asset ? `${asset.symbol}${asset.name && asset.name !== asset.symbol ? ` ${asset.name}` : ''}` : '標的待補'; };
}

export function LotteryBadge({ lottery }: { lottery: Lottery }) {
  const progress = lotteryProgress(lottery);
  const tone = ['won', 'listed'].includes(progress) ? 'ok' : ['lost', 'invalidRefund', 'chargeFailed'].includes(progress) ? 'warn' : lotteryClosed(lottery) ? 'muted' : 'info';
  return <span className={`lottery-badge ${tone}`}>{LOTTERY_PROGRESS[progress]}</span>;
}

/** 已確認實際扣款／退款但還沒有記帳 */
const cashWaiting = (l: Lottery) => SIDES.filter((side) => sideDate(l, side) && lotteryCashDue(l, side));

function StepButtons(props: Props & { lottery: Lottery; detail?: boolean }) {
  const { lottery: l, busy, day, setView, onSave, detail } = props;
  const today = todayKey(), progress = lotteryProgress(l), drawn = !l.drawDate || l.drawDate <= today;
  const button = (label: string, action: () => void, primary = false) => <button type="button" key={label} className={`btn${primary ? ' primary' : ''}`} disabled={busy} onClick={action}>{label}</button>;
  const step = (next: LotteryStep) => setView({ page: 'detail', id: l.id, step: next });
  const result = (outcome: 'won' | 'lost' | 'invalid') => void onSave(setLotteryResult(l, outcome, actualDate(l.drawDate, today)));
  const buttons: ReactNode[] = [];
  if (progress === 'planned') {
    buttons.push(button('已申購', () => void onSave({ ...l, appliedDate: min(day, today) }), true));
    buttons.push(button('放棄申購', () => void onSave(applyLotteryProgress(l, 'abandoned', day))));
  }
  if (canCharge(l)) buttons.push(button('確認扣款', () => step('charge'), !awaitingResult(l)));
  if (progress === 'applied' && (!l.chargeDue || l.chargeDue <= today)) buttons.push(button('扣款失敗', () => void onSave(applyLotteryProgress(l, 'chargeFailed', day))));
  if ((progress === 'applied' || progress === 'charged') && drawn) buttons.push(button('中籤', () => result('won'), awaitingResult(l)), button('未中籤', () => result('lost'), awaitingResult(l)));
  if (detail && (progress === 'applied' || progress === 'charged')) buttons.push(button('不合格', () => result('invalid')));
  if (progress === 'won') buttons.push(button('確認股票入帳', () => step('listing'), true));
  if (canRefund(l) && !l.refundedDate) buttons.push(button('確認退款', () => step('refund'), true));
  for (const side of cashWaiting(l)) buttons.push(button(`產生${LOTTERY_SIDES[side]}記帳`, () => step(side)));
  return buttons.length ? <div className="lottery-buttons">{buttons}</div> : null;
}

function LotteryList({ initialTab = 'active', setTab, ...props }: Props & { initialTab?: ListTab; setTab: (tab: ListTab) => void }) {
  const { lotteries, setView, busy, onSaveMany } = props;
  const [results, setResults] = useState<Record<string, 'won' | 'lost'>>({});
  const name = useNames(props), today = todayKey(), tab = initialTab;
  const next = (l: Lottery) => [l.chargedDate ? '' : l.chargeDue, l.drawDate, l.refundDue, l.listingDue, l.closeDate].filter((date) => date >= today).sort()[0] ?? '9999';
  const groups: Record<ListTab, Lottery[]> = {
    active: lotteries.filter((l) => !lotteryClosed(l)).sort((a, b) => next(a).localeCompare(next(b)) || (a.closeDate || '').localeCompare(b.closeDate || '')),
    draw: lotteries.filter((l) => awaitingResult(l, today)).sort((a, b) => a.drawDate.localeCompare(b.drawDate)),
    history: lotteries.filter(lotteryClosed).sort((a, b) => (b.appliedDate || b.closeDate).localeCompare(a.appliedDate || a.closeDate)),
  };
  const rows = groups[tab];
  const picked = groups.draw.filter((l) => results[l.id]);
  return <section className="card">
    <div className="invest-plan-heading"><h2>股票抽籤</h2><button type="button" className="btn primary" disabled={busy} onClick={() => setView({ page: 'form' })}><Icon name="plus" size={18} /> 新增</button></div>
    <nav className="seg lottery-tabs" aria-label="抽籤清單">{([['active', '進行中'], ['draw', '待開獎'], ['history', '歷史紀錄']] as const).map(([key, label]) =>
      <button type="button" key={key} aria-pressed={tab === key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}（{groups[key].length}）</button>)}</nav>
    {tab === 'draw' && rows.length > 0 && <p className="hint">可先選好多筆結果，再一起儲存。</p>}
    {!rows.length && <p className="hint">{tab === 'active' ? '沒有進行中的抽籤。' : tab === 'draw' ? '沒有已到抽籤日、還沒確認結果的紀錄。' : '還沒有已結束的抽籤。'}</p>}
    <ul className="lottery-list">{rows.map((l) => <li key={l.id}>
      <button type="button" className="lottery-open" onClick={() => setView({ page: 'detail', id: l.id })}>
        <span className="lottery-title"><strong>{name(l)}</strong><LotteryBadge lottery={l} /></span>
        {l.broker && <small>{l.broker}</small>}
        <small>{l.price == null ? '單價待補' : `每股 ${format(l.price)} 元`} · {l.shares == null ? '股數待補' : `${format(l.shares)} 股`} · {l.chargedDate ? '實際扣款' : '預計扣款'} {fmtMoney(lotteryTotal(chargeAmounts(l)))}</small>
        <small>{dateSummary(l)}</small>
        {cashWaiting(l).length > 0 && <small className="lottery-waiting">待產生{cashWaiting(l).map((side) => LOTTERY_SIDES[side]).join('、')}記帳</small>}
      </button>
      {tab === 'draw' ? <div className="lottery-buttons" role="group" aria-label={`${name(l)} 的抽籤結果`}>{(['won', 'lost'] as const).map((key) =>
        <button type="button" key={key} className={`chip${results[l.id] === key ? ' active' : ''}`} aria-pressed={results[l.id] === key} disabled={busy} onClick={() => setResults((previous) => {
          const { [l.id]: old, ...rest } = previous;
          return old === key ? rest : { ...rest, [l.id]: key };
        })}>{key === 'won' ? '中籤' : '未中籤'}</button>)}</div> : <StepButtons {...props} lottery={l} />}
    </li>)}</ul>
    {tab === 'draw' && rows.length > 0 && <div className="sticky-form-actions"><button type="button" className="btn primary" disabled={busy || !picked.length} onClick={async () => {
      if (await onSaveMany(picked.map((l) => setLotteryResult(l, results[l.id], actualDate(l.drawDate, today))))) setResults({});
    }}>儲存 {picked.length} 筆結果</button></div>}
  </section>;
}

function dateSummary(l: Lottery) {
  const rows: [string, string][] = lotteryClosed(l)
    ? [['申購', l.appliedDate], ['扣款', l.chargedDate], ['退款', l.refundedDate], ['入帳', l.listedDate], ['截止', l.appliedDate ? '' : l.closeDate]]
    : [['截止', l.appliedDate ? '' : l.closeDate], ['申購', l.appliedDate], [l.chargedDate ? '扣款' : '預計扣款', l.chargedDate || l.chargeDue], ['抽籤', l.outcome ? '' : l.drawDate],
      ['預計退款', l.outcome === 'won' ? '' : l.refundDue], ['預計入帳', l.outcome === 'lost' || l.outcome === 'invalid' ? '' : l.listingDue]];
  return rows.filter(([, date]) => date).map(([label, date]) => `${label} ${date.slice(5).replace('-', '/')}`).join(' · ') || '日期待補';
}

function Info({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children || '—'}</dd></div>;
}

function LotteryDetail(props: Props & { lottery: Lottery; step?: LotteryStep; link?: boolean; ask?: boolean }) {
  const { lottery: l, step, snap, money, busy, setView, moneyUrl } = props;
  const name = useNames(props), title = name(l), back = () => setView({ page: 'detail', id: l.id });
  const asset = snap.assets.find((item) => item.id === l.asset);
  if (step === 'charge' || step === 'refund') return <section className="card">
    <h2>{title} · 確認{LOTTERY_SIDES[step]}</h2>
    <LotteryCash side={step} rows={[l]} lotteries={props.lotteries} assets={snap.assets} money={money} busy={busy} initialMode={props.link ? 'existing' : 'new'} onLoadMoney={props.onLoadMoney}
      onCancel={back} onGenerate={props.onGenerate} onConfirm={props.onConfirm} onLink={props.onLink} />
  </section>;
  if (step === 'listing') return <ListingForm {...props} />;
  const buy = snap.events.find((event) => event.id === lotteryEventId(l.id) && !event.removePending);
  const waiting = cashWaiting(l);
  const account = (id: string) => money?.accounts.find((item) => item.id === id)?.name ?? (id && money ? '帳戶已不存在' : '');
  const cost = chargeAmounts(l), planned = plannedCharge(l), refund = refundAmounts(l);
  const parts = (amounts: typeof cost) => `價款 ${fmtMoney(amounts.principal)}、申購手續費 ${fmtMoney(amounts.applyFee)}、中籤通知費 ${fmtMoney(amounts.noticeFee)}`;
  return <>
    {props.ask && waiting.length > 0 && <section className="card lottery-ask"><h2>要產生記帳嗎？</h2>
      <p className="hint">已儲存抽籤，以下實際異動還沒有記帳。</p>
      {waiting.map((side) => <div className="invest-plan-row" key={side}><div><strong>{LOTTERY_SIDES[side]} {fmtMoney(lotteryTotal(sideAmounts(l, side)))}</strong><small>{sideDate(l, side)}</small></div>
        <div className="invest-plan-buttons"><button type="button" className="btn primary" disabled={busy} onClick={() => setView({ page: 'detail', id: l.id, step: side })}>產生記帳</button>
          <button type="button" className="btn" disabled={busy} onClick={() => setView({ page: 'detail', id: l.id, step: side, link: true })}>連結既有記帳</button></div></div>)}
      <div className="invest-actions"><button type="button" className="btn" onClick={back}>稍後處理</button></div></section>}
    <section className="card">
      <button type="button" className="link more-back" onClick={() => setView({ page: 'list' })}><Icon name="left" size={18} /> 返回股票抽籤</button>
      <div className="lottery-title"><h2>{title}</h2><LotteryBadge lottery={l} /></div>
      <StepButtons {...props} detail />
      <h3>申購資料</h3>
      <dl className="lottery-info">
        <Info label="券商">{l.broker}</Info><Info label="扣款帳戶">{account(l.accountId)}</Info>
        <Info label="單價 × 股數">{l.price != null && l.shares != null ? `${format(l.price)} × ${format(l.shares)}` : '待補'}</Info>
        <Info label="預計扣款">{fmtMoney(lotteryTotal(planned))}</Info>
        <Info label="申購期間">{[l.openDate, l.closeDate].some(Boolean) ? `${l.openDate || '—'} ～ ${l.closeDate || '—'}` : ''}</Info><Info label="實際申購日">{l.appliedDate}</Info>
        <Info label="抽籤日">{l.drawDate}</Info>
        <Info label="結果">{l.outcome ? `${{ won: '中籤', lost: '未中籤', invalid: '不合格', abandoned: '放棄申購', chargeFailed: '扣款失敗' }[l.outcome]}${l.resultDate ? `（${l.resultDate} 確認）` : ''}` : '尚未確認'}</Info>
        {l.invalidReason && <Info label="不合格原因">{l.invalidReason}</Info>}
        {l.note && <Info label="備註">{l.note}</Info>}
      </dl>
    </section>
    <section className="card"><h2>資金異動</h2>
      {SIDES.map((side) => {
        const actual = sideDate(l, side), due = sideDue(l, side), id = sideMoneyId(l, side), word = LOTTERY_SIDES[side];
        if (side === 'refund' && !actual && !canRefund(l)) return null;
        return <div className="invest-plan-row" key={side}><div><strong>{word} {fmtMoney(lotteryTotal(sideAmounts(l, side)))}</strong>
          <small>{actual ? `${actual} 實際${word}` : due ? `預計 ${due}` : `尚未${word}`} · {parts(side === 'charge' ? cost : refund)}</small>
          <small>{id ? sideMode(l, side) === 'linked' ? '已連到既有記帳' : '已產生記帳' : actual ? '待產生記帳' : '尚未記帳'}</small></div>
          <div className="invest-plan-buttons">{id ? <><a className="btn" href={moneyUrl(id)}>查看記帳</a>
            <button type="button" className="btn" disabled={busy} onClick={() => props.onCancelCash(l, side)}>{sideMode(l, side) === 'linked' ? '解除連結' : '取消記帳'}</button></>
            : (side === 'charge' ? l.appliedDate && l.outcome !== 'chargeFailed' && !(l.outcome === 'invalid' && !actual) : true) &&
              <button type="button" className="btn" disabled={busy} onClick={() => setView({ page: 'detail', id: l.id, step: side })}>{actual ? '產生或連結記帳' : `確認${word}`}</button>}</div></div>;
      })}
      {l.chargedDate && <p>{l.outcome === 'won' ? '計入股票成本的費用' : l.refundedDate ? '實際費用' : '目前已扣費用'} <strong>{fmtMoney(cost.applyFee + cost.noticeFee - (l.refundedDate ? refund.applyFee + refund.noticeFee : 0))}</strong></p>}
    </section>
    {l.outcome === 'won' && <section className="card"><h2>股票買進</h2>
      {buy && asset ? <><p>{buy.tradeDate} 入帳 · {format(buy.quantity)} 股 · 總成本 <strong>{fmtMoney(buy.cashAmount)}</strong>{buy.quantity ? `（每股 ${format((buy.cashAmount ?? 0) / buy.quantity)} 元）` : ''}</p>
        <p className="hint">買進由抽籤資料建立，沿用原扣款記帳；要修改請改抽籤紀錄。</p>
        <button type="button" className="btn" onClick={() => props.onOpenAsset(asset)}>查看標的持有與交易</button></>
        : <p>待入帳{l.listingDue && `（預計 ${l.listingDue}）`} · 預計 {format(l.shares)} 股、成本 {fmtMoney(lotteryTotal(cost))}。確認入帳後才會增加持股。</p>}
    </section>}
    <div className="invest-actions"><button type="button" className="btn" disabled={busy} onClick={() => setView({ page: 'form', id: l.id })}><Icon name="pencil" size={18} /> 修改</button>
      <button type="button" className="btn danger" disabled={busy} onClick={() => props.onRemove(l)}>刪除抽籤</button></div>
  </>;
}

function ListingForm(props: Props & { lottery: Lottery }) {
  const { lottery, snap, busy, setView, onSave } = props, today = todayKey();
  const [l, set] = useState<Lottery>({ ...lottery, listedDate: lottery.listedDate || actualDate(lottery.listingDue, today), listedShares: lottery.listedShares ?? lottery.shares, listedPrincipal: lottery.listedPrincipal ?? chargeAmounts(lottery).principal });
  const asset = snap.assets.find((item) => item.id === l.asset), { applyFee, noticeFee } = chargeAmounts(l);
  const total = (l.listedPrincipal ?? 0) + applyFee + noticeFee;
  return <form className="card" onSubmit={async (event) => { event.preventDefault(); if (await onSave(l)) setView({ page: 'detail', id: l.id }); }}>
    <h2>確認股票入帳</h2>
    <AssetPicker label="入帳的股票標的" value={l.asset} assets={lotteryAssets(snap.assets)} busy={busy} onSelect={(item) => set({ ...l, asset: item.id })} onCreate={async (text) => {
      const id = await props.onQuickAsset(text, l.broker);
      if (id) set((draft) => ({ ...draft, asset: id }));
      return !!id;
    }} />
    {asset && l.broker && asset.account !== l.broker && <p className="msg warn">這檔標的的券商是「{asset.account || '未填'}」，抽籤券商是「{l.broker}」。成本會依標的分開計算，請確認選對標的。</p>}
    <div className="invest-grid">
      <label className="field">實際入帳日<input type="date" required max={today} value={l.listedDate} onChange={(e) => set({ ...l, listedDate: e.currentTarget.value })} /></label>
      <label className="field">實際入帳股數<input type="number" required min="1" step="1" value={l.listedShares ?? ''} onChange={(e) => set({ ...l, listedShares: e.currentTarget.value === '' ? null : e.currentTarget.valueAsNumber })} /></label>
      <label className="field">股票價款<input type="number" required min="0" step="any" value={l.listedPrincipal ?? ''} onChange={(e) => set({ ...l, listedPrincipal: e.currentTarget.value === '' ? null : e.currentTarget.valueAsNumber })} /></label>
    </div>
    <p>總成本 <strong>{fmtMoney(total)}</strong>（含申購手續費 {fmtMoney(applyFee)}、中籤通知費 {fmtMoney(noticeFee)}）{l.listedShares ? `，每股 ${format(total / l.listedShares)} 元` : ''}</p>
    <p className="hint">會建立一筆股票買進，不會再產生另一筆扣款。</p>
    <div className="sticky-form-actions"><button type="submit" className="btn primary" disabled={busy}>確認入帳</button><button type="button" className="btn" disabled={busy} onClick={() => setView({ page: 'detail', id: l.id })}>取消</button></div>
  </form>;
}

type NumberKey = { [K in keyof Lottery]: Lottery[K] extends number | null ? K : never }[keyof Lottery];
type DateKey = 'openDate' | 'closeDate' | 'appliedDate' | 'chargeDue' | 'chargedDate' | 'drawDate' | 'resultDate' | 'refundDue' | 'refundedDate' | 'listingDue' | 'listedDate';

function LotteryForm(props: Props & { initial?: Lottery }) {
  const { initial, snap, money, brokers, defaults, day, busy, lotteries, setView, onSave } = props;
  const brokerAccount = (broker: string) => {
    const id = brokers.find((item) => item.name === broker)?.accountId;
    return id && money?.accounts.some((item) => item.id === id && !item.archived) ? id : '';
  };
  const [l, set] = useState<Lottery>(() => initial ?? { ...blankLottery(defaults), accountId: brokerAccount(defaults.broker) });
  const [pickedAccount, setPickedAccount] = useState(!!initial?.accountId);
  const patch = (value: Partial<Lottery>) => set((previous) => ({ ...previous, ...value }));
  const chooseBroker = (broker: string) => patch({ broker, ...(!pickedAccount && !l.chargeMoneyId ? { accountId: brokerAccount(broker) } : {}) });
  const today = todayKey(), planned = plannedCharge(l), charge = chargeAmounts(l), refund = refundAmounts(l);
  const duplicates = duplicateLotteries(l, lotteries, snap.assets);
  const progress = lotteryProgress(l);
  const num = (key: NumberKey, label: string, fallback?: number) => <label className="field">{label}<input type="number" inputMode="decimal" min="0" step="any" value={l[key] ?? fallback ?? ''}
    onChange={(e) => patch({ [key]: e.currentTarget.value === '' ? null : e.currentTarget.valueAsNumber })} /></label>;
  const date = (key: DateKey, label: string, actual = false) => <label className="field">{label}<input type="date" max={actual ? today : undefined} value={l[key]} onChange={(e) => patch({ [key]: e.currentTarget.value })} /></label>;
  const close = () => setView(initial ? { page: 'detail', id: initial.id } : { page: 'list' });
  return <form className="card" onSubmit={async (event) => {
    event.preventDefault();
    const id = await onSave(l);
    if (id) setView({ page: 'detail', id, ask: !initial });
  }}>
    <h2>{initial ? '修改股票抽籤' : '新增股票抽籤'}</h2>
    <AssetPicker label="股票" value={l.asset} assets={lotteryAssets(snap.assets)} busy={busy}
      onSelect={(asset) => { patch({ asset: asset.id }); if (asset.account && !initial) chooseBroker(asset.account); }}
      onCreate={async (text) => { const id = await props.onQuickAsset(text, l.broker); if (id) patch({ asset: id }); return !!id; }} />
    {duplicates.length > 0 && <div className="msg warn" role="status">已有同一檔股票、相同申購截止日的紀錄，仍可繼續新增。
      <button type="button" className="link" onClick={() => setView({ page: 'detail', id: duplicates[0].id })}>查看既有紀錄</button></div>}
    <label className="field">目前進度<select value={progress} onChange={(e) => set(applyLotteryProgress(l, e.currentTarget.value as LotteryProgress, day))}>
      {Object.entries(LOTTERY_PROGRESS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
      <small className="field-help">可直接選目前進度，會帶入需要的日期，仍可修改。</small></label>
    {l.outcome === 'invalid' && <label className="field">不合格原因（選填）<input value={l.invalidReason} onChange={(e) => patch({ invalidReason: e.currentTarget.value })} /></label>}
    <OrganizationPicker label="券商（選填）" value={l.broker || null} organizations={brokers} eligible={(org) => org.kind === '證券'} blockedHint={BROKER_HINT} busy={busy}
      onSelect={(org) => chooseBroker(org?.name ?? '')}
      onCreate={async (name) => { const saved = await props.onAddBroker(name); if (saved) chooseBroker(saved); return !!saved; }} />
    {money ? <AccountSelect label="扣款帳戶（選填）" accounts={money.accounts.filter((item) => item.currency === 'TWD')} value={money.accounts.find((item) => item.id === l.accountId)?.name ?? null}
      extraChoices={l.accountId ? [{ value: '', label: '暫不指定' }] : []} disabled={busy}
      onChange={(name) => { setPickedAccount(true); patch({ accountId: money.accounts.find((item) => item.name === name)?.id ?? '' }); }} /> : <p className="hint">{busy ? '讀取帳戶中…' : '目前無法讀取帳戶。'}</p>}
    <h3>申購資料</h3>
    <div className="invest-grid">{num('price', '申購單價')}{num('shares', '申購股數')}{num('applyFee', '申購手續費')}{num('noticeFee', '中籤通知費')}</div>
    <p>預計扣款 <strong>{fmtMoney(lotteryTotal(planned))}</strong>（申購價款 {fmtMoney(planned.principal)}）</p>
    <h3>預計日期</h3>
    <div className="invest-grid">{date('openDate', '申購開始日')}{date('closeDate', '申購截止日')}{date('chargeDue', '預計扣款日')}{date('drawDate', '抽籤日')}{date('refundDue', '預計退款日（未中籤）')}{date('listingDue', '預計股票入帳日（中籤）')}</div>
    {l.appliedDate && <><h3>實際資料</h3>
      <div className="invest-grid">{date('appliedDate', '實際申購日', true)}{l.outcome && !['abandoned', 'chargeFailed'].includes(l.outcome) && date('resultDate', '結果確認日', true)}</div>
      {l.chargedDate && <><h4>實際扣款 {fmtMoney(lotteryTotal(charge))}</h4><div className="invest-grid">{date('chargedDate', '實際扣款日', true)}{num('chargedPrincipal', '扣款價款', charge.principal)}
        {num('chargedApplyFee', '扣款申購手續費', charge.applyFee)}{num('chargedNoticeFee', '扣款中籤通知費', charge.noticeFee)}</div></>}
      {l.refundedDate && <><h4>實際退款 {fmtMoney(lotteryTotal(refund))}</h4><div className="invest-grid">{date('refundedDate', '實際退款日', true)}{num('refundedPrincipal', '退回價款', refund.principal)}
        {num('refundedApplyFee', '退回申購手續費', refund.applyFee)}{num('refundedNoticeFee', '退回中籤通知費', refund.noticeFee)}</div></>}
      {l.listedDate && <><h4>股票入帳</h4><div className="invest-grid">{date('listedDate', '實際入帳日', true)}{num('listedShares', '入帳股數', l.shares ?? undefined)}{num('listedPrincipal', '股票價款', charge.principal)}</div></>}</>}
    {(l.chargeMoneyMode === 'generated' || l.refundMoneyMode === 'generated') && <p className="hint">修改實際日期、金額或帳戶時，由抽籤產生的記帳會一起更新。</p>}
    {(l.chargeMoneyMode === 'linked' || l.refundMoneyMode === 'linked') && <p className="hint">手動連到的既有記帳會保留原資料，不會跟著修改。</p>}
    <label className="field">備註（選填）<textarea value={l.note} onChange={(e) => patch({ note: e.currentTarget.value })} /></label>
    <div className="sticky-form-actions"><button type="submit" className="btn primary" disabled={busy || !l.asset}>儲存</button><button type="button" className="btn" disabled={busy} onClick={close}>取消</button></div>
  </form>;
}

export function LotterySettings({ defaults, brokers, accounts, busy, onAddBroker, onSave }: {
  onAddBroker: (name: string) => Promise<string | undefined>;
  defaults: LotteryDefaults; brokers: BrokerSettings[]; accounts: MoneySnapshot['accounts']; busy: boolean; onSave: (defaults: LotteryDefaults, broker?: { name: string; accountId: string }) => void;
}) {
  const [draft, setDraft] = useState({ shares: String(defaults.shares), applyFee: String(defaults.applyFee), noticeFee: String(defaults.noticeFee), broker: defaults.broker });
  const saved = brokers.find((item) => item.name === draft.broker)?.accountId ?? '';
  const [account, setAccount] = useState<string>();
  const accountId = account ?? saved;
  const field = (key: 'shares' | 'applyFee' | 'noticeFee', label: string, minimum: number) => <label className="field">{label}<input type="number" required min={minimum} step={key === 'shares' ? 1 : 'any'} value={draft[key]}
    disabled={busy} onChange={(e) => setDraft({ ...draft, [key]: e.currentTarget.value })} /></label>;
  return <form className="card" onSubmit={(event) => {
    event.preventDefault();
    onSave({ shares: Number(draft.shares), applyFee: Number(draft.applyFee), noticeFee: Number(draft.noticeFee), broker: draft.broker }, draft.broker && accountId !== saved ? { name: draft.broker, accountId } : undefined);
  }}>
    <h2>股票抽籤設定</h2>
    <p className="hint">新增抽籤時自動帶入，每筆仍可修改；變更只影響之後新增的紀錄。</p>
    <div className="invest-grid">{field('shares', '預設申購股數', 1)}{field('applyFee', '預設申購手續費', 0)}{field('noticeFee', '預設中籤通知費', 0)}</div>
    <OrganizationPicker label="常用券商（選填）" value={draft.broker || null} organizations={brokers} eligible={(org) => org.kind === '證券'} blockedHint={BROKER_HINT} busy={busy}
      onSelect={(org) => { setAccount(undefined); setDraft({ ...draft, broker: org?.name ?? '' }); }}
      onCreate={async (name) => {
        const broker = await onAddBroker(name);
        if (broker) { setAccount(undefined); setDraft((previous) => ({ ...previous, broker })); }
        return !!broker;
      }} />
    {draft.broker && <AccountSelect label={`${draft.broker} 的預設扣款帳戶`} accounts={accounts} value={accounts.find((item) => item.id === accountId)?.name ?? null} disabled={busy}
      extraChoices={accountId ? [{ value: '', label: '不設定' }] : []} onChange={(name) => setAccount(accounts.find((item) => item.name === name)?.id ?? '')} />}
    <p className="hint">扣款帳戶和「券商設定」的預設交割帳戶是同一份資料，其他券商請到「券商設定」修改。</p>
    <div className="sticky-form-actions"><button type="submit" className="btn primary" disabled={busy}>儲存</button></div>
  </form>;
}
