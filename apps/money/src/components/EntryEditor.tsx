import { useEffect, useMemo, useState } from 'react';
import type { AdvanceSettlement, EntryForm, MoneySnapshot, ReferenceRate, Txn, TxnInput } from '@life/db';
import {
  noteSuggestions,
  unpaidStatements,
  isStatementPaid,
  statementPaymentRemaining,
  checkTxn,
  emptyForm,
  ENTRY_MODES,
  fmtMoney,
  formToTxn,
  formTotal,
  cardPaymentTotal,
  personBalances,
  pendingAdvances,
  openRepaymentDebts,
  repaymentQuote,
  repaymentInput,
  settlementsByAdvance,
  advancePaymentAmount,
  splitEven,
  startOfDay,
  todayKey,
  toDateKey,
  toHHmm,
  txnCurrency,
  txnTitle,
  txnMissingCategory,
  twdRate,
  estimateTwdAmount,
  fetchReferenceRate,
  defaultBudgetFor,
  estimateFee,
  feeTxnFrom,
  installmentTxns,
  installmentConversionIssue,
  findFeeTxn,
  isFeeTxn,
  lastCategoryOfStore,
  txnToForm,
  backfillBudgetNames,
  isLotteryMoney,
  frequentMoneyPeople,
  findExpenseEvent,
  expenseEventTagIds,
  switchEventTags,
  isVoucherAccount,
  voucherRequirements,
  validateVouchers,
  relevantVoucherDetails,
} from '@life/db';
import type { Editing } from '../App';
import type { MoneyApi } from '../useMoney';
import { AccountSelect, amountText, parseAmount, PersonSelect } from './common';
import { CategoryPicker } from './CategoryPicker';
import { EventField, useCalendarSnapshot } from './EventField';
import { StorePicker } from './StorePicker';
import { TrackingLineFields } from './TrackingLineFields';
import { Icon } from '@life/ui/icon';
import { BudgetSelect } from '@life/ui/budget-select';
import { TimeField } from '@life/ui/time-field';
import { WeekDateStrip } from '@life/ui/week-date-strip';
import { TagPicker } from '@life/ui/tag-picker';
import { COMMON_CURRENCIES, CurrencySelect } from '@life/ui/currency-select';
import { AdvanceRepayment, RateInput, repaymentTotal } from './AdvanceRepayment';
import { DebtRepayment } from './DebtRepayment';
import { VoucherFields } from './VoucherFields';

/** 金額輸入：自己記住打到一半的文字（例：「12.」） */
export function AmountInput({
  value,
  onChange,
  placeholder = '金額',
  signed = false,
}: {
  value: number | null;
  onChange: (n: number | null) => void;
  placeholder?: string;
  /** 可以填負數（退款、折扣）：旁邊多一個 ± 按鈕（iPhone 數字鍵盤沒有負號） */
  signed?: boolean;
}) {
  const [s, setS] = useState(amountText(value));
  useEffect(() => {
    if (!Object.is(parseAmount(s), value)) setS(amountText(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const input = (
    <input
      inputMode="decimal"
      placeholder={placeholder}
      value={s}
      className={signed && (value ?? 0) < 0 ? 'neg' : ''}
      onChange={(e) => {
        setS(e.target.value);
        onChange(parseAmount(e.target.value));
      }}
    />
  );
  if (!signed) return input;
  const flip = () => {
    const t = s.trim();
    const next = t.startsWith('-') ? t.slice(1) : `-${t}`;
    setS(next);
    onChange(parseAmount(next));
  };
  return (
    <>
      <button type="button" className="sign-btn" onClick={flip} title="正負（負數 = 退款、折扣）">
        ±
      </button>
      {input}
    </>
  );
}

const PAID_BY = '\u0000paidBy';
const MODE_TITLE: Record<string, string> = { 不用還了: '不用還了', 調整: '盤點調整', 其他: '交易' };

export function EntryEditor({ api, snap, editing, onClose, onSavedDate, onCopy, onEdit, hideModeSwitch = false }: { api: MoneyApi; snap: MoneySnapshot; editing: Editing; onClose: () => void; onSavedDate?: (date: string) => void; onCopy?: () => void; onEdit?: (entry: Editing) => void; hideModeSwitch?: boolean }) {
  const txn = editing.txn;
  const [draft, setF] = useState<EntryForm>(() => {
    const form = txn ? txnToForm(txn) : { ...editing.form, vouchers: undefined };
    const first = form.cardPayments[0]?.account;
    return first ? { ...form, cardPaymentOrg: snap.accounts.find((a) => a.name === first)?.org ?? null } : form;
  });
  const [paidByMode, setPaidByMode] = useState(!!draft.paidBy);
  const [splitPayment, setSplitPayment] = useState(() => !!draft.payments?.length);
  const [rateDraft, setRateDraft] = useState<{ rate: number | null; date?: string } | null>();
  const [rateText, setRateText] = useState<string | null>(null);
  const [historyDate, setHistoryDate] = useState<string | null>(null);
  const [rateMessage, setRateMessage] = useState<string | null>(null);
  const [rateProposal, setRateProposal] = useState<ReferenceRate | null>(null);
  const today = todayKey();
  const entryDate = toDateKey(draft.time);
  const firstAccount = splitPayment ? draft.payments?.[0]?.account ?? null : draft.account;
  const from = snap.accounts.find((a) => a.name === firstAccount);
  const entryCurrency = draft.origCurrency ?? from?.currency ?? 'TWD';
  const foreignCurrency = !paidByMode && (draft.mode === '支出' || draft.mode === '收入') && entryCurrency !== 'TWD'
    ? entryCurrency : null;
  const actualAmount = draft.twdStatus === 'final' && draft.twdAmount != null;
  const estimateRate = rateDraft?.rate ?? draft.manualFxRate;
  const twdEstimate = estimateRate != null ? estimateTwdAmount(formTotal(draft), estimateRate) : null;
  // （2026-12-04 使用者決定：改匯率時保留已輸入的台幣金額與狀態，差異只提示。）
  const f: EntryForm = foreignCurrency && draft.twdAmount == null && twdEstimate != null
    ? { ...draft, origCurrency: foreignCurrency, twdAmount: twdEstimate, twdStatus: 'estimated' }
    : draft;

  // （2026-11-27 使用者決定：所有匯率查詢都以記帳日期為準；只有新增時自動查。）
  const autoLookup = !txn && !editing.target && rateDraft === undefined && draft.twdAmount == null && draft.manualFxRate == null && !rateMessage;
  const lookupDate = foreignCurrency && entryDate <= today && (historyDate === entryDate || autoLookup) ? entryDate : null;
  const lookupBusy = !!lookupDate && !rateProposal;
  useEffect(() => {
    if (!foreignCurrency || !lookupDate || rateProposal) return;
    const request = new AbortController();
    const applyResult = (quote: ReferenceRate | null, error: string) => {
      if (request.signal.aborted) return;
      if (quote && actualAmount) {
        setRateProposal(quote);
      } else if (quote) {
        setRateDraft(quote);
        setRateText(null);
        setF((current) => ({ ...current, manualFxRate: null, twdAmount: null, twdStatus: null }));
        setHistoryDate(null);
      } else {
        setRateMessage(error);
        setHistoryDate(null);
      }
    };
    void fetchReferenceRate(foreignCurrency, lookupDate, request.signal).then(
      (quote) => applyResult(quote, '這個日期附近沒有可用匯率，可以手動填寫。'),
      () => applyResult(null, '暫時查不到參考匯率，可以重試或手動填寫。'),
    );
    return () => request.abort();
  }, [foreignCurrency, lookupDate, historyDate, actualAmount, rateProposal]);

  const clearLookup = () => {
    setHistoryDate(null);
    setRateProposal(null);
    setRateMessage(null);
  };
  const resetRate = () => {
    clearLookup();
    setRateDraft(undefined);
    setRateText(null);
  };
  const useEstimate = (rate: number | null, date?: string) => {
    clearLookup();
    setRateDraft({ rate, date });
    setRateText(null);
    setF((current) => ({ ...current, manualFxRate: null, twdAmount: null, twdStatus: null }));
  };
  const [multiCard, setMultiCard] = useState(() => f.cardPayments.length > 0);
  const [initialForm] = useState(() => JSON.stringify(f));
  const [problems, setProblems] = useState<string[]>([]);
  const [splitTotal, setSplitTotal] = useState<number | null>(null);
  const [splitN, setSplitN] = useState(2);
  /** 目前第一筆分類是否仍是依店家自動帶入；使用者手動選過後清除。 */
  const [autoStoreCategory, setAutoStoreCategory] = useState<string | null>(null);
  /** 國外交易手續費（信用卡支出）：null = 自動（新增時國外店家就勾；修改時不勾） */
  const [feeOnState, setFeeOnState] = useState<boolean | null>(() => (editing.copied || editing.statementSupplement ? false : null));
  /** 新的店家（還不在機構清單）先記在這裡，存檔時一起建立 */
  const [newForeign, setNewForeign] = useState(false);
  const [feeEdit, setFeeEdit] = useState<number | null>(null);
  /** 分期（新增及可轉換的既有單一帳戶支出） */
  const [installOn, setInstallOn] = useState(false);
  const [installN, setInstallN] = useState(6);
  /** 修改前的金額：改了金額要提醒手續費那筆也要改 */
  const [initTotal] = useState(() => formTotal(f));
  const set = (patch: Partial<EntryForm>) => setF((x) => ({ ...x, ...patch }));
  const setFunding = (account: string | null, patch: Partial<EntryForm>) => {
    const nextCurrency = snap.accounts.find((a) => a.name === account)?.currency ?? 'TWD';
    if (!draft.origCurrency && nextCurrency !== entryCurrency) resetRate();
    set(patch);
  };
  /** 2026-11-23 使用者決定：新增與編輯都能改日期、可選未來；只換日期並保留原本時間。 */
  const setEntryDate = (value: string) => {
    if (!value) return;
    if (value !== entryDate) {
      clearLookup();
      if (!txn && !editing.target && rateDraft?.date) setRateDraft(undefined);
    }
    if (f.dateOnly) return set({ time: startOfDay(value) });
    const [hour, minute] = toHHmm(f.time).split(':').map(Number);
    const next = new Date(startOfDay(value));
    next.setHours(hour, minute, 0, 0);
    set({ time: next.getTime() });
  };

  const editable = !txn?.voucherGenerated && (ENTRY_MODES.includes(f.mode as (typeof ENTRY_MODES)[number]) || f.mode === '不用還了');
  const currency = txnCurrency({ account: firstAccount, currency: f.currency, origCurrency: paidByMode ? null : f.origCurrency }, snap.accounts);
  const repaymentCurrency = snap.accounts.find((a) => a.name === f.account)?.currency ?? f.debtDraft?.currency ?? 'TWD';
  const legacyRepayment = !!txn?.settles?.length;
  const advances = legacyRepayment && f.mode === '還款' && f.sub === '我還他' && f.person ? pendingAdvances(snap.txns, f.person, txn?.id) : [];
  const debts = !legacyRepayment && f.mode === '還款' && f.person ? openRepaymentDebts(snap, f.person, txn?.id) : [];
  const debtDraft = f.debtDraft ?? { selected: [] };
  let debtQuote: ReturnType<typeof repaymentQuote> | undefined;
  if (debtDraft.selected.length) {
    try { debtQuote = repaymentQuote(debts, debtDraft.selected, repaymentCurrency); }
    catch { /* 還款區顯示需要補齊的欄位。 */ }
  }
  const actualSide = debtQuote?.side ?? f.sub;
  const settlements = f.settles ?? [];
  const expectedRepayment = repaymentTotal(advances, settlements, repaymentCurrency);
  const settledLink = txn?.paidBy ? settlementsByAdvance(snap.txns).get(txn.id) : undefined;
  const updateSettlements = (next: AdvanceSettlement[], account = f.account) => {
    const nextCurrency = snap.accounts.find((a) => a.name === account)?.currency ?? 'TWD';
    set({ settles: next, account, amount: next.length ? repaymentTotal(advances, next, nextCurrency) : null });
  };
  // 手續費跟著原消費、投資產生的交易由投資管理，不另選行程。
  const canLinkEvent = (f.mode === '支出' || f.mode === '收入') && !txn?.feeFor && !txn?.investmentGenerated;
  const calendar = useCalendarSnapshot(api, canLinkEvent);
  /** 行程自動帶入的標籤；null = 還沒改選過，從打開表單時的行程與標籤推算。 */
  const [autoTags, setAutoTags] = useState<string[] | null>(null);
  const chooseEvent = (calendarEventId: string | null) => {
    const tagsOf = (key: string | null | undefined) => calendar.snapshot ? expenseEventTagIds(calendar.snapshot, key) : [];
    const first = JSON.parse(initialForm) as EntryForm;
    const auto = autoTags ?? tagsOf(first.calendarEventId).filter((id) => first.tagIds.includes(id));
    const next = tagsOf(calendarEventId).filter((id) => snap.sharedTags.some((tag) => tag.id === id && !tag.archived));
    const result = switchEventTags(f.tagIds, auto, next);
    setAutoTags(result.auto);
    set({ calendarEventId, tagIds: result.tagIds });
  };
  // （2026-12-31 使用者決定：行程同行者排在人選最前面，由使用者點選，不自動平分。）
  const frequentPeople = useMemo(() => {
    const event = canLinkEvent && calendar.snapshot ? findExpenseEvent(calendar.snapshot, f.calendarEventId) : undefined;
    const companions = (event?.peopleIds ?? []).flatMap((id) => calendar.snapshot!.people.find((person) => person.id === id)?.nickname ?? []);
    return [...companions, ...frequentMoneyPeople(snap.txns)];
  }, [snap.txns, calendar.snapshot, canLinkEvent, f.calendarEventId]);
  const addPerson = (nickname: string, fullName: string) => api.run((s) => s.addPerson(nickname, fullName));
  const currencies = useMemo(() => [...new Set(['TWD', ...snap.accounts.map((a) => a.currency)])], [snap.accounts]);

  const switchMode = (mode: EntryForm['mode']) => {
    resetRate();
    setAutoStoreCategory(null);
    setSplitPayment(false);
    if (mode !== '支出') setInstallOn(false);
    set({ mode, sub: mode === '還款' ? '他還我' : null, cats: [{ category: null, amount: null }], counterCats: [], shares: [], personLineId: undefined, paidBy: null, agreedRate: null, settles: [], debtDraft: undefined, origCurrency: null, twdAmount: null, twdStatus: null, manualFxRate: null, payments: [], vouchers: undefined });
  };

  const save = async () => {
    if (installOn && !canInstall) return setProblems([installmentIssue ?? '請選可分期的單一帳戶支出，或取消分期付款']);
    let tx;
    try {
      if (f.mode === '還款' && (txn?.debtRepayment || (debts.length && !debtDraft.totalOnly)) && !debtDraft.selected.length) {
        throw new Error('請勾選要結清的欠款');
      }
      tx = repaymentInput(f, snap, txn?.id) ?? formToTxn(paidByMode ? f : { ...f, paidBy: null });
      if (tx.direction === '轉帳' && from && to && from.currency === to.currency && !isVoucherAccount(from) && !isVoucherAccount(to)) tx.toAmount = null;
      if (voucherRequirements(tx, snap.accounts).size || txn?.vouchers) {
        tx.vouchers = relevantVoucherDetails(tx, f.vouchers, snap, txn);
        validateVouchers(tx, snap, txn);
      }
    } catch (e) {
      return setProblems([e instanceof Error ? e.message : String(e)]);
    }
    const p = checkTxn(tx, snap, { allowNoCategory: true });
    if (splitPayment && tx.payments?.length !== f.payments?.length) p.unshift('請填好每筆付款明細，或切回單一帳戶');
    if (multiCard && !f.cardPaymentOrg) p.unshift('請選發卡機構');
    if (multiCard && !f.cardPayments.length) p.unshift('請至少勾選一期帳單');
    if (paidByMode && !f.paidBy) p.unshift('請選誰先幫你付');
    if (txn?.settles?.length && !tx.settles?.length) p.unshift('請保留至少一筆結清明細；要取消這筆還款，可以刪除還款紀錄');
    if (tx.settles?.length && expectedRepayment == null) p.unshift('請選同幣別帳戶，或用台幣還款並填齊約定匯率');
    setProblems(p);
    if (p.length) return;
    // （2026-11-26 使用者決定：第一版整筆結清。實付與換算有差時先確認。）
    if (tx.settles?.length && tx.amount !== expectedRepayment && !confirm(`換算應還 ${fmtMoney(expectedRepayment!, repaymentCurrency)}，實付 ${fmtMoney(tx.amount!, repaymentCurrency)}。確定將勾選的 ${tx.settles.length} 筆全部結清嗎？`)) return;
    const backfill = backfillBudgetNames(snap, tx);
    // 國外交易手續費：另外記一筆（2026-11-18 確認）
    const card = snap.accounts.find((a) => a.name === tx.account && a.type === '信用卡');
    const fee = feeOn && feeCard && card && !existingFee && tx.direction === '出' ? feeAmount : null;
    const feeTx = fee ? feeTxnFrom(tx, fee, card!.org) : null;
    if (feeOn && feeTx) {
      // 「… / 國外交易手續費」分類還沒有的話，存檔時自動建立
      const feeCats = feeTx.lines.map((l) => ({ path: l.category ?? '', kind: '支出' as const }));
      const fp = checkTxn(feeTx, { ...snap, categories: [...snap.categories, ...feeCats] });
      if (!(fee! > 0)) fp.push('手續費請填大於 0 的整數');
      if (fp.length) return setProblems(fp.map((x) => `手續費：${x}`));
    }
    // 分期（2026-11-18 確認）：拆成每個月一筆
    let parts: TxnInput[] | null = null;
    if (installOn && canInstall) {
      try {
        parts = installmentTxns(tx, installN, snap.accounts);
      } catch (e) {
        return setProblems([e instanceof Error ? e.message : String(e)]);
      }
    }
    const ok = await api.run(async (s) => {
      if (tx.store && newForeign && !storeOrg) await s.addOrg(tx.store, null, true);
      let purchaseId: string | undefined;
      if (parts && txn) {
        if (feeTx) await s.ensureCategories(feeTx.lines.map((l) => l.category ?? ''), '支出');
        purchaseId = await s.convertToInstallments(tx, installN, txn, feeTx ?? undefined);
      } else if (parts) {
        if (parts.some((part) => part.lines.some((line) => line.expiry || line.usageItemId))) purchaseId = await s.saveExpiryInstallments(parts);
        else for (const part of parts) {
          const id = await s.saveTxn(part);
          purchaseId ??= id;
        }
      } else if (editing.recurring) {
        purchaseId = await s.saveRecurringTxn(tx, editing.recurring.id, editing.recurring.ruleId);
      } else if (txn?.investmentGenerated) {
        purchaseId = await api.saveInvestmentCash(tx, txn);
      } else if (tx.debtRepayment) {
        purchaseId = await s.saveDebtRepayment(f, txn, tx);
      } else {
        purchaseId = await s.saveTxn(tx, txn ?? (editing.target ? ({ ...editing.target, lines: [] } as unknown as Txn) : undefined));
      }
      if (feeTx && !(parts && txn) && (!editing.recurring || !snap.txns.some((item) => item.feeFor === purchaseId))) {
        await s.ensureCategories(feeTx.lines.map((l) => l.category ?? ''), '支出');
        await s.saveTxn({ ...feeTx, feeFor: purchaseId });
      }
      return true;
    });
    if (ok) {
      const savedText = parts
        ? `已記錄 ${parts.length} 期${feeTx ? '（含手續費）' : ''}`
        : txn
          ? feeTx
            ? '已修改（補記手續費）'
            : feeChanged
              ? '已修改；手續費那筆不會自動改，記得也去改'
              : '已修改'
          : feeTx
            ? '已記錄（含手續費）'
            : '已記錄';
      api.showToast({
        kind: 'info',
        text: backfill.length ? `${savedText}；這筆早於最新期初，只會重算舊月份，不會改動已整理的新預算` : savedText,
      });
      onSavedDate?.(toDateKey(f.time));
      onClose();
    }
  };

  const remove = async () => {
    if (!txn || !confirm(isLotteryMoney(txn) ? '確定刪除這筆記帳嗎？股票抽籤紀錄會保留，並恢復為待產生記帳。' : txn.investmentGenerated ? '確定刪除這筆記帳及連動的投資紀錄嗎？' : '確定刪除這一筆嗎？')) return;
    const ok = await api.run(() => api.deleteLinkedTxn(txn).then(() => true));
    if (ok) {
      api.showToast({ kind: 'info', text: '已刪除' });
      onClose();
    }
  };

  // 我的部分（分類＋金額）
  /** 選了分類、還沒選預算 → 帶入預設預算（分類的預設 → 這個分類上次用的） */
  const withBudget = <C extends EntryForm['cats'][number]>(c: C): C => (c.budget ? c : { ...c, budget: defaultBudgetFor(snap, c.category) });

  const catRows = (kind: '支出' | '收入') => (
    <div className="field">
      {f.shares.length || paidByMode ? '我的部分' : '分類'}
      <div className="split-rows">
        {f.cats.map((c, i) => (
          <div className="cat-line" key={c.id ?? i}>
            <div className="row">
              <AmountInput signed value={c.amount} onChange={(n) => set({ cats: f.cats.map((x, j) => (j === i ? { ...x, amount: n } : x)) })} />
              {f.cats.length > 1 && (
                <button className="x-btn" onClick={() => set({ cats: f.cats.filter((_, j) => j !== i) })} aria-label="移除">
                  ✕
                </button>
              )}
            </div>
            <CategoryPicker
              api={api}
              snap={snap}
              kind={kind}
              value={c.category}
              autoFilled={i === 0 && !!autoStoreCategory && autoStoreCategory === c.category}
              onChange={(v) => {
                const wasAuto = i === 0 && !!autoStoreCategory;
                setAutoStoreCategory(null);
                set({
                  cats: f.cats.map((x, j) =>
                    j === i ? withBudget({ ...x, category: v, budget: wasAuto ? defaultBudgetFor(snap, v) : x.budget }) : x,
                  ),
                });
              }}
            />
            <BudgetSelect
              snap={snap}
              kind={kind}
              value={c.budget ?? null}
              onChange={(v) => set({ cats: f.cats.map((x, j) => (j === i ? { ...x, budget: v } : x)) })}
            />
            {/* 明細備註（2026-11-19 使用者要求）：拆成多個分類才出現（只有一個分類時用整筆的備註） */}
            {(f.cats.length > 1 || !!c.note) && (
              <LineNote snap={snap} category={c.category} value={c.note ?? null} onChange={(v) => set({ cats: f.cats.map((x, j) => (j === i ? { ...x, note: v } : x)) })} />
            )}
            {kind === '支出' && <TrackingLineFields line={c} snap={snap} api={api}
              onExpiryChange={(expiry) => set({ cats: f.cats.map((x, j) => j === i ? { ...x, expiry } : x) })}
              onUsageChange={(usageItemId) => set({ cats: f.cats.map((x, j) => j === i ? { ...x, usageItemId } : x) })} />}
          </div>
        ))}
      </div>
      <button className="chip-add" onClick={() => set({ cats: [...f.cats, { category: null, amount: null }] })}>
        ＋ 分類
      </button>
    </div>
  );

  /** 2026-11-21 使用者決定：支出可加收入折抵；收入可加支出扣除，帳戶只依淨額增減。 */
  const counterCatRows = (kind: '支出' | '收入') => {
    const title = kind === '收入' ? '折抵／收入項目' : '扣除／支出項目';
    const discount = kind === '收入' ? snap.categories.find((c) => c.kind === kind && !c.archived && /(?:^| \/ )回饋收入 \/ 優惠折抵$/.test(c.path)) : null;
    const rewardParent = kind === '收入' ? snap.categories.find((c) => c.kind === kind && !c.archived && /^(?:[^/]+ \/ )?回饋收入$/.test(c.path)) : null;
    const addDiscount = async () => {
      const category = discount?.path ?? (rewardParent && await api.run((store) => store.addCategory(rewardParent.path, '優惠折抵', '收入')));
      if (category) setF((current) => ({ ...current, counterCats: [...current.counterCats, withBudget({ category, amount: null })] }));
    };
    return (
      <div className="field">
        {f.counterCats.length > 0 && title}
        <div className="split-rows">
          {f.counterCats.map((c, i) => (
            <div className="cat-line" key={c.id ?? i}>
              <div className="row">
                <AmountInput value={c.amount} onChange={(n) => set({ counterCats: f.counterCats.map((x, j) => (j === i ? { ...x, amount: n } : x)) })} />
                <button className="x-btn" onClick={() => set({ counterCats: f.counterCats.filter((_, j) => j !== i) })} aria-label="移除">
                  ✕
                </button>
              </div>
              <CategoryPicker
                api={api}
                snap={snap}
                kind={kind}
                value={c.category}
                onChange={(v) => set({ counterCats: f.counterCats.map((x, j) => (j === i ? withBudget({ ...x, category: v }) : x)) })}
              />
              <BudgetSelect
                snap={snap}
                kind={kind}
                value={c.budget ?? null}
                onChange={(v) => set({ counterCats: f.counterCats.map((x, j) => (j === i ? { ...x, budget: v } : x)) })}
              />
              <LineNote
                snap={snap}
                category={c.category}
                value={c.note ?? null}
                onChange={(v) => set({ counterCats: f.counterCats.map((x, j) => (j === i ? { ...x, note: v } : x)) })}
              />
            </div>
          ))}
        </div>
        <div className="row wrap">
          <button className="chip-add" onClick={() => set({ counterCats: [...f.counterCats, { category: null, amount: null }] })}>＋ {title}</button>
          {(discount || rewardParent) && <button className="chip-add" disabled={api.busy} onClick={addDiscount}>{discount ? '＋ 優惠折抵' : '＋ 新增優惠折抵分類'}</button>}
        </div>
      </div>
    );
  };

  /**
   * 選人物的明細（2026-11-19）：支出 = 他欠我（代墊、借給他）；收入 = 我欠他（向他借）。
   * 不選分類、不算收支；可以填備註（例：借款、幫忙買票）。
   */
  const shareRows = (kind: '支出' | '收入') => (
    <div className="field">
      {f.shares.length > 0 && (kind === '支出' ? '人物（他欠我：代墊、借給他；不算我的支出）' : '人物（我欠他：向他借；不算我的收入）')}
      <div className="split-rows">
        {f.shares.map((s, i) => (
          <div className="cat-line" key={s.id ?? i}>
            <PersonSelect
              people={snap.people}
              frequent={frequentPeople}
              value={s.person}
              onChange={(v) => set({ shares: f.shares.map((x, j) => (j === i ? { ...x, person: v } : x)) })}
              onAdd={addPerson}
              busy={api.busy}
            />
            <div className="row">
              <AmountInput value={s.amount} onChange={(n) => set({ shares: f.shares.map((x, j) => (j === i ? { ...x, amount: n } : x)) })} />
              <button className="x-btn" onClick={() => set({ shares: f.shares.filter((_, j) => j !== i) })} aria-label="移除">
                ✕
              </button>
            </div>
            <div className="line-note">
              <input
                value={s.note ?? ''}
                placeholder="這一行的備註（例：借款）"
                onChange={(e) => set({ shares: f.shares.map((x, j) => (j === i ? { ...x, note: e.target.value || null } : x)) })}
              />
            </div>
          </div>
        ))}
      </div>
      <button className="chip-add" onClick={() => set({ shares: [...f.shares, { person: null, amount: null }] })}>
        {kind === '支出' ? '＋ 人物（他欠我）' : '＋ 人物（我欠他）'}
      </button>
    </div>
  );

  // 平分（2026-11-18 確認：預設平分、每人金額可改；零頭由付錢的人負擔）
  const evenSplit = () => {
    if (splitTotal == null || !(splitTotal > 0)) return setProblems(['請先填總額']);
    if (f.cats.length > 1) return setProblems(['拆成多個分類時，請自己填每個分類的金額']);
    if (paidByMode) {
      const n = Math.max(2, splitN);
      // 付錢的人是第 0 個，我是第 1 個
      const mine = splitEven(splitTotal, n, 0, currency)[1];
      set({ cats: [{ ...f.cats[0], amount: mine }] });
    } else {
      const shares = splitEven(splitTotal, f.shares.length + 1, 0, currency);
      set({ cats: [{ ...f.cats[0], amount: shares[0] }], shares: f.shares.map((s, i) => ({ ...s, amount: shares[i + 1] })) });
    }
    setProblems([]);
  };

  const balanceHint = () => {
    if (!f.person) return null;
    const b = personBalances(snap.txns, snap.accounts).filter((x) => x.person === f.person && x.net !== 0);
    if (!b.length) return <p className="hint">目前和 {f.person} 之間沒有欠款</p>;
    return (
      <p className="hint">
        目前：
        {b.map((x) => (
          <span key={x.currency}>
            {x.net > 0 ? `${f.person} 欠我 ` : `我欠 ${f.person} `}
            {fmtMoney(Math.abs(x.net), x.currency)}{' '}
            <button
              className="link small"
              onClick={() => set({ amount: Math.abs(x.net), settles: [], sub: f.mode === '不用還了' || f.mode === '還款' ? (x.net > 0 ? '他還我' : '我還他') : f.sub })}
            >
              填入
            </button>
          </span>
        ))}
      </p>
    );
  };

  // 2026-11-21 使用者決定：店家自動帶入的分類立即收合；手動選過後不再被店家覆蓋。
  const storePicker = (kind: '支出' | '收入') => (
    <StorePicker
      snap={snap}
      value={f.store}
      branch={f.branch}
      onBranch={(v) => set({ branch: v })}
      foreign={storeForeign}
      onForeign={(v) => {
        if (storeOrg) api.run((s) => s.updateOrg(storeOrg, { foreign: v }));
        else setNewForeign(v);
      }}
      onChange={(v) => {
        const last = v ? lastCategoryOfStore(snap.txns, v, kind) : null;
        const one = f.cats.length === 1;
        const canAuto = one && (!f.cats[0].category || f.cats[0].category === autoStoreCategory);
        if (last && canAuto) {
          setAutoStoreCategory(last);
          set({ store: v, cats: [{ ...f.cats[0], category: last, budget: defaultBudgetFor(snap, last) }] });
        } else if (!last && one && f.cats[0].category === autoStoreCategory) {
          // 換成沒有歷史分類的店家：清掉上一家自動帶入的值，正常展開讓使用者選。
          setAutoStoreCategory(null);
          set({ store: v, cats: [{ ...f.cats[0], category: null, budget: null }] });
        } else set({ store: v });
      }}
    />
  );

  // 分類的常用備註（2026-11-18 使用者要求）：選了分類才出現，已經寫在備註裡的不再出現
  const noteCats = f.cats.map((c) => c.category ?? '').filter(Boolean).join(' ');
  const allNoteChips = useMemo(() => noteSuggestions(snap.txns, noteCats ? noteCats.split(' ') : []), [snap.txns, noteCats]);
  const noteChips = allNoteChips.filter((x) => !(f.note ?? '').split('、').map((y) => y.trim()).includes(x));

  const originalInstallmentIssue = useMemo(() => txn ? installmentConversionIssue(txn, snap) : null, [txn, snap]);
  const installmentIssue = originalInstallmentIssue ??
    (txn && f.shares.some((share) => share.person || share.amount) ? '含借貸明細的交易暫時不能改為分期' : null);
  const canInstall = !editing.target && !editing.recurring && !installmentIssue && f.mode === '支出' && !paidByMode && !f.origCurrency && !splitPayment && !!from && !isVoucherAccount(from);
  const feeCard = f.mode === '支出' && !paidByMode && !splitPayment && from?.type === '信用卡' && !(txn && isFeeTxn(txn)) ? from : null;
  // 修改舊資料：已經記過手續費的不再重複記（2026-11-18 確認）
  const existingFee = txn ? findFeeTxn(snap.txns, txn) : null;
  const feeChanged = !!existingFee && (formTotal(f) !== initTotal || f.twdAmount !== txn?.twdAmount);
  const storeOrg = f.store ? (snap.orgs.find((o) => o.name === f.store) ?? null) : null;
  const storeForeign = storeOrg ? storeOrg.foreign : newForeign;
  // 用信用卡付國外店家 → 自動勾手續費（2026-11-18）；自己改過就照自己的
  const feeBase = f.origCurrency && from?.currency === 'TWD' ? f.twdAmount : formTotal(f);
  const feeOn = feeOnState ?? (!txn && storeForeign && feeBase != null);
  const feeAmount = feeEdit ?? (feeBase == null ? null : estimateFee(Math.max(0, feeBase), feeCard?.fxFeeRate ?? null));
  const inferredRate = twdRate({ origCurrency: f.origCurrency, amount: Math.abs(formTotal(f)), twdAmount: f.twdAmount });
  const rate = draft.manualFxRate ?? rateDraft?.rate ?? inferredRate;
  const invalidRate = draft.manualFxRate != null && (!Number.isFinite(draft.manualFxRate) || draft.manualFxRate <= 0);
  const rateDiffers = draft.twdAmount != null && draft.manualFxRate != null && !invalidRate && inferredRate != null &&
    Math.abs(draft.manualFxRate - inferredRate) > Math.max(Math.abs(inferredRate), Math.abs(draft.manualFxRate)) * 1e-10;
  const proposedAmount = rateProposal ? estimateTwdAmount(formTotal(f), rateProposal.rate) : null;
  const entryCurrencies = [...COMMON_CURRENCIES, ...currencies, f.origCurrency, f.currency];
  const advanceTwdAmount = paidByMode && currency !== 'TWD' ? advancePaymentAmount(formTotal(f), currency, 'TWD', f.agreedRate ?? null) : null;
  const fundingRows = f.payments ?? [];
  const fundingAmount = f.origCurrency && (from?.currency ?? 'TWD') === 'TWD' ? f.twdAmount : Math.abs(formTotal(f));
  const linkedRewards = txn ? snap.txns.filter((x) => x.rewardFor === txn.id) : [];
  const rewardSource = f.rewardFor ? snap.txns.find((x) => x.id === f.rewardFor) : null;
  const rebateCategory = snap.categories.find((c) => c.kind === '收入' && !c.archived && /(?:^| \/ )回饋收入 \/ 消費回饋$/.test(c.path));
  const switchEntry = (entry: Editing) => {
    if (JSON.stringify(f) !== initialForm && !window.confirm('這筆修改還沒儲存，確定要切換交易嗎？')) return;
    onEdit?.(entry);
  };
  const to = snap.accounts.find((a) => a.name === f.toAccount);
  const { backfillPreview, missingCategory } = (() => {
    try {
      const input = formToTxn(paidByMode ? f : { ...f, paidBy: null });
      return { backfillPreview: backfillBudgetNames(snap, input), missingCategory: txnMissingCategory(input) };
    } catch {
      return { backfillPreview: [], missingCategory: false };
    }
  })();

  return (
    <section className="editor">
      <h2>
        <span>{txn ? '修改' : '記一筆'}{MODE_TITLE[f.mode] ? `：${MODE_TITLE[f.mode]}` : ''}</span>
        <button className="link" onClick={onClose} aria-label="關閉">
          <Icon name="x" />
        </button>
      </h2>

      {editing.recurring && <p className="hint">固定收支 · {editing.recurring.name} · 原訂到期日 {editing.recurring.dueDate}</p>}

      {!hideModeSwitch && !txn && ENTRY_MODES.includes(f.mode as (typeof ENTRY_MODES)[number]) && (
        <div className="seg modes">
          {ENTRY_MODES.map((m) => (
            <button key={m} className={f.mode === m ? 'active' : ''} onClick={() => switchMode(m)}>
              {m}
            </button>
          ))}
        </div>
      )}

      {/* 2026-11-19 改版：最上面用大字顯示總額 */}
      {(f.mode === '支出' || f.mode === '收入') && (
        <div className="total-head">
          <div className="sum-label">
            {f.mode === '收入'
              ? f.counterCats.length
                ? '帳戶實際入帳'
                : '收到'
              : paidByMode
                ? `${f.paidBy ?? '朋友'} 幫我付（我的部分）`
                : f.counterCats.length
                  ? '帳戶實際支出'
                  : '我付了'}
          </div>
          <div className={`total-big num${f.mode === '收入' ? ' in' : ''}`}>{fmtMoney(formTotal(f), currency)}</div>
          {!paidByMode && f.counterCats.length > 0 && (
            <div className="hint">
              {f.mode === '支出' ? (f.shares.length ? '支出／人物' : '支出') : f.shares.length ? '收入／人物' : '收入'}{' '}
              {fmtMoney(f.cats.reduce((n, c) => n + (c.amount ?? 0), 0) + f.shares.reduce((n, s) => n + (s.amount ?? 0), 0), currency)} −{' '}
              {f.mode === '支出' ? '折抵／收入' : '扣除／支出'}{' '}
              {fmtMoney(f.counterCats.reduce((n, c) => n + (c.amount ?? 0), 0), currency)}
            </div>
          )}
        </div>
      )}

      {!editable ? (
        <div className="subbox">
          {txn?.voucherGenerated ? <p>{txn.note}・{fmtMoney(txn.amount, currency)}。這筆記帳依票券紀錄自動計算，請從票券管理修改原交易。</p> : <p>這筆的明細比較特別，APP 還不能直接修改，請到試算表修改；也可以刪除。</p>}
          <ul className="small">
            {txn?.lines.map((l) => (
              <li key={l.id}>
                {l.kind} {fmtMoney(l.amount, currency)} {l.category ?? l.person ?? ''}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <>
          {/* （2026-11-23 使用者決定：新增與編輯都可用週日期列改成未來日期，儲存後才生效。） */}
          <WeekDateStrip selected={toDateKey(f.time)} setDate={setEntryDate} />
          <div className="entry-when">
            <label className="field">{installOn && canInstall ? '第一期日期' : '記帳日期'}
              <input type="date" value={toDateKey(f.time)} onChange={(event) => setEntryDate(event.target.value)} />
            </label>
            <TimeField allowEmpty value={f.dateOnly ? '' : toHHmm(f.time)} onChange={(value) => {
              const date = toDateKey(f.time);
              if (!value) return set({ time: startOfDay(date), dateOnly: true });
              const [hour, minute] = value.split(':').map(Number);
              const next = new Date(startOfDay(date));
              next.setHours(hour, minute, 0, 0);
              set({ time: next.getTime(), dateOnly: false });
            }} label="時間（選填，24 小時制）" />
          </div>

          {(f.mode === '支出' || f.mode === '收入') && !paidByMode && (
            <>
              <CurrencySelect value={entryCurrency} currencies={entryCurrencies}
                isOptionDisabled={(code) => code === 'TWD' && !!from && from.currency !== 'TWD'} onChange={(code) => {
                  resetRate();
                  set({ origCurrency: code === 'TWD' ? null : code, twdAmount: null, twdStatus: null, manualFxRate: null });
                }} />
              {foreignCurrency && (
                <div className="subbox">
                  <label className="field">匯率（1 {foreignCurrency} 等於多少台幣）
                    <input inputMode="decimal" value={rateText ?? (rate != null && Number.isFinite(rate) ? String(rate) : '')}
                      placeholder="例如 0.21" onChange={(event) => {
                        const text = event.currentTarget.value;
                        clearLookup();
                        setRateDraft(null);
                        setRateText(text);
                        set({ origCurrency: foreignCurrency, manualFxRate: parseAmount(text) });
                      }} />
                    {invalidRate && <small className="field-help warn">匯率請填大於 0 的數字。</small>}
                    {rateDiffers && <small className="field-help">與{actualAmount ? '實際' : '目前的'}台幣金額不一致，依金額推算的匯率為 {inferredRate!.toLocaleString('zh-TW', { maximumSignificantDigits: 12 })}。</small>}
                  </label>
                  <div className="row wrap">
                    <button type="button" disabled={entryDate > today || !!historyDate} onClick={() => {
                      clearLookup();
                      setHistoryDate(entryDate);
                    }}>使用交易日匯率</button>
                    {lookupBusy && <span className="hint" role="status">查詢匯率中⋯</span>}
                  </div>
                  {entryDate > today && <p className="hint">未來日期還沒有交易日匯率。</p>}
                  {rateMessage && <p className="hint" role="status">{rateMessage}</p>}
                  {rateDraft?.date && <p className="hint">參考報價日期 {rateDraft.date} · <a href="https://frankfurter.dev/" target="_blank" rel="noreferrer">Frankfurter</a></p>}
                  {draft.twdAmount == null && estimateRate != null && estimateRate > 0 && formTotal(f) !== 0 && twdEstimate == null && <p className="hint">換算結果無法存成台幣正整數，可以手動填寫金額。</p>}
                  {rateProposal && (
                    <div className="subbox">
                      <p className="hint">參考報價日期 {rateProposal.date}，匯率 {rateProposal.rate}。{proposedAmount == null ? '目前無法換算成台幣正整數。' : `套用後將使用預估 ${fmtMoney(proposedAmount)}，取代目前的實際金額。`}</p>
                      <div className="row wrap">
                        <button type="button" disabled={proposedAmount == null} onClick={() => useEstimate(rateProposal.rate, rateProposal.date)}>改用預估金額</button>
                        <button type="button" className="link" onClick={clearLookup}>保留實際金額</button>
                      </div>
                    </div>
                  )}
                  <label className="field">
                    台幣金額
                    <AmountInput value={f.twdAmount ?? null} onChange={(twdAmount) => {
                      clearLookup();
                      setRateDraft(null);
                      set({ origCurrency: twdAmount == null ? draft.origCurrency : foreignCurrency, twdAmount, twdStatus: twdAmount == null ? 'pending' : f.twdStatus === 'final' ? 'final' : 'estimated' });
                    }} placeholder="可先留空" />
                  </label>
                  {f.twdAmount != null ? (
                    <label className="field">
                      台幣金額狀態
                      <select value={f.twdStatus === 'final' ? 'final' : 'estimated'} onChange={(e) => {
                        clearLookup();
                        setRateDraft(null);
                        set({ origCurrency: foreignCurrency, twdAmount: f.twdAmount, twdStatus: e.target.value === 'final' ? 'final' : 'estimated' });
                      }}>
                        <option value="estimated">預估金額</option>
                        <option value="final">實際金額</option>
                      </select>
                    </label>
                  ) : <p className="hint">台幣尚未換算，確認金額後可回來補填。</p>}
                </div>
              )}
              {splitPayment ? (
                <div className="subbox">
                  <div className="field">{f.mode === '支出' ? '付款明細' : '收款明細'}</div>
                  {fundingRows.map((row, i) => (
                    <div className="row funding-line" key={i}>
                      <AccountSelect ariaLabel={`${f.mode === '支出' ? '付款' : '收款'}帳戶 ${i + 1}`} snap={snap} value={row.account} onChange={(account) => setFunding(i === 0 ? account : firstAccount, { payments: fundingRows.map((x, j) => i === j ? { ...x, account } : x) })} />
                      <AmountInput value={row.amount} onChange={(amount) => set({ payments: fundingRows.map((x, j) => i === j ? { ...x, amount } : x) })} />
                      {fundingRows.length > 2 && <button type="button" className="x-btn" aria-label="移除付款方式" onClick={() => setFunding(i === 0 ? fundingRows[1].account : firstAccount, { payments: fundingRows.filter((_, j) => i !== j) })}>✕</button>}
                    </div>
                  ))}
                  <p className="hint">{fundingAmount == null ? '請先填台幣金額' : `合計 ${fmtMoney(fundingRows.reduce((sum, x) => sum + (x.amount ?? 0), 0), from?.currency)} ／ 應為 ${fmtMoney(fundingAmount, from?.currency)}`}</p>
                  <div className="row wrap">
                    <button type="button" className="chip-add" onClick={() => set({ payments: [...fundingRows, { account: null, amount: null }] })}>＋ 帳戶</button>
                    <button type="button" className="link" onClick={() => { setSplitPayment(false); set({ account: firstAccount, payments: [] }); }}>改用單一帳戶</button>
                  </div>
                </div>
              ) : (
                <button type="button" className="chip-add" onClick={() => { setSplitPayment(true); set({ payments: [{ account: f.account, amount: null }, { account: null, amount: null }] }); }}>
                  ＋ {f.mode === '支出' ? '多種付款方式' : '多個收款帳戶'}
                </button>
              )}
            </>
          )}

          {f.mode === '支出' && (
            <>
              {!splitPayment && <AccountSelect
                  label="付款"
                  snap={snap}
                  value={paidByMode ? PAID_BY : f.account}
                  onChange={(v) => {
                    if (v === PAID_BY) {
                      clearLookup();
                      setPaidByMode(true);
                      set({ account: null, shares: [] });
                    } else {
                      setPaidByMode(false);
                      setFunding(v, { account: v, paidBy: null, personLineId: undefined, currency: null, agreedRate: null });
                    }
                  }}
                  extraChoices={[{ value: PAID_BY, label: '朋友先幫我付⋯' }]}
                />}
              {paidByMode && (
                <>
                  <PersonSelect label="誰先付" people={snap.people} frequent={frequentPeople} value={f.paidBy} onChange={(v) => set({ paidBy: v })} onAdd={addPerson} busy={api.busy} />
                  <CurrencySelect value={f.currency ?? 'TWD'} currencies={entryCurrencies}
                    onChange={(code) => set({ currency: code === 'TWD' ? null : code, agreedRate: null })} />
                </>
              )}
              {paidByMode && currency !== 'TWD' && (settledLink ? <p className="hint">已結清{settledLink.settlement.rate == null ? '' : `・約定匯率 ${settledLink.settlement.rate}`}</p> : <>
                <RateInput label={`約定匯率（選填，1 ${currency} 等於多少台幣）`} value={f.agreedRate ?? null} onChange={(agreedRate) => set({ agreedRate })} />
                {advanceTwdAmount != null && <p className="hint">換算後 {fmtMoney(advanceTwdAmount, 'TWD')}</p>}
              </>)}
              {storePicker('支出')}
              {catRows('支出')}

              {!paidByMode && counterCatRows('收入')}

              {!paidByMode && shareRows('支出')}

              {(f.shares.length > 0 || paidByMode) && (
                <div className="subbox">
                  <div className="row wrap">
                    <span className="small muted">總額</span>
                    <AmountInput value={splitTotal} onChange={setSplitTotal} placeholder="整筆多少" />
                    {paidByMode && (
                      <>
                        <span className="small muted">幾人</span>
                        <input
                          className="narrow"
                          type="number"
                          min={2}
                          value={splitN}
                          onChange={(e) => setSplitN(Math.max(2, Number(e.target.value) || 2))}
                        />
                      </>
                    )}
                    <button onClick={evenSplit}>平分</button>
                  </div>
                  <p className="hint">除不盡的零頭由付錢的人負擔；平分後每個人的金額還可以再改。</p>
                </div>
              )}
              {(canInstall || installOn) && (
                <div className="subbox">
                  <label className="check">
                    <input type="checkbox" checked={installOn} onChange={(e) => setInstallOn(e.target.checked)} />
                    分期付款
                  </label>
                  {installOn && (
                    <>
                      {txn && <p className="field-help">第一期日期：{entryDate}（可在上方修改）。原交易會更新為第 1 期，後續期別依第一期日期推算。</p>}
                      {!canInstall && <p className="hint warn">{installmentIssue ?? '請選單一帳戶支出，或取消分期付款。'}</p>}
                      <div className="row">
                        <input
                          className="narrow"
                          type="number"
                          min={2}
                          max={60}
                          value={installN}
                          onChange={(e) => setInstallN(Math.max(2, Math.min(60, Number(e.target.value) || 2)))}
                        />
                        <span className="small">期</span>
                        {formTotal(f) > 0 && (
                          <span className="hint">
                            每期約 {fmtMoney(Math.floor(formTotal(f) / installN), currency)}（零頭在第 1 期）
                          </span>
                        )}
                      </div>
                      <p className="field-help">會記成 {installN} 筆，每個月同一天一筆（備註「1/{installN} 期」⋯⋯），每一期算在那個月的預算。</p>
                    </>
                  )}
                </div>
              )}
              {txn && !installOn && installmentIssue && <small className="field-help">{installmentIssue}</small>}
              {feeCard && existingFee && (
                <div className="subbox">
                  <p className="small">已記國外交易手續費 {fmtMoney(existingFee.amount ?? 0, feeCard.currency)}</p>
                  {feeChanged && (
                    <p className="hint warn">
                      金額改了，請另行確認手續費金額{feeBase != null && `（照費率約 ${fmtMoney(estimateFee(Math.max(0, feeBase), feeCard.fxFeeRate ?? null), feeCard.currency)}）`}。
                    </p>
                  )}
                </div>
              )}
              {feeCard && !existingFee && (
                <div className="subbox">
                  <label className="check">
                    <input type="checkbox" checked={feeOn} onChange={(e) => setFeeOnState(e.target.checked)} />
                    {txn ? '＋補記' : '＋'}國外交易手續費（{feeCard.fxFeeRate ?? 1.5}%）
                  </label>
                  {feeOn && (
                    <div className="row">
                      <AmountInput value={feeAmount} onChange={(n) => setFeeEdit(n)} />
                      <span className="hint">另外記一筆，分類記在「…／國外交易手續費」，預算、標籤跟著這筆；店家記 {feeCard.org ?? '發卡銀行'}。對帳時可改成帳單金額。</span>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {f.mode === '收入' && (
            <>
              {!splitPayment && <AccountSelect label="存入帳戶" snap={snap} value={f.account} onChange={(v) => setFunding(v, { account: v })} />}
              {storePicker('收入')}
              {catRows('收入')}
              {counterCatRows('支出')}
              {shareRows('收入')}
            </>
          )}

          {f.mode === '轉帳' && (
            <>
              <AccountSelect label="從" snap={snap} value={f.account} onChange={(v) => set({ account: v })} placeholder="轉出帳戶" />
              <div className="subbox">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={multiCard}
                    onChange={(e) => {
                      const on = e.target.checked;
                      setMultiCard(on);
                      set(on ? { toAccount: null, toAmount: null, statement: null } : { cardPaymentOrg: null, cardPayments: [] });
                    }}
                  />
                  同一筆扣款繳多張卡／多個帳單
                </label>
              </div>
              {multiCard ? (
                <MultiCardPayment snap={snap} form={f} current={txn ?? null} onChange={set} />
              ) : (
                <>
                  <AccountSelect label="到" snap={snap} value={f.toAccount} onChange={(v) => set({ toAccount: v })} placeholder="轉入帳戶" />
                  <label className="field">
                    金額{from ? `（${from.currency}）` : ''}
                    <AmountInput value={f.amount} onChange={(n) => set({ amount: n })} />
                  </label>
                  {from && to && (from.currency !== to.currency || isVoucherAccount(from) || isVoucherAccount(to)) && (
                    <label className="field">
                      轉入帳戶收到多少（{to.currency}）
                      <AmountInput value={f.toAmount ?? (from.currency === to.currency ? f.amount : null)} onChange={(n) => set({ toAmount: n })} />
                      {from.currency !== to.currency && f.amount && f.toAmount ? (
                        <span className="field-help">
                          匯率：1 {to.currency === 'TWD' ? from.currency : to.currency} ≈{' '}
                          {to.currency === 'TWD' ? (f.toAmount / f.amount).toFixed(4) : (f.amount / f.toAmount).toFixed(5)}{' '}
                          {to.currency === 'TWD' ? 'TWD' : from.currency}
                        </span>
                      ) : null}
                    </label>
                  )}
                  {to?.type === '信用卡' && <PayStatement snap={snap} card={to.name} value={f.statement} isNew={!txn} onChange={(v) => set({ statement: v })} />}
                </>
              )}
              <p className="hint">提款、繳卡費、加值悠遊卡、換外幣、開定存都用轉帳（不算收支）。</p>
            </>
          )}

          {(f.mode === '還款' || f.mode === '不用還了') && (
            <>
              <div className="seg modes">
                {(['他還我', '我還他'] as const).map((s) => (
                  <button key={s} className={actualSide === s ? 'active' : ''} disabled={!!debtQuote?.expected}
                    onClick={() => { if (f.sub !== s) set({ sub: s, settles: [], ...(settlements.length ? { amount: null } : {}) }); }}>
                    {f.mode === '不用還了' ? (s === '他還我' ? '他欠我的不收了' : '我欠他的不用還了') : s}
                  </button>
                ))}
              </div>
              <PersonSelect label="誰" people={snap.people} frequent={frequentPeople} value={f.person}
                onChange={(v) => set({ person: v, settles: [], debtDraft: undefined, ...(settlements.length || debtDraft.selected.length ? { amount: null } : {}) })} onAdd={addPerson} busy={api.busy} />
              {!settlements.length && !debtDraft.selected.length && balanceHint()}
              {f.mode !== '不用還了' ? (
                <AccountSelect label={actualSide === '我還他' ? '從哪個帳戶出' : '存入哪個帳戶'} snap={snap} value={f.account} onChange={(v) => {
                    if (settlements.length) return updateSettlements(settlements, v);
                    const nextCurrency = snap.accounts.find((a) => a.name === v)?.currency ?? debtDraft.currency ?? 'TWD';
                    if (nextCurrency === repaymentCurrency || !debtDraft.selected.length) return set({ account: v });
                    set({ account: v, amount: null, debtDraft: { ...debtDraft, difference: null, differenceCategory: null,
                      selected: debtDraft.selected.map(({ line }) => ({ line, rate: null })) } });
                  }} />
              ) : (
                <>
                  <label className="field">
                    {f.sub === '我還他' ? '算成哪一種收入' : '算成哪一種支出'}
                    <CategoryPicker
                      api={api}
                      snap={snap}
                      kind={f.sub === '我還他' ? '收入' : '支出'}
                      value={f.cats[0]?.category ?? null}
                      onChange={(v) => set({ cats: [withBudget({ id: f.cats[0]?.id, category: v, amount: null })] })}
                    />
                  </label>
                  <CurrencySelect value={f.currency ?? 'TWD'} currencies={currencies}
                    onChange={(code) => set({ currency: code === 'TWD' ? null : code })} />
                </>
              )}
              {!!advances.length && <AdvanceRepayment key={f.person} advances={advances} selections={settlements} currency={repaymentCurrency} onChange={updateSettlements} />}
              {f.mode === '還款' && !legacyRepayment && f.person && <>
                {!f.account && debts.length > 0 && <CurrencySelect label="抵銷換算幣別" value={repaymentCurrency} currencies={currencies}
                  onChange={(code) => set({ amount: null, debtDraft: { ...debtDraft, currency: code, difference: null, differenceCategory: null,
                    selected: debtDraft.selected.map(({ line }) => ({ line, rate: null })) } })} />}
                {debts.length > 0 || txn?.debtRepayment
                  ? <DebtRepayment snap={snap} form={f} debts={debts} currency={repaymentCurrency} editing={txn?.id}
                      onChange={(next) => set({ debtDraft: next, ...(next.selected.length && !debtDraft.selected.length ? { amount: null } : {}) })} />
                  : <p className="hint">目前沒有可選的個別欠款。這筆還款只會記錄總額。</p>}
              </>}
              <label className="field">
                {debtDraft.selected.length ? '實際收付金額' : settlements.length ? '實付金額' : '金額'}
                <AmountInput value={f.amount} placeholder={debtQuote ? String(debtQuote.expected) : undefined} onChange={(n) => set({ amount: n, ...(f.debtDraft ? { debtDraft: { ...f.debtDraft, differenceCategory: null } } : {}) })} />
              </label>
            </>
          )}

          {backfillPreview.length > 0 && (
            <div className="msg info">
              補登日期早於「{backfillPreview.join('、')}」最新的預算期初；儲存後只會重算舊月份，不會改動已整理的新預算。
            </div>
          )}

          {(txn?.statementText || editing.form.statementText) && (
            <label className="field">
              帳單名稱
              <input value={f.statementText ?? ''} onChange={(e) => set({ statementText: e.target.value })} />
            </label>
          )}
          <VoucherFields snap={snap} form={f} txn={txn ?? undefined} onChange={(vouchers) => set({ vouchers })} />
          <label className="field">
            備註
            <input value={f.note ?? ''} onChange={(e) => set({ note: e.target.value })} />
          </label>
          {noteChips.length > 0 && (
            <div className="chips note-chips">
              <span className="chips-label">常用</span>
              {noteChips.map((x) => (
                <button type="button" key={x} className="chip" onClick={() => set({ note: f.note?.trim() ? `${f.note.trim()}、${x}` : x })}>
                  {x}
                </button>
              ))}
            </div>
          )}
          {canLinkEvent && <EventField calendar={calendar} date={entryDate} value={f.calendarEventId ?? null} onChange={chooseEvent} />}
          <TagPicker tags={snap.sharedTags} selected={f.tagIds} busy={api.busy} onChange={(tagIds) => { setAutoTags((old) => old && old.filter((id) => tagIds.includes(id))); set({ tagIds }); }} onAdd={(name) => api.run((store) => store.addTag(name))} />
          {f.rewardFor && <p className="hint">回饋來源 {rewardSource && onEdit ? <button type="button" className="link" onClick={() => switchEntry({ form: txnToForm(rewardSource), txn: rewardSource })}>{rewardSource.date}・{txnTitle(rewardSource)}{rewardSource.store ? `・${rewardSource.store}` : ''}</button> : '原消費已移除'}</p>}
          {txn && onEdit && txn.lines.some((l) => l.kind === '支出' && l.amount > 0) && (
            <div className="subbox">
              {linkedRewards.length > 0 && <div className="field">已記回饋</div>}
              {linkedRewards.map((reward) => <button type="button" className="link" key={reward.id} onClick={() => switchEntry({ form: txnToForm(reward), txn: reward })}>
                {reward.date}・{reward.account}・{fmtMoney(reward.amount ?? 0, txnCurrency(reward, snap.accounts))}
              </button>)}
              <button type="button" className="chip-add" onClick={() => switchEntry({ form: {
                ...emptyForm('收入'), rewardFor: txn.id, store: txn.store, branch: txn.branch,
                cats: [{ category: rebateCategory?.path ?? null, amount: null }],
              } })}>＋ 記回饋收入</button>
            </div>
          )}
        </>
      )}

      {problems.length > 0 && (
        <ul className="problems">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}

      <div className="sticky-form-actions">
        {/* 2026-12-17 使用者決定：尚未選分類只提醒，仍可儲存。 */}
        {editable && missingCategory && <p className="hint warn category-save-hint" role="status">尚未選分類，之後可在記帳頁補上</p>}
        {editable && (
          <button className="primary" onClick={save} disabled={api.busy}>
            {debtQuote?.expected === 0 && (f.amount == null || f.amount === 0) ? '確認抵銷' : '儲存'}
          </button>
        )}
        <button onClick={onClose}>取消</button>
        <span className="spacer" />
        {txn && !txn.voucherGenerated && onCopy && (
          <button onClick={onCopy} disabled={api.busy}>
            複製一筆
          </button>
        )}
        {txn && !txn.voucherGenerated && (
          <button className="danger" onClick={remove} disabled={api.busy}>
            刪除
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * 一筆銀行扣款分配到同一家發卡機構的多張卡／多期帳單。
 * 2026-11-21 使用者決定：預設帶尚未繳的金額，仍可改成部分繳款；同一期之後也能再繳。
 */
function MultiCardPayment({
  snap,
  form,
  current,
  onChange,
}: {
  snap: MoneySnapshot;
  form: EntryForm;
  current: Txn | null;
  onChange: (patch: Partial<EntryForm>) => void;
}) {
  const cards = snap.accounts.filter((a) => a.type === '信用卡' && (!a.archived || form.cardPayments.some((x) => x.account === a.name)));
  const orgs = [...new Set(cards.map((a) => a.org).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
  const orgCards = cards.filter((a) => a.org === form.cardPaymentOrg);
  const selectedIds = new Set(form.cardPayments.map((x) => x.statement).filter(Boolean));
  const otherTxns = current ? snap.txns.filter((t) => t.id !== current.id) : snap.txns;
  const options = orgCards
    .flatMap((card) =>
      snap.statements
        .filter((s) => s.account === card.name && (selectedIds.has(s.id) ||
          (s.amountDue != null && s.amountDue < 0 ? (statementPaymentRemaining(s, otherTxns) ?? 0) < 0 :
            !isStatementPaid(s, otherTxns))))
        .map((statement) => ({ card, statement })),
    )
    .sort((a, b) => a.statement.closeDate.localeCompare(b.statement.closeDate) || a.card.name.localeCompare(b.card.name, 'zh-Hant'));
  const sourceCurrency = snap.accounts.find((a) => a.name === form.account)?.currency ?? 'TWD';

  const toggle = (account: string, statement: string, checked: boolean) => {
    if (!checked) return onChange({ cardPayments: form.cardPayments.filter((x) => x.statement !== statement) });
    const stmt = snap.statements.find((s) => s.id === statement)!;
    const remaining = statementPaymentRemaining(stmt, otherTxns);
    onChange({ cardPayments: [...form.cardPayments, { account, statement, amount: remaining || null }] });
  };

  return (
    <div className="subbox">
      <label className="field">
        發卡機構
        <select
          value={form.cardPaymentOrg ?? ''}
          onChange={(e) => onChange({ cardPaymentOrg: e.target.value || null, cardPayments: [] })}
        >
          <option value="">請選擇</option>
          {orgs.map((org) => (
            <option key={org}>{org}</option>
          ))}
        </select>
      </label>
      {form.cardPaymentOrg && !options.length && <p className="hint">這家機構目前沒有未繳或可抵扣的帳單。若帳單尚未建立，請先到信用卡帳戶的「帳單對帳」新增。</p>}
      {options.map(({ card, statement }) => {
        const payment = form.cardPayments.find((x) => x.statement === statement.id);
        const remaining = statementPaymentRemaining(statement, otherTxns);
        const credit = (statement.amountDue ?? 0) < 0;
        const label = card.last4 ? `${card.name}（${card.last4}）` : card.name;
        return (
          <div className="card-payment-row" key={statement.id}>
            <label className="check card-payment-check">
              <input type="checkbox" checked={!!payment} onChange={(e) => toggle(card.name, statement.id, e.target.checked)} />
              <span>
                <strong>{label}</strong>
                <span className="small muted">{statement.closeDate.replace(/-/g, '/')} 結帳</span>
              </span>
            </label>
            <div className="small muted">
              {remaining == null ? '尚未填應繳金額' : `${credit ? '可抵扣' : '尚未繳'} ${fmtMoney(remaining, card.currency)}`}
              {statement.dueDate ? `・${statement.dueDate.slice(5).replace('-', '/')} 前` : ''}
            </div>
            {payment && (
              <label className="field card-payment-amount">
                {credit ? '這次抵扣' : '這次分配'}
                <div className="row">
                  <AmountInput
                    signed={credit}
                    value={payment.amount}
                    onChange={(amount) => onChange({ cardPayments: form.cardPayments.map((x) => (x.statement === statement.id ? { ...x, amount } : x)) })}
                  />
                </div>
              </label>
            )}
          </div>
        );
      })}
      {form.cardPayments.length > 0 && (
        <div className="total-head card-payment-total">
          <div className="sum-label">銀行實際扣款</div>
          <div className="total-big num">{fmtMoney(cardPaymentTotal(form), sourceCurrency)}</div>
          <div className="hint">等於上面各帳單的分配加總</div>
        </div>
      )}
      <p className="hint">列出同一家機構尚未繳清及可抵扣的負數帳單；若銀行是合併帳單，只勾合併後的那一期即可。</p>
    </div>
  );
}

/**
 * 繳卡費：繳哪一期（2026-11-18 確認：預設最早沒繳的）。
 * 新增時自動選最早沒繳的那一期；修改時照原本的。
 */
function PayStatement({ snap, card, value, isNew, onChange }: { snap: MoneySnapshot; card: string; value: string | null | undefined; isNew: boolean; onChange: (v: string | null) => void }) {
  const unpaid = unpaidStatements(snap, card);
  const all = snap.statements.filter((s) => s.account === card);
  const cur = snap.accounts.find((a) => a.name === card)?.currency ?? 'TWD';
  useEffect(() => {
    // 新增時（或換了另一張卡）：預設最早沒繳的那一期
    if (isNew && (value === undefined || (value && !all.some((s) => s.id === value)))) onChange(unpaid[0]?.id ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card]);
  if (!all.length) return null;
  const list = all.filter((s) => unpaid.includes(s) || s.id === value);
  return (
    <label className="field">
      繳哪一期
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">不指定</option>
        {list.map((s) => (
          <option key={s.id} value={s.id}>
            {s.closeDate.replace(/-/g, '/')} 結帳
            {s.amountDue != null ? `・應繳 ${fmtMoney(s.amountDue, cur)}` : ''}
            {s.dueDate ? `・${s.dueDate.slice(5).replace('-', '/')} 前` : ''}
            {unpaid.includes(s) ? '' : '（已繳清）'}
          </option>
        ))}
      </select>
    </label>
  );
}

/** 一行明細的備註＋這個分類的常用文字（點輸入框時才出現，點了加在後面） */
function LineNote({ snap, category, value, onChange }: { snap: MoneySnapshot; category: string | null; value: string | null; onChange: (v: string | null) => void }) {
  const [focus, setFocus] = useState(false);
  const all = useMemo(() => noteSuggestions(snap.txns, category ? [category] : []), [snap.txns, category]);
  const chips = all.filter((x) => !(value ?? '').split('、').map((y) => y.trim()).includes(x));
  return (
    <div className="line-note">
      <input value={value ?? ''} placeholder="這一行的備註" onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} onChange={(e) => onChange(e.target.value || null)} />
      {focus && chips.length > 0 && (
        <div className="chips">
          {chips.map((x) => (
            <button
              type="button"
              key={x}
              className="chip"
              // 按下時不要讓輸入框失去焦點（常用文字才不會先消失）
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onChange(value?.trim() ? `${value.trim()}、${x}` : x)}
            >
              {x}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
