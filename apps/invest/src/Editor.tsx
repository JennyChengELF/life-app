import { useEffect, useId, useRef, useState } from 'react';
import { AccountSelect } from '@life/ui/account-select';
import { WeekDateStrip } from '@life/ui/week-date-strip';
import {
  blankInvestEvent, canGenerateCash, investmentCategoryChoices, dividendEligibility, dividendEstimate, impliedInvestPrice, INVEST_KINDS, investCategory,
  fmtMoney, investDate, investIsDividend, investIsPurchase, investIsSale, investPolicyCashEstimate, investPurchaseAmounts,
  investUnitAmount, investmentMemo, latestPlans, planItems, txnCurrency, type Account, type BrokerSettings, type InvestEvent, type InvestKind,
  type InvestSnapshot, type MoneySnapshot,
} from '@life/db';
import { ExchangeRateLookup, useSwitchReferenceRate } from './ExchangeRateLookup';
import { COMMON_CURRENCIES, CurrencySelect } from '@life/ui/currency-select';
import { format, formatInvestmentAmount } from './display';

const unitLabel = (label: string, currency: string) => currency ? `${label}（${currency}）` : label;
const decimalText = (text: string) => text === '' ? null : /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) ? Number(text) : Number.NaN;
type DividendField = 'eligible' | 'perUnit';
type DividendInput = { text: string; checked: boolean; invalid?: boolean };
type EstimateField = 'quantity' | 'price' | 'originalAmount' | 'secondQuantity' | 'secondPrice' | 'secondAmount' | 'cashAmount' | 'fx';
const switchRateDate = (event: InvestEvent) => event.secondDate || investDate(event);

function dividendDifference(entered: number | null, expected: number | null) {
  if (entered == null || expected == null) return null;
  const diff = entered - expected;
  return Math.abs(diff) < 1e-8 ? 0 : diff;
}

function dividendCheckText(diff: number | null) {
  if (diff == null) return '股數待核對';
  return diff === 0 ? '與應分配股數相符'
    : `股數待核對：通知單比 APP ${diff > 0 ? '多' : '少'} ${format(Math.abs(diff))}，請檢查漏記交易或日期。`;
}

export function dividendHint(e: InvestEvent, snap: InvestSnapshot) {
  if (!investIsDividend(e) || e.eligible == null) return '';
  return dividendCheckText(dividendDifference(e.eligible, dividendEligibility(e, snap.assets, snap.events)));
}

export function Editor({ initial, day, onDate, snap, money, brokers, busy, fromMoney, linking, onQuickAsset, onSave, onRemove, onUnlink, onCancel }: {
  day: string; onDate: (date: string) => void;
  initial: InvestEvent; snap: InvestSnapshot; money: MoneySnapshot | null; busy: boolean; fromMoney: boolean;
  linking?: boolean;
  brokers: BrokerSettings[];
  onQuickAsset: (symbol: string) => Promise<string | undefined>;
  onSave: (e: InvestEvent, cash: boolean) => void;
  onRemove: (e: InvestEvent) => void; onUnlink: (e: InvestEvent) => void; onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [estimateText, setEstimateText] = useState<Partial<Record<EstimateField, string>>>({});
  const [dividendInputs, setDividendInputs] = useState<Partial<Record<DividendField, DividendInput>>>({});
  const dividendFieldId = useId();
  const [showQuickAsset, setShowQuickAsset] = useState(false);
  const [symbol, setSymbol] = useState('');
  const [pickedCashCurrency, setPickedCashCurrency] = useState(!!initial.id || !!initial.cashAccount);
  const [pickedAccount, setPickedAccount] = useState(!!initial.cashAccount);
  const autoAccount = useRef('');
  const a = snap.assets.find((asset) => asset.id === draft.asset);
  // 計畫只先帶預計金額；填好成交股數與單價後改用實際試算。
  const plannedAmounts = useRef(!initial.id && !!initial.planId);
  const targetCurrency = snap.assets.find((asset) => asset.id === draft.secondAsset)?.currency ?? '';
  const typePending = a?.kind === 'pending';
  const patch = (value: Partial<InvestEvent>) => setDraft((previous) => {
    const next = { ...previous, ...value };
    if (next.asset !== previous.asset) { next.planId = ''; next.planPeriodId = ''; }
    if (plannedAmounts.current && next.originalAmount !== previous.originalAmount) plannedAmounts.current = false;
    if (plannedAmounts.current && next.quantity != null && next.price != null && initial.originalAmount != null) {
      if (next.originalAmount === initial.originalAmount) next.originalAmount = null;
      if (next.cashAmount === initial.cashAmount) next.cashAmount = null;
    }
    const asset = snap.assets.find((item) => item.id === next.asset);
    const priorCurrency = snap.assets.find((item) => item.id === previous.asset)?.currency;
    const changedPricing = next.asset !== previous.asset && priorCurrency !== asset?.currency;
    const changedCashCurrency = next.cashCurrency !== previous.cashCurrency;
    const switchChangedCurrency = next.secondAsset !== previous.secondAsset &&
      snap.assets.find((item) => item.id === next.secondAsset)?.currency !== snap.assets.find((item) => item.id === previous.secondAsset)?.currency;
    const resetFx = next.kind === 'switch'
      ? switchChangedCurrency || (switchRateDate(next) !== switchRateDate(previous) && next.fxSource === 'reference')
      : changedPricing || (next.cashDate !== previous.cashDate && next.fxSource === 'reference');
    if (resetFx) {
      next.fx = null;
      next.fxSource = '';
      next.fxDate = '';
    }
    if ((asset?.kind === 'policy' || next.kind === 'dividend') && changedCashCurrency) next.cashAmount = null;
    if (next.kind !== 'buy' || (asset?.kind !== 'stock' && asset?.kind !== 'fund')) return next;
    if (changedCashCurrency) next.cashAmount = null;
    if (next.feeCurrency && next.feeCurrency !== asset.currency && next.feeCurrency !== next.cashCurrency) next.feeCurrency = '';
    const tradeChanged = next.asset !== previous.asset || next.quantity !== previous.quantity || next.price !== previous.price;
    const feeChanged = next.fee !== previous.fee || next.feeCurrency !== previous.feeCurrency;
    if (tradeChanged || changedCashCurrency || feeChanged || next.originalAmount !== previous.originalAmount || next.cashAmount !== previous.cashAmount ||
      next.fx !== previous.fx || next.fxSource !== previous.fxSource || next.cashDate !== previous.cashDate) {
      const rate = investPurchaseAmounts(next, asset);
      next.fx = rate.fx;
      if (asset.currency === 'TWD') { next.fxSource = ''; next.fxDate = ''; }
      else if (rate.inferredFx != null) next.fxSource = 'inferred';
      else if (next.fxSource === 'inferred') next.fxSource = '';
    }
    return next;
  });
  const pickAccount = (account?: Account) => {
    const currency = account?.currency ?? (a?.currency || draft.cashCurrency);
    if (currency !== draft.cashCurrency) clearEstimateText('cashAmount');
    patch({ cashAccount: account?.name ?? '', cashCurrency: currency });
  };
  // （2026-12-29 使用者決定：股票買進、賣出、股利共用券商預設交割帳戶，新增時自動帶入，可手動更換。）
  const settles = a?.kind === 'stock' && ['buy', 'sell', 'dividend'].includes(draft.kind);
  const brokerAccountId = settles ? brokers.find((broker) => broker.name === a.account)?.accountId : '';
  const defaultAccount = brokerAccountId ? money?.accounts.find((account) => account.id === brokerAccountId && !account.archived) : undefined;
  useEffect(() => {
    if (initial.id || linking || pickedAccount) return;
    if (defaultAccount) {
      autoAccount.current = defaultAccount.name;
      if (draft.cashAccount !== defaultAccount.name) pickAccount(defaultAccount);
    } else if (autoAccount.current) {
      if (draft.cashAccount === autoAccount.current) pickAccount();
      autoAccount.current = '';
    }
  }, [defaultAccount?.id, draft.asset, draft.kind, pickedAccount]);
  const changeKind = (kind: InvestKind) => {
    setPickedAccount(false);
    setEstimateText({});
    setDividendInputs({});
    setDraft((e) => ({
      ...blankInvestEvent(kind, kind === 'dividend' ? '' : e.tradeDate || e.cashDate), id: e.id,
      asset: e.asset, cashDate: e.cashDate || (kind === 'dividend' ? e.tradeDate : ''), cashCurrency: e.cashCurrency,
    }));
  };
  const num = (field: keyof InvestEvent, label: string) => <label className="field">{label}
    <input type="number" step="any" min="0" value={String(draft[field] ?? '')} onChange={(e) =>
      patch({ [field]: e.currentTarget.value === '' ? null : e.currentTarget.valueAsNumber })} />
  </label>;
  const date = (field: 'tradeDate' | 'cashDate' | 'secondDate' | 'exDate', label: string) => <label className="field">{label}
    <input type="date" value={draft[field]} onChange={(e) => {
      const value = e.currentTarget.value;
      patch({ [field]: value });
      if (value && (field === 'tradeDate' || (field === 'cashDate' && draft.kind === 'dividend'))) onDate(value);
    }} />
  </label>;
  const text = (field: 'note', label: string) => <label className="field">{label}
    <input value={draft[field]} onChange={(e) => patch({ [field]: e.currentTarget.value })} />
  </label>;
  const isDividend = investIsDividend(draft);
  const isCashDividend = draft.kind === 'dividend';
  const isSwitch = draft.kind === 'switch';
  const gen = canGenerateCash(draft) && draft.moneyMode !== 'linked';
  const stockBuy = draft.kind === 'buy' && a?.kind === 'stock';
  const fundBuy = draft.kind === 'buy' && a?.kind === 'fund';
  const policyTrade = a?.kind === 'policy' && !isDividend && !isSwitch;
  const policyCash = policyTrade && (investIsPurchase(draft) || investIsSale(draft));
  const pricingCurrency = a?.currency ?? '';
  const amounts = a && (stockBuy || fundBuy) ? investPurchaseAmounts(draft, a) : null;
  const stockEstimate = amounts?.stockAmount ?? null;
  const originalEstimate = isSwitch || policyTrade ? investUnitAmount(draft.quantity, draft.price) : stockEstimate;
  const incomingEstimate = isSwitch ? investUnitAmount(draft.secondQuantity, draft.secondPrice) : null;
  const { quote: switchQuote, message: switchRateMessage } = useSwitchReferenceRate(isSwitch ? targetCurrency : '', switchRateDate(draft));
  const cashEstimate = policyCash ? investPolicyCashEstimate(draft, a) : amounts?.suggestedCash ?? null;
  const feeCurrency = draft.feeCurrency || pricingCurrency;
  const entryCurrencies = [...COMMON_CURRENCIES, ...(money?.accounts.map((account) => account.currency) ?? []), pricingCurrency, draft.cashCurrency];
  const eligible = isDividend ? dividendEligibility(draft, snap.assets, snap.events) : null;
  const dividendDraft = isCashDividend ? { ...draft, eligible: readDividendInput('eligible'), perUnit: readDividendInput('perUnit') } : draft;
  const dividendGross = isCashDividend ? investUnitAmount(dividendDraft.eligible ?? eligible, dividendDraft.perUnit) : null;
  const forecast = a && isCashDividend ? dividendEstimate(dividendDraft, eligible, a) : null;
  const implied = a && (investIsPurchase(draft) || investIsSale(draft)) ? impliedInvestPrice(draft, a) : null;
  const checkedEligible = dividendInputs.eligible?.checked === false ? null : draft.eligible;
  const eligibleDiff = dividendDifference(checkedEligible, eligible);
  const root = a ? investCategory(draft, a, money ?? undefined) : '';
  const candidates = money ? investmentCategoryChoices(money, root, investIsSale(draft) || isCashDividend ? '收入' : '支出') : [];
  const selectedCategory = draft.category && (draft.moneyId || draft.category === root || candidates.some((cat) => cat.path === draft.category)) ? draft.category : root;
  const generated = draft.moneyMode === 'generated';
  const showCash = gen && (fromMoney || generated) && !typePending;
  const showCashFields = showCash && fromMoney && !initial.id && !linking;
  const historic = draft.moneyMode === 'linked';
  const plans = investIsPurchase(draft) ? latestPlans(snap.plans).filter((plan) => plan.asset === draft.asset || plan.seriesId === draft.planId) : [];
  const chosenPlan = plans.find((plan) => plan.seriesId === draft.planId);
  const planPeriods = chosenPlan ? planItems(snap).filter((item) => item.plan.seriesId === chosenPlan.seriesId &&
    (item.id === draft.planPeriodId || !['completed', 'skipped'].includes(item.status))) : [];
  const linkedTxn = money?.txns.find((txn) => txn.id === draft.moneyId);
  const quantityLabel = draft.kind === 'stockDividend' ? '實際配發股數' : isSwitch ? '換出單位數'
    : typePending ? '股數／單位數' : a?.kind === 'stock' ? '股數' : '單位數';
  const priceLabel = unitLabel(a?.kind === 'stock' ? '每股成交價' : isSwitch ? '換出淨值'
    : fundBuy ? '基金提供的淨值（選填）' : typePending ? '成交價／淨值' : '成交淨值', pricingCurrency);
  const cashLabel = unitLabel(isCashDividend || investIsSale(draft) ? '實收金額' : '實際扣款金額', draft.cashCurrency);

  function clearEstimateText(field: EstimateField) {
    setEstimateText((previous) => ({ ...previous, [field]: undefined }));
  }

  function estimateInput(field: EstimateField, label: string, estimate: number | null = null, currency = '',
    hint = '依單位數與淨值試算為') {
    const entered = draft[field];
    const differs = estimate != null && entered != null && Number.isFinite(entered) && entered !== estimate;
    const integerCash = isCashDividend && field === 'cashAmount' && draft.cashCurrency === 'TWD';
    const update = (value: number | null) => patch(field === 'fx'
      ? { fx: value, fxSource: '', fxDate: '' } : { [field]: integerCash && value != null ? Math.round(value) : value });
    return <div>
      <label className="field">{label}
        <input inputMode="decimal" value={estimateText[field] ?? entered ?? estimate ?? ''}
          onBlur={() => {
            if (estimateText[field] === '' || (integerCash && entered != null && Number.isFinite(entered))) clearEstimateText(field);
          }} onChange={(e) => {
            const value = e.currentTarget.value;
            setEstimateText((previous) => ({ ...previous, [field]: value }));
            update(decimalText(value));
          }} />
        {differs && <small className="field-help">{hint} {formatInvestmentAmount(estimate, currency)}。</small>}
      </label>
      {differs && !(field === 'cashAmount' && stockBuy) && <button className="link small" type="button" onClick={() => { clearEstimateText(field); update(null); }}>
        {field === 'fx' ? '使用參考匯率' : '使用試算金額'}
      </button>}
    </div>;
  }

  function readDividendInput(field: DividendField) {
    const input = dividendInputs[field];
    if (!input) return draft[field];
    const text = input.text.trim();
    return /^(?:\d+(?:\.\d*)?|\.\d+)e[+-]?\d+$/i.test(text) ? Number(text) : decimalText(text);
  }

  // （2026-12-11 使用者決定：保留正在輸入的小數文字，離開欄位或儲存時才檢核。）
  function checkDividendInput(field: DividendField) {
    const input = dividendInputs[field];
    const value = readDividendInput(field);
    if (!input) return value;
    const invalid = value != null && !Number.isFinite(value);
    setDividendInputs((previous) => ({ ...previous, [field]: { ...input, checked: true, invalid } }));
    return invalid ? Number.NaN : value;
  }

  function dividendNumberInput(field: DividendField) {
    const input = dividendInputs[field];
    const id = `${dividendFieldId}-${field}`;
    return <input id={id} type="text" inputMode="decimal" value={input?.text ?? draft[field] ?? ''}
      aria-invalid={input?.invalid || undefined}
      aria-describedby={input?.invalid ? `${id}-error` : field === 'eligible' ? `${id}-check` : undefined}
      onChange={(e) => {
        const text = e.currentTarget.value;
        setDividendInputs((previous) => ({ ...previous, [field]: { text, checked: false } }));
      }}
      onBlur={() => {
        const value = checkDividendInput(field);
        patch({ [field]: Number.isNaN(value) ? null : value });
      }} />;
  }

  function dividendInputError(field: DividendField) {
    return dividendInputs[field]?.invalid && <small id={`${dividendFieldId}-${field}-error`} className="field-help warn" role="alert">請輸入有效的非負數字。</small>;
  }

  async function addQuickAsset() {
    if (busy || !symbol.trim()) return;
    const id = await onQuickAsset(symbol);
    if (!id) return;
    patch({ asset: id, category: '' });
    setShowQuickAsset(false);
    setSymbol('');
  }
  return <form className="card" onSubmit={(ev) => {
    ev.preventDefault();
    if (isDividend) {
      const enteredEligible = checkDividendInput('eligible');
      const perUnit = checkDividendInput('perUnit');
      if (Number.isNaN(enteredEligible) || Number.isNaN(perUnit)) {
        patch({ eligible: Number.isNaN(enteredEligible) ? null : enteredEligible, perUnit: Number.isNaN(perUnit) ? null : perUnit });
        return;
      }
      const event = { ...draft, eligible: enteredEligible, perUnit };
      if (isCashDividend) {
        // （2026-12-28 使用者決定：股利與實收自動計算，手填值優先，台幣實收為整數。）
        event.originalAmount ??= investUnitAmount(enteredEligible ?? eligible, perUnit);
        if (a) event.cashAmount ??= dividendEstimate(event, eligible, a);
        if (event.cashCurrency === 'TWD' && event.cashAmount != null) event.cashAmount = Math.round(event.cashAmount);
      }
      return onSave(event, showCash);
    }
    if (isSwitch || policyTrade) {
      return onSave({ ...draft, originalAmount: draft.originalAmount ?? originalEstimate,
        secondAmount: draft.secondAmount ?? incomingEstimate, cashAmount: draft.cashAmount ?? cashEstimate,
        ...(isSwitch && draft.fx == null && switchQuote && { fx: switchQuote.rate,
          fxSource: targetCurrency === 'TWD' ? '' : 'reference', fxDate: targetCurrency === 'TWD' ? '' : switchQuote.date }),
      }, showCash);
    }
    if (!stockBuy) return onSave(draft, showCash);
    // 舊紀錄原本空白的金額，只有在交易條件有調整時才補上，避免改備註時動到已連動的扣款。
    const tradeChanged = !initial.id || draft.asset !== initial.asset || draft.quantity !== initial.quantity || draft.price !== initial.price || draft.originalAmount !== initial.originalAmount;
    const cashChanged = tradeChanged || draft.cashAmount !== initial.cashAmount || draft.cashCurrency !== initial.cashCurrency ||
      draft.fee !== initial.fee || draft.feeCurrency !== initial.feeCurrency;
    onSave({ ...draft, originalAmount: draft.originalAmount ?? (tradeChanged ? stockEstimate : null),
      cashAmount: draft.cashAmount ?? (cashChanged ? cashEstimate : null) }, showCash);
  }}>
    <WeekDateStrip selected={(isCashDividend ? draft.cashDate : draft.tradeDate) || draft.cashDate || day} setDate={(date) => {
      patch(isCashDividend ? { cashDate: date } : { tradeDate: date });
      onDate(date);
    }} />
    <h2>{draft.id ? '修改投資紀錄' : '新增投資紀錄'}</h2>
    <div className="invest-grid">
      <label className="field">交易種類<select value={draft.kind} disabled={!!draft.id} onChange={(e) => changeKind(e.currentTarget.value as InvestKind)}>
        {Object.entries(INVEST_KINDS).filter(([k]) => k !== 'rebate').filter(([k]) => !fromMoney || k === draft.kind || !['switch', 'stockDividend', 'bonus', 'insuranceCost', 'policyFee'].includes(k))
          .map(([k, title]) => <option value={k} key={k}>{title}</option>)}</select></label>
      <div><label className="field">投資標的<select required value={draft.asset} onChange={(e) => {
        const asset = snap.assets.find((x) => x.id === e.currentTarget.value);
        const nextCash = draft.cashAccount || pickedCashCurrency ? draft.cashCurrency : asset?.currency || 'TWD';
        if (nextCash !== draft.cashCurrency) clearEstimateText('cashAmount');
        patch({ asset: asset?.id ?? '', category: '',
          cashCurrency: nextCash });
      }}><option value="">選擇標的</option>{snap.assets.map((asset) => <option key={asset.id} value={asset.id}>
        {asset.symbol} {asset.name}{asset.account ? ` · ${asset.account}` : ''}{asset.kind === 'pending' ? '（類型待補）' : ''}
      </option>)}</select></label>
        {!showQuickAsset ? <button className="btn" type="button" disabled={busy} onClick={() => setShowQuickAsset(true)}>＋ 新增投資標的</button>
          : <div className="invest-quick-asset">
            <label className="field">新標的代號<input value={symbol} onChange={(e) => setSymbol(e.currentTarget.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void addQuickAsset(); } }} /></label>
            <div className="invest-actions">
              <button className="btn primary" type="button" disabled={busy || !symbol.trim()} onClick={() => void addQuickAsset()}>新增代號</button>
              <button className="btn" type="button" disabled={busy} onClick={() => { setShowQuickAsset(false); setSymbol(''); }}>取消新增</button>
            </div>
          </div>}
      </div>
      {isDividend && date('exDate', draft.kind === 'stockDividend' ? '除權日' : '除息日')}
      {!isCashDividend && date('tradeDate', isSwitch ? '換出日' : draft.kind === 'stockDividend' ? '實際入股日' : '成交／實際價格日')}
      {(gen || historic || isCashDividend) && date('cashDate', isCashDividend ? '發放／實際入帳日' : '扣款／入帳日')}
      {(gen || historic || isCashDividend) && <CurrencySelect label="實收／扣款幣別" value={draft.cashCurrency}
        currencies={entryCurrencies} disabled={!!draft.cashAccount} onChange={(currency) => {
          setPickedCashCurrency(true);
        clearEstimateText('cashAmount');
          patch({ cashCurrency: currency });
        }} />}
      {!isCashDividend && (isSwitch || policyTrade ? estimateInput('quantity', quantityLabel) : num('quantity', quantityLabel))}
      {!isDividend && (isSwitch || policyTrade ? estimateInput('price', priceLabel) : num('price', priceLabel))}
      {isDividend && <>
        <div className="field">
          <label htmlFor={`${dividendFieldId}-eligible`}>通知單上的符合資格股數／單位
            {eligibleDiff != null && <span className={`dividend-check ${eligibleDiff === 0 ? 'match' : 'mismatch'}`} aria-hidden="true">
              {eligibleDiff === 0 ? '✓' : '✕'}
            </span>}
          </label>
          {dividendNumberInput('eligible')}
          {dividendInputError('eligible')}
          <small id={`${dividendFieldId}-eligible-check`} className="field-help" role="status">
            依紀錄算出的符合資格股數 {format(eligible)}{checkedEligible != null && ` · ${dividendCheckText(eligibleDiff)}`}
          </small>
        </div>
        <div className="field">
          <label htmlFor={`${dividendFieldId}-perUnit`}>{isCashDividend ? '每股／單位配息' : '每股配發股數（選填）'}</label>
          {dividendNumberInput('perUnit')}
          {dividendInputError('perUnit')}
        </div>
      </>}
      {isCashDividend
        ? estimateInput('originalAmount', '原幣股利毛額', dividendGross, pricingCurrency, '依符合資格股數與每股／單位配息試算為')
        : stockBuy || policyTrade || isSwitch
        ? estimateInput('originalAmount', unitLabel(isSwitch ? '原幣換出金額' : '原幣成交金額', pricingCurrency), originalEstimate,
          pricingCurrency, stockBuy ? '與填寫金額不同，依股數與成交價試算為' : undefined)
        : draft.kind !== 'stockDividend' && !fundBuy && num('originalAmount', '原幣成交金額')}
      {!isSwitch && (!fundBuy || !!initial.fee) && draft.kind !== 'stockDividend' &&
        num('fee', isCashDividend ? '匯費（選填）' : unitLabel('手續費（選填）', stockBuy ? feeCurrency : ''))}
      {stockBuy && pricingCurrency && <CurrencySelect label="手續費幣別" value={feeCurrency}
        currencies={[pricingCurrency, draft.cashCurrency]} onChange={(currency) => patch({ feeCurrency: currency })} />}
      {(!isSwitch && (isCashDividend || investIsSale(draft))) && num('tax', isCashDividend ? '補扣繳稅額' : '交易稅')}
      {isCashDividend && num('healthFee', '二代健保補充保費')}
      {!isSwitch && (gen || historic) && (isCashDividend
        ? estimateInput('cashAmount', cashLabel, forecast, draft.cashCurrency, '依股利毛額與費用試算為')
        : stockBuy || policyCash
        ? estimateInput('cashAmount', cashLabel, cashEstimate, draft.cashCurrency, '依成交金額與費用試算為')
        : num('cashAmount', cashLabel))}
      {!isSwitch && draft.kind !== 'stockDividend' && <div>
        <label className="field">交易匯率（每單位原幣值多少台幣）
          <input type="number" step="any" min="0" readOnly={pricingCurrency === 'TWD'}
            value={pricingCurrency === 'TWD' ? 1 : amounts?.inferredFx != null ? '' : draft.fx ?? ''}
            onChange={(e) => patch({ fx: e.currentTarget.value ? e.currentTarget.valueAsNumber : null, fxSource: '', fxDate: '' })} />
        </label>
        {draft.fxSource === 'reference' && <p className="hint">參考匯率 · 報價日 {draft.fxDate}</p>}
        {amounts?.inferredFx != null && <p className="hint">推算匯率 · 1 {pricingCurrency} = NT$ {format(amounts.inferredFx)}</p>}
        {pricingCurrency && pricingCurrency !== 'TWD' &&
          <ExchangeRateLookup key={`${pricingCurrency}:${draft.cashDate}`} currency={pricingCurrency} date={draft.cashDate}
            onApply={(quote) => patch({ fx: quote.rate, fxSource: 'reference', fxDate: quote.date })} />}
      </div>}
      {isSwitch && <>
        <label className="field">換入基金<select value={draft.secondAsset} onChange={(e) => {
          const secondAsset = e.currentTarget.value;
          if ((snap.assets.find((item) => item.id === secondAsset)?.currency ?? '') !== targetCurrency) clearEstimateText('fx');
          patch({ secondAsset });
        }}>
          <option value="">選擇換入基金</option>{snap.assets.filter((x) => (x.kind === 'fund' || x.kind === 'policy') && x.id !== draft.asset)
            .map((x) => <option key={x.id} value={x.id}>{x.symbol} {x.name}</option>)}</select></label>
        {date('secondDate', '換入日')}{estimateInput('secondQuantity', '換入單位數')}
        {estimateInput('secondPrice', unitLabel('換入淨值', targetCurrency))}
        {estimateInput('secondAmount', unitLabel('原幣換入金額', targetCurrency), incomingEstimate, targetCurrency)}
        <div>
          {estimateInput('fx', '換入幣別對台幣匯率（選填）', switchQuote?.rate ?? null, '', '交易日的參考匯率為')}
          <p className="field-help" role="status">{switchQuote && targetCurrency !== 'TWD'
            ? `參考匯率報價日 ${switchQuote.date}` : switchRateMessage}</p>
        </div>
        {num('fee', '從換購金額內扣的費用')}{num('externalFee', '銀行另外扣款的換購手續費')}
      </>}
    </div>
    {a && <p className="hint">計價幣別 {a.currency || '待補'}{implied != null &&
      ` · ${investIsSale(draft) ? '推算每單位實收' : '推算淨值'} ${format(implied)} ${a.currency}`}</p>}
    {amounts?.estimatedTwd != null && <p className="hint">預估台幣金額 {fmtMoney(amounts.estimatedTwd)}</p>}
    {typePending && <p className="hint">類型待補。要產生記帳時，請先到「更多 → 標的與保單」補上類型。</p>}
    {draft.kind === 'stockDividend' && draft.perUnit != null && (draft.eligible ?? eligible) != null &&
      <p className="hint">應配約 {format(draft.perUnit * (draft.eligible ?? eligible)!)} 股</p>}
    {/* （2026-12-29 使用者決定：一般買進也可歸入計畫，每筆最多一個計畫。） */}
    {plans.length > 0 && <div className="invest-grid">
      <label className="field">投資計畫（選填）<select value={draft.planId} onChange={(e) => patch({ planId: e.currentTarget.value, planPeriodId: '' })}>
        <option value="">不歸入計畫</option>{plans.map((plan) => <option key={plan.seriesId} value={plan.seriesId}>{plan.name}{plan.paused ? '（已暫停）' : ''}</option>)}</select></label>
      {chosenPlan && (planPeriods.length > 0 || draft.planPeriodId) && <label className="field">對應期別（選填）<select value={draft.planPeriodId} onChange={(e) => patch({ planPeriodId: e.currentTarget.value })}>
        <option value="">不指定期別</option>{planPeriods.map((item) => <option key={item.id} value={item.id}>原定 {item.dueDate}</option>)}</select></label>}
    </div>}
    {settles && !draft.moneyId && !linking && !showCashFields && (money
      ? <AccountSelect label="交割帳戶（選填）" accounts={money.accounts} value={draft.cashAccount || null}
        extraChoices={draft.cashAccount ? [{ value: '', label: '暫不指定' }] : []}
        onChange={(name) => { setPickedAccount(true); pickAccount(money.accounts.find((account) => account.name === name)); }} />
      : <p className="hint">{busy ? '讀取交割帳戶中…' : '無法讀取交割帳戶，可先儲存投資，產生記帳時再選帳戶。'}</p>)}
    {text('note', '補充備註')}
    {showCashFields && <div className="invest-grid">
      <AccountSelect label="記帳帳戶" accounts={money?.accounts ?? []} required={showCash} value={draft.cashAccount || null}
        placeholder="選擇實際收付款帳戶" onChange={(name) => {
          setPickedAccount(true);
          pickAccount(money?.accounts.find((x) => x.name === name));
        }} />
      <label className="field">記帳分類<select value={selectedCategory} onChange={(e) => patch({ category: e.currentTarget.value })}>
        <option value={root}>{root.replaceAll(' / ', '／')}</option>
        {draft.moneyId && draft.category && draft.category !== root && !candidates.some((cat) => cat.path === draft.category) &&
          <option value={draft.category}>{draft.category.replaceAll(' / ', '／')}</option>}
        {candidates.map((x) => <option key={x.id} value={x.path}>{x.path.replaceAll(' / ', '／')}</option>)}
      </select></label>
      {a && showCash && <label className="field">整筆自動備註<input readOnly value={investmentMemo(draft, a)} /></label>}
    </div>}
    {historic && <p className="hint">已連結既有記帳{linkedTxn && ` · ${linkedTxn.date} · ${formatInvestmentAmount(linkedTxn.amount, txnCurrency(linkedTxn, money?.accounts ?? []))}`}</p>}
    <div className="sticky-form-actions">
      <button className="btn primary" type="submit" disabled={busy || (showCash && !money) || (generated && typePending)}>{showCash ? '儲存並同步記帳' : '儲存投資紀錄'}</button>
      <button className="btn" type="button" onClick={onCancel}>取消</button>
      {historic && <button className="btn" type="button" onClick={() => onUnlink(draft)} disabled={busy}>解除連結</button>}
      {!!draft.id && <button className="btn danger" type="button" onClick={() => onRemove(initial)} disabled={busy}>刪除</button>}
    </div>
  </form>;
}
