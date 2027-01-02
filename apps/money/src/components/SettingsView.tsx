import { useState } from 'react';
import type { Account, AccountType, MoneySnapshot } from '@life/db';
import { ACCOUNT_TYPES, isMonthlyReconcileAccount, moneyReminderSettings, type MoneyReminderSettings } from '@life/db';
import type { MoneyApi } from '../useMoney';
import { AccountSelect, amountText, moneyPersonChoice, parseAmount } from './common';
import { Icon } from '@life/ui/icon';
import { AddPersonFields } from '@life/ui/people-fields';
import { OrganizationPicker } from '@life/ui/organization-picker';
import { COMMON_CURRENCIES, CurrencySelect } from '@life/ui/currency-select';

export type AccountDraft = Omit<Account, 'rowNumber' | 'id' | 'sort'>;
const blankAccount = (): AccountDraft => ({
  name: '',
  type: '現金',
  currency: 'TWD',
  org: null,
  last4: null,
  openingDate: null,
  openingBalance: null,
  closingDay: null,
  dueDay: null,
  fxFeeRate: null,
  expiryDate: null,
  autoPayAccount: null,
  monthlyCheck: true,
  archived: false,
  note: null,
});

export function AccountForm({
  api,
  snap,
  acc,
  initial,
  onDone,
}: {
  api: MoneyApi;
  snap: MoneySnapshot;
  acc?: Account;
  /** 新增時先帶好的（例：在「永豐銀行」按＋ → 機構帶永豐銀行） */
  initial?: Partial<AccountDraft>;
  onDone: () => void;
}) {
  const [d, setD] = useState<AccountDraft>(() => (acc ? { ...acc } : { ...blankAccount(), ...initial }));
  const [bal, setBal] = useState(amountText(acc?.openingBalance));
  const set = (p: Partial<AccountDraft>) => setD((x) => ({ ...x, ...p }));
  const save = async () => {
    const managedVoucher = d.type === '禮券' && !acc?.openingDate;
    const openingBalance = managedVoucher ? null : parseAmount(bal);
    if (Number.isNaN(openingBalance)) return api.showToast({ kind: 'error', text: '期初餘額請填數字' });
    const ok = await api.run((s) => s.saveAccount({ ...d, openingDate: managedVoucher ? null : d.openingDate, openingBalance }, acc).then(() => true));
    if (ok) {
      api.showToast({ kind: 'info', text: '已儲存' });
      onDone();
    }
  };
  return (
    <div className="subbox">
      <label className="field">
        名稱
        <input value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder="例：大戶 台幣活存" />
      </label>
      <div className="row">
        <label className="field" style={{ flex: 2 }}>
          類型
          <select value={d.type} onChange={(e) => set({ type: e.target.value as AccountType })}>
            {ACCOUNT_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <CurrencySelect style={{ flex: 1, minWidth: 0 }} value={d.currency} allowCustom
          currencies={[...COMMON_CURRENCIES, ...snap.accounts.map((account) => account.currency)]}
          onChange={(currency) => set({ currency })} />
      </div>
      <OrganizationPicker label="機構（現金可空白）" value={d.org} organizations={snap.orgs} busy={api.busy}
        onSelect={(org) => set({ org: org?.name ?? null })} onCreate={(name) => { set({ org: name }); return true; }} />
      <label className="field">
        卡號 / 帳號後幾碼（選填）
        <input inputMode="numeric" maxLength={8} value={d.last4 ?? ''} onChange={(e) => set({ last4: e.target.value.replace(/\D/g, '') || null })} placeholder="例：5009" />
      </label>
      {(d.type !== '禮券' || !!acc?.openingDate) && <><div className="row">
        <label className="field" style={{ flex: 1 }}>
          期初餘額的日期
          <input type="date" value={d.openingDate ?? ''} onChange={(e) => set({ openingDate: e.target.value || null })} />
        </label>
        <label className="field" style={{ flex: 1 }}>
          {d.type === '信用卡' ? '那天的未繳金額' : '那天結束時的餘額'}
          <input inputMode="decimal" value={bal} onChange={(e) => setBal(e.target.value)} />
        </label>
      </div>
      <p className="field-help">期初餘額是計算的起點，那天之後的紀錄才算進去；沒填就不顯示餘額。</p></>}
      {d.type === '禮券' && <p className="field-help">餘額由帳戶內各張票券的剩餘金額加總，儲存帳戶後可在票券管理新增。</p>}
      {d.type === '信用卡' && (
        <div className="row">
          <label className="field" style={{ flex: 1 }}>
            結帳日
            <input type="number" min={1} max={31} value={d.closingDay ?? ''} onChange={(e) => set({ closingDay: e.target.value ? Number(e.target.value) : null })} />
          </label>
          <label className="field" style={{ flex: 1 }}>
            繳款日
            <input type="number" min={1} max={31} value={d.dueDay ?? ''} onChange={(e) => set({ dueDay: e.target.value ? Number(e.target.value) : null })} />
          </label>
          <label className="field" style={{ flex: 1 }}>
            國外交易手續費 %
            <input type="number" inputMode="decimal" step={0.1} min={0} placeholder="1.5" value={d.fxFeeRate ?? ''} onChange={(e) => set({ fxFeeRate: e.target.value ? Number(e.target.value) : null })} />
          </label>
        </div>
      )}
      {d.type === '信用卡' && <>
        {/* （2026-12-24 使用者決定：同一個銀行帳戶可對應多張卡。） */}
        <AccountSelect label="自動扣款帳戶（選填）" placeholder="選擇銀行帳戶"
          snap={{ ...snap, accounts: snap.accounts.filter((a) => a.type === '銀行' && a.currency === d.currency.trim().toUpperCase()) }}
          value={d.autoPayAccount ?? null} onChange={(name) => set({ autoPayAccount: name || null })}
          extraChoices={d.autoPayAccount ? [{ value: '', label: '不設定' }] : []} />
        <p className="field-help">設定後會檢查餘額夠不夠繳已出帳的卡費，不夠時在首頁提醒；不會自動記帳。只列出相同幣別的銀行帳戶。</p>
      </>}
      {d.type === '儲值卡' && (
        <label className="field">
          到期日（選填）
          <input type="date" value={d.expiryDate ?? ''} onChange={(e) => set({ expiryDate: e.target.value || null })} />
        </label>
      )}
      <label className="field">
        備註
        <input value={d.note ?? ''} onChange={(e) => set({ note: e.target.value || null })} />
      </label>
      <label className="check">
        <input type="checkbox" checked={d.monthlyCheck} onChange={(e) => set({ monthlyCheck: e.target.checked })} />
        每月盤點（盤點功能之後做）
      </label>
      {isMonthlyReconcileAccount(d) && <label className="check">
        <input type="checkbox" checked={d.monthlyReconcile ?? !acc} onChange={(e) => set({ monthlyReconcile: e.target.checked })} />
        列入每月對帳清單
      </label>}
      {acc && (
        <label className="check">
          <input type="checkbox" checked={d.archived} onChange={(e) => set({ archived: e.target.checked })} />
          停用（記帳時不出現，舊紀錄保留）
        </label>
      )}
      <div className="sticky-form-actions">
        <button className="primary" onClick={save} disabled={api.busy}>
          儲存
        </button>
        <button onClick={onDone}>取消</button>
      </div>
    </div>
  );
}

function MoneySettingsCard({ api, snap }: { api: MoneyApi; snap: MoneySnapshot }) {
  const [cmp, setCmp] = useState(snap.settings.incomeCompare);
  const changed = cmp !== snap.settings.incomeCompare;
  return (
    <section className="card">
      <h2>預算</h2>
      <label className="field">
        「待分配」和哪個月的收入比
        <select value={cmp} onChange={(e) => setCmp(e.target.value as typeof cmp)}>
          <option value="上個月">上個月的收入（月初領薪水）</option>
          <option value="本月">本月的收入（月中、月底領薪水；還沒領時會是負的）</option>
        </select>
      </label>
      <div className="editor-actions">
        <button
          className="primary"
          disabled={!changed || api.busy}
          onClick={async () => {
            const ok = await api.run((s) => s.saveMoneySettings({ incomeCompare: cmp, loanRemindDays: snap.settings.loanRemindDays }).then(() => true));
            if (ok) api.showToast({ kind: 'info', text: '已儲存' });
          }}
        >
          儲存
        </button>
      </div>
    </section>
  );
}

function ReminderSettingsCard({ api, snap }: { api: MoneyApi; snap: MoneySnapshot }) {
  const original = moneyReminderSettings(snap.settings);
  const [draft, setDraft] = useState(original);
  const [loanDays, setLoanDays] = useState(String(snap.settings.loanRemindDays));
  const changed = JSON.stringify(original) !== JSON.stringify(draft) || loanDays !== String(snap.settings.loanRemindDays);
  const set = (patch: Partial<MoneyReminderSettings>) => setDraft((previous) => ({ ...previous, ...patch }));
  const days = (key: 'depositDays' | 'voucherDays' | 'cardDays' | 'cardOverdueDays' | 'recurringDays', label: string) => <label className="field">{label}<input type="number" min={0} max={365} step={1} value={Number.isNaN(draft[key]) ? '' : draft[key]} onChange={(e) => set({ [key]: e.target.value === '' ? NaN : Number(e.target.value) })} /></label>;
  const toggle = (key: 'loanEnabled' | 'depositEnabled' | 'voucherEnabled' | 'cardEnabled', label: string) => <label className="check"><input type="checkbox" checked={draft[key]} onChange={(e) => set({ [key]: e.target.checked })} />{label}</label>;
  return <section className="card">
    <h2>提醒設定</h2>
    <p className="hint">記帳與綜合首頁共用這些設定。</p>
    {toggle('loanEnabled', '欠款追蹤')}
    <label className="field">欠款未還天數<input type="number" min={1} max={365} step={1} value={loanDays} onChange={(e) => setLoanDays(e.target.value)} /></label>
    {toggle('depositEnabled', '定存追蹤')}{days('depositDays', '定存到期前幾天')}
    {toggle('voucherEnabled', '票券追蹤')}{days('voucherDays', '票券到期前幾天')}
    {toggle('cardEnabled', '信用卡繳款（含自動扣款餘額不足）')}{days('cardDays', '信用卡繳款前幾天')}{days('cardOverdueDays', '信用卡逾期提醒保留天數')}
    {days('recurringDays', '固定支出預設提前幾天')}
    <p className="hint">每筆固定支出可在各自的設定修改或停用提醒。</p>
    <div className="row wrap">
      <label className="field">月底盤點提醒起始日<input type="number" min={1} max={31} step={1} value={Number.isNaN(draft.stocktakeStartDay) ? '' : draft.stocktakeStartDay} onChange={(e) => set({ stocktakeStartDay: e.target.value === '' ? NaN : Number(e.target.value) })} /></label>
      <label className="field">次月提醒截止日<input type="number" min={1} max={31} step={1} value={Number.isNaN(draft.stocktakeEndDay) ? '' : draft.stocktakeEndDay} onChange={(e) => set({ stocktakeEndDay: e.target.value === '' ? NaN : Number(e.target.value) })} /></label>
    </div>
    <p className="hint">31 日代表月底。較短的月份使用最後一天。</p>
    <div className="sticky-form-actions"><button className="primary" disabled={api.busy || !changed} onClick={async () => {
      if (await api.run(async (store) => { await store.saveReminderSettings(Number(loanDays), draft); return true; })) api.showToast({ kind: 'info', text: '已儲存提醒設定' });
    }}>儲存提醒設定</button></div>
  </section>;
}

function VoucherLossSettings({ api, snap }: { api: MoneyApi; snap: MoneySnapshot }) {
  const [category, setCategory] = useState(snap.settings.voucherLossCategoryId ?? '');
  return <section className="card">
    <h2>票券損失分類</h2>
    <label className="field">預設支出分類<select value={category} onChange={(e) => setCategory(e.target.value)}>
      <option value="">尚未設定</option>
      {snap.categories.filter((c) => c.kind === '支出' && !c.archived).map((c) => <option key={c.id} value={c.id}>{c.path}</option>)}
    </select></label>
    <button className="primary" disabled={api.busy || category === (snap.settings.voucherLossCategoryId ?? '')} onClick={() => api.run((s) => s.saveVoucherLossCategory(category))}>儲存</button>
  </section>;
}

function GiftCategorySettings({ api, snap }: { api: MoneyApi; snap: MoneySnapshot }) {
  const [income, setIncome] = useState(snap.settings.giftIncomeCategoryId ?? '');
  const [expense, setExpense] = useState(snap.settings.giftExpenseCategoryId ?? '');
  const fields = [
    { kind: '收入', value: income, set: setIncome },
    { kind: '支出', value: expense, set: setExpense },
  ] as const;
  return <section className="card">
    <h2>還款人情帳分類</h2>
    {fields.map(({ kind, value, set }) => <label key={kind} className="field">預設人情{kind}
      <select value={value} onChange={(event) => set(event.target.value)}>
        <option value="">當次選擇</option>
        {snap.categories.filter((item) => item.kind === kind && !item.archived).map((item) =>
          <option key={item.id} value={item.id}>{item.path.replaceAll(' / ', '／')}</option>)}
      </select>
    </label>)}
    <div className="sticky-form-actions">
      <button className="primary" disabled={api.busy || (income === (snap.settings.giftIncomeCategoryId ?? '') &&
        expense === (snap.settings.giftExpenseCategoryId ?? ''))} onClick={async () => {
        if (await api.run(async (store) => { await store.saveGiftCategories(income, expense); return true; })) {
          api.showToast({ kind: 'info', text: '已儲存人情帳分類' });
        }
      }}>儲存人情帳分類</button>
    </div>
  </section>;
}

export type MoneySettingSection = 'people' | 'settings' | 'data';
export function SettingsView({ api, snap, section, onBack, backLabel = '更多' }: { api: MoneyApi; snap: MoneySnapshot; section: MoneySettingSection; onBack: () => void; backLabel?: string }) {
  const url = api.fileUrl();
  return (
    <div className="settings">
      <button type="button" className="link more-back" onClick={onBack}><Icon name="left" size={18} /> 返回{backLabel}</button>
      {section === 'settings' && <>
        <MoneySettingsCard api={api} snap={snap} />
        <ReminderSettingsCard api={api} snap={snap} />
        <GiftCategorySettings api={api} snap={snap} />
        <VoucherLossSettings api={api} snap={snap} />
      </>}

      {section === 'people' && <section className="card">
        <h2>人物</h2>
        <p className="hint">代墊、借錢的對象。存在「生活APP-綜合」，之後其他 APP 也會用到。</p>
        {snap.people
          .filter((p) => !p.isSelf)
          .map((p) => (
            <div className={`list-row ${p.archived ? 'archived' : ''}`} key={p.id}>
              <span className="grow">
                {p.name}{p.fullName ? `（${p.fullName}）` : ''} {p.archived && <span className="muted small">（停用）</span>}
              </span>
              <button
                onClick={() => {
                  const n = prompt('新的名稱（用到的紀錄會一起改）', p.name);
                  if (n && n.trim() !== p.name) api.run((s) => s.updatePerson(p, { name: n }));
                }}
              >
                改名
              </button>
              <button onClick={() => api.run((s) => s.updatePerson(p, { archived: !p.archived }))}>{p.archived ? '恢復' : '停用'}</button>
            </div>
          ))}
        <AddPersonFields people={snap.people.map(moneyPersonChoice)} busy={api.busy}
          onAdd={(nickname, fullName) => api.run((s) => s.addPerson(nickname, fullName))} />
      </section>}

      {section === 'data' && <section className="card">
        <h2>資料</h2>
        {api.mode === 'local' ? (
          <p className="muted">本機測試模式：資料只存在這個瀏覽器。設定好 Google 後會改存到你的 Google 試算表。</p>
        ) : (
          <>
            <p className="muted small">
              資料存在你的 Google 試算表「生活APP-記帳」（人物、機構在「生活APP-綜合」）。建議在 APP 裡記帳；直接在試算表新增的資料，APP 打開時會檢查，有問題的列在「需要補齊」。
            </p>
            <p className="muted small">⚠️ 記帳資料比較私密，建議確認試算表的共用設定是「限制」（只有你能看）。</p>
            {url && (
              <a className="btn" href={url} target="_blank" rel="noreferrer">
                開啟記帳試算表 ↗
              </a>
            )}
            <div>
              <button className="link danger-text" onClick={api.signOut}>
                中斷 Google 連線
              </button>
            </div>
          </>
        )}
      </section>}
    </div>
  );
}
