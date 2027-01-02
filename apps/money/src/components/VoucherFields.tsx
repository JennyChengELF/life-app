import { fmtMoney, formToTxn, newId, relevantVoucherDetails, roundMoney, startOfDay, toDateKey, voucherRequirements, vouchersBefore } from '@life/db';
import type { EntryForm, MoneySnapshot, Txn, VoucherAllocation, VoucherDetails, VoucherReceipt } from '@life/db';

export function VoucherFields({ snap, form, txn, onChange }: { snap: MoneySnapshot; form: EntryForm; txn?: Txn; onChange: (value: VoucherDetails) => void }) {
  if (form.mode === '其他') return null;
  const input = formToTxn(form);
  const requirements = voucherRequirements(input, snap.accounts);
  if (!requirements.size) return null;
  const value = relevantVoucherDetails(input, form.vouchers, snap, txn);
  const date = toDateKey(form.time);
  const vouchers = vouchersBefore(snap, form.dateOnly ? startOfDay(date) : form.time, txn);
  const setReceipts = (receipts: VoucherReceipt[]) => onChange({ ...value, receipts });
  const setAllocations = (allocations: VoucherAllocation[]) => onChange({ ...value, allocations });
  const updateReceipt = (id: string, patch: Partial<VoucherReceipt>) => setReceipts(value.receipts.map((v) => v.id === id ? { ...v, ...patch } : v));
  const updateAllocation = (id: string, patch: Partial<VoucherAllocation>) => setAllocations(value.allocations.map((v) => v.id === id ? { ...v, ...patch } : v));
  return <section className="subbox">
    <h3>票券明細</h3>
    {[...requirements].map(([accountId, required]) => {
      const account = snap.accounts.find((a) => a.id === accountId)!;
      const refund = required > 0 && form.mode === '支出';
      const incoming = (required > 0 || (required === 0 && (form.mode === '收入' || form.mode === '轉帳' && form.toAccount === account.name))) && !refund;
      const receipts = value.receipts.filter((v) => v.accountId === accountId);
      const available = vouchers.filter((v) => v.accountId === accountId && (refund ? v.balance < v.amount : v.balance > 0 && (!v.expiryDate || v.expiryDate >= date)));
      const selected = value.allocations.filter((v) => available.some((a) => a.id === v.id));
      const total = incoming ? receipts.reduce((n, v) => n + v.amount, 0) : selected.reduce((n, v) => n + Math.abs(v.amount), 0);
      const left = roundMoney(Math.abs(required) - total, account.currency);
      return <div key={accountId} className="subbox">
        <h4>{account.name} ・ {incoming ? '取得' : refund ? '退回原票券' : '使用票券'} {fmtMoney(Math.abs(required), account.currency)}</h4>
        {incoming ? <>
          {receipts.map((receipt, index) => <div key={receipt.id} className="subbox">
            <label className="field">票券名稱（選填）<input value={receipt.label} placeholder={`票券 ${index + 1}`} onChange={(e) => updateReceipt(receipt.id, { label: e.target.value })} /></label>
            <label className="field">面額<input type="number" inputMode="decimal" min="0" step="any" value={receipt.amount || ''} onChange={(e) => updateReceipt(receipt.id, { amount: Number(e.target.value) })} /></label>
            <label className="field">有效期限（選填）<input type="date" value={receipt.expiryDate ?? ''} onChange={(e) => updateReceipt(receipt.id, { expiryDate: e.target.value || null })} /></label>
            <button type="button" className="link danger-text" onClick={() => setReceipts(value.receipts.filter((v) => v.id !== receipt.id))}>移除票券</button>
          </div>)}
          <button type="button" onClick={() => setReceipts([...value.receipts, { id: newId(), label: '', accountId, amount: Math.max(0, left), expiryDate: null }])}>＋ 新增票券</button>
        </> : <>
          {!available.length && <p className="hint">目前沒有可{refund ? '退回' : '使用'}的票券。</p>}
          {available.length > 0 && !refund && <button type="button" onClick={() => {
            let remaining = Math.abs(required);
            const allocations: VoucherAllocation[] = [];
            for (const voucher of available) {
              const amount = roundMoney(Math.min(remaining, voucher.balance), account.currency);
              if (amount > 0) allocations.push({ id: voucher.id, amount, remainder: '保留' });
              remaining -= amount;
            }
            setAllocations([...value.allocations.filter((a) => !available.some((v) => v.id === a.id)), ...allocations]);
          }}>依到期日選取並分配</button>}
          {available.map((voucher) => {
            const allocation = selected.find((v) => v.id === voucher.id);
            const limit = refund ? voucher.amount - voucher.balance : voucher.balance;
            const remaining = roundMoney(voucher.balance - (allocation?.amount ?? 0), account.currency);
            return <div key={voucher.id} className="subbox">
              <label className="check"><input type="checkbox" checked={!!allocation} onChange={(e) => {
                const otherAccounts = value.allocations.filter((a) => !available.some((v) => v.id === a.id));
                if (refund) return setAllocations(e.target.checked ? [...value.allocations, { id: voucher.id, amount: -Math.min(limit, Math.max(0, left)) }] : value.allocations.filter((v) => v.id !== voucher.id));
                const picked = new Set(selected.map((a) => a.id));
                if (e.target.checked) picked.add(voucher.id); else picked.delete(voucher.id);
                let remaining = Math.abs(required);
                const next = available.filter((v) => picked.has(v.id)).map((v): VoucherAllocation => {
                  const amount = roundMoney(Math.min(remaining, v.balance), account.currency);
                  remaining -= amount;
                  return { id: v.id, amount, remainder: '保留' };
                });
                setAllocations([...otherAccounts, ...next]);
              }} />
                {voucher.label || '票券'}・{voucher.expiryDate ?? '無期限'}・餘額 {fmtMoney(voucher.balance, account.currency)}</label>
              {allocation && <>
                <label className="field">{refund ? '退回金額' : '扣款金額'}<input type="number" inputMode="decimal" min="0" max={limit} step="any" value={Math.abs(allocation.amount) || ''} onChange={(e) => {
                  const amount = Number(e.target.value) * (refund ? -1 : 1);
                  updateAllocation(voucher.id, { amount, extra: allocation.remainder === '保留' || refund ? 0 : Math.max(0, roundMoney(voucher.balance - amount, account.currency)) });
                }} /></label>
                {!refund && remaining > 0 && <>
                  <label className="field">剩餘 {fmtMoney(remaining, account.currency)}<select value={allocation.remainder ?? '保留'} onChange={(e) => {
                    const remainder = e.target.value as VoucherAllocation['remainder'];
                    updateAllocation(voucher.id, { remainder, extra: remainder === '保留' ? 0 : remaining, categoryId: snap.settings.voucherLossCategoryId });
                  }}><option>保留</option><option>轉帳</option><option>作廢</option></select></label>
                  {allocation.remainder === '轉帳' && <>
                    <label className="field">轉入帳戶<select value={allocation.destinationId ?? ''} onChange={(e) => updateAllocation(voucher.id, { destinationId: e.target.value, destinationRate: undefined })}>
                      <option value="">請選帳戶</option>{snap.accounts.filter((a) => !a.archived && a.id !== account.id).map((a) => <option key={a.id} value={a.id}>{a.name}（{a.currency}）</option>)}
                    </select></label>
                    {snap.accounts.some((a) => a.id === allocation.destinationId && a.currency !== account.currency) && <label className="field">轉入金額<input type="number" inputMode="decimal" min="0" step="any" value={allocation.destinationRate ? remaining * allocation.destinationRate : ''} onChange={(e) => updateAllocation(voucher.id, { destinationRate: Number(e.target.value) / remaining })} /></label>}
                  </>}
                </>}
              </>}
            </div>;
          })}
        </>}
        <p className={left ? 'hint warn' : 'hint'}>已分配 {fmtMoney(total, account.currency)}{left !== 0 && `，差額 ${fmtMoney(left, account.currency)}`}</p>
        {left > 0 && !incoming && !refund && <p className="hint">票券不足時，可使用分開付款，將差額分配給其他帳戶。</p>}
      </div>;
    })}
  </section>;
}
