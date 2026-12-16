import type { DebtRepaymentDraft, EntryForm, MoneySnapshot, OpenDebt } from '@life/db';
import { agreedDebtRate, debtDisplay, fmtMoney, repaymentInput, repaymentQuote, roundMoney } from '@life/db';
import { RateInput } from './AdvanceRepayment';

export function DebtRepayment({ snap, form, debts, currency, editing, onChange }: {
  snap: MoneySnapshot;
  form: EntryForm;
  debts: OpenDebt[];
  currency: string;
  editing?: string;
  onChange: (draft: DebtRepaymentDraft) => void;
}) {
  const draft = form.debtDraft ?? { selected: [] };
  const chosen = new Map(draft.selected.map((item) => [item.line, item]));
  let quote;
  let quoteError;
  if (chosen.size) {
    try { quote = repaymentQuote(debts, draft.selected, currency); }
    catch (error) { quoteError = error instanceof Error ? error.message : String(error); }
  }
  const difference = quote ? roundMoney((form.amount ?? quote.expected) - quote.expected, currency) : 0;
  const giftKind = (difference > 0) === (quote?.side === '我還他') ? '支出' : '收入';
  const giftChoices = snap.categories.filter((category) => category.kind === giftKind && !category.archived);
  const defaultGiftId = giftKind === '收入' ? snap.settings.giftIncomeCategoryId : snap.settings.giftExpenseCategoryId;
  const giftCategory = draft.differenceCategory ?? giftChoices.find((category) => category.id === defaultGiftId)?.path ?? '';
  let input;
  if (quote) {
    try { input = repaymentInput({ ...form, debtDraft: { ...draft, differenceCategory: giftCategory } }, snap, editing); }
    catch { /* 未填完的欄位由表單與儲存檢查提示。 */ }
  }
  return <fieldset className="subbox">
    <legend>勾選要結清的欠款</legend>
    <label className="check">
      <input type="checkbox" checked={!!draft.totalOnly} onChange={(event) => onChange({ ...draft, selected: [], totalOnly: event.target.checked })} />
      只記還款總額（原欠款尚未補登時使用）
    </label>
    {!draft.totalOnly && <>
      {(['他欠我', '我欠他'] as const).map((side) => {
        const group = debts.filter(({ line }) => line.kind === side);
        return group.length > 0 && <div key={side}>
          <h4>{side}</h4>
          {group.map((debt) => {
            const key = debt.line.id;
            const selected = chosen.get(key);
            const savedRate = agreedDebtRate(debt, currency);
            const rate = selected?.rate ?? savedRate;
            const update = (values: Partial<NonNullable<typeof selected>>) =>
              onChange({ ...draft, selected: draft.selected.map((item) => item.line === key ? { ...item, ...values } : item) });
            return <div key={key}>
              <label className="check">
                <input type="checkbox" checked={!!selected} onChange={(event) => onChange({ ...draft, selected: event.target.checked
                  ? [...draft.selected, { line: key, rate: null }] : draft.selected.filter((item) => item.line !== key) })} />
                {debt.txn.date}・{debtDisplay(debt)}・剩餘 {fmtMoney(debt.remaining, debt.currency)}
              </label>
              {selected && currency !== debt.currency && <>
                <RateInput value={rate} label={`約定匯率（1 ${debt.currency} = ? ${currency}）`}
                  onChange={(value) => update({ rate: value, updateRate: false })} />
                {savedRate != null && rate != null && rate !== savedRate && <label className="field">
                  匯率使用範圍
                  <select value={selected.updateRate ? 'original' : 'once'} onChange={(event) => update({ updateRate: event.target.value === 'original' })}>
                    <option value="once">只用於這次還款</option>
                    <option value="original">也更新原欠款的約定匯率</option>
                  </select>
                </label>}
              </>}
            </div>;
          })}
        </div>;
      })}
      {quoteError && <p className="hint">{quoteError}</p>}
      {quote && <p>{quote.offset > 0 && <>相抵 {fmtMoney(quote.offset, currency)}・</>}
        {quote.expected === 0 ? '雙方抵銷，無須收付' : `${quote.side} ${fmtMoney(quote.expected, currency)}`}</p>}
      {difference !== 0 && <div>
        <label className="field">差額 {fmtMoney(Math.abs(difference), currency)} 的處理方式
          <select value={draft.difference ?? ''} onChange={(event) => {
            const value = event.target.value;
            onChange({ ...draft, difference: value === 'debt' || value === 'gift' ? value : null, differenceCategory: null });
          }}>
            <option value="">選擇處理方式</option>
            <option value="debt">繼續累積借貸</option>
            <option value="gift">算成人情帳並結清</option>
          </select>
        </label>
        {draft.difference === 'gift' && <label className="field">人情{giftKind}分類
          <select value={giftCategory} onChange={(event) => onChange({ ...draft, differenceCategory: event.target.value })}>
            <option value="">選擇分類</option>
            {giftChoices.map((item) => <option key={item.id} value={item.path}>{item.path.replaceAll(' / ', '／')}</option>)}
          </select>
        </label>}
      </div>}
      {input?.debtRepayment && <ul>
        {input.debtRepayment.allocations.map((item) => {
          const debt = debts.find(({ line }) => line.id === item.line)!;
          return <li key={item.line}>{debt.txn.date} {debtDisplay(debt)}・抵銷 {fmtMoney(item.offset, currency)}
            ・實收付 {fmtMoney(item.cash, currency)}{item.waived ? `・人情 ${fmtMoney(item.waived, currency)}` : ''}
            ・剩餘 {fmtMoney(debt.remaining - item.originalAmount, debt.currency, true, Math.max(2, (String(item.originalAmount).split('.')[1] ?? '').length))}</li>;
        })}
      </ul>}
    </>}
  </fieldset>;
}
