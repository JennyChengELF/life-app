import { useState } from 'react';
import { Icon } from '@life/ui/icon';
import type { TimelineEntry } from '@life/db';
import { autoPayShortages, bowelEntries, bowelHomeMessage, cardDueReminders, editHash, fmtMoney, depositReminders, healthEntries, loanReminders, moneyDayTotals, moneyEntries, recurringReminders, stocktakeTracking, sortEntries, todayKey, voucherExpiryReminders, waterEntries, waterSummary } from '@life/db';
import { DateNav, Timeline } from '@life/ui/timeline';
import { AppSwitcher } from '@life/ui/app-switcher';
import { AppTabs, type AppTabItem } from '@life/ui/app-tabs';
import { CalendarReminderList } from '@life/ui/calendar-reminder-list';
import { useHub } from './useHub';
import { isTagHash } from './TagDirectory';
import { HubMore, type EditState } from './HubMore';
import { GoogleConnectPrompt } from '@life/ui/google-connect-prompt';

const HOME_URL = import.meta.env.DEV ? `http://${location.hostname}:5172/` : './';

type AppKey = 'water' | 'health' | 'bowel' | 'money' | 'calendar' | 'period' | 'notes' | 'bujo' | 'invest';
type Tab = 'home' | 'more';

// （2026-11-25 使用者決定：綜合首頁新增「更多」，集中管理資料與設定。）
const TABS: AppTabItem<Tab>[] = [
  { key: 'home', label: '首頁', icon: 'home' },
  { key: 'more', label: '更多', icon: 'more' },
];

/**
 * 各 APP 的網址：上線時在同一個網站的子路徑（water/、health/、bowel/）；
 * 開發時每個 APP 是不同的 port。網址有 ?local（本機測試模式）時一起帶過去。
 */
const DEV_PORTS: Record<AppKey, number> = { water: 5173, health: 5174, bowel: 5175, money: 5176, calendar: 5177, period: 5178, bujo: 5180, invest: 5181, notes: 5182 };
function appUrl(app: AppKey, hash = '', date?: string) {
  const params = new URLSearchParams();
  if (new URLSearchParams(location.search).has('local')) params.set('local', '');
  if (date && date !== todayKey()) params.set('date', date);
  const q = params.size ? `?${params.toString()}` : '';
  return import.meta.env.DEV ? `http://${location.hostname}:${DEV_PORTS[app]}/${q}${hash}` : `${app}/${q}${hash}`;
}

const shortDate = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;

function requestedDate() {
  const value = new URLSearchParams(location.search).get('date');
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) && value <= todayKey() ? value : todayKey();
}

export function App() {
  const hub = useHub();
  const [date, setDate] = useState(requestedDate);
  const [tab, setTab] = useState<Tab>(() => ['#people', '#organizations'].includes(location.hash) || isTagHash(location.hash) ? 'more' : 'home');
  const [editState, setEditState] = useState<EditState>('clean');
  const canLeave = () => editState !== 'saving' &&
    (editState === 'clean' || confirm('有尚未儲存的設定，確定要離開？'));
  const goTab = (next: Tab) => {
    if (tab === next || !canLeave()) return;
    setEditState('clean');
    setTab(next);
  };

  return (
    <div className="app hub">
      <header className="topbar">
        <AppSwitcher current="hub" homeUrl={HOME_URL} date={date} confirmLeave={editState !== 'clean'} />
        <h1>生活</h1>
        <AppTabs items={TABS} current={tab} onChange={goTab} placement="top" />
        {hub.status === 'ready' && (
          <button className="icon-btn" onClick={hub.refresh} disabled={hub.busy || editState === 'saving'} title="重新整理（讀取試算表最新資料）" aria-label="重新整理">
            <span className={hub.busy ? 'spin' : ''}>
              <Icon name="refresh" />
            </span>
          </button>
        )}
      </header>
      {hub.mode === 'local' && <div className="mode-banner">本機測試模式：資料只存在這個瀏覽器，還沒接上 Google 試算表</div>}
      <main>
        {hub.status === 'ready' && hub.hubSnap && tab === 'more'
          ? <HubMore hub={hub} timelineKinds={hub.hubSnap.settings.timelineKinds} appOrder={hub.hubSnap.settings.appOrder} canLeave={canLeave} onEditState={setEditState} recordHref={appUrl} />
          : <Day hub={hub} date={date} setDate={setDate} />}
      </main>
      <AppTabs items={TABS} current={tab} onChange={goTab} placement="bottom" />
    </div>
  );
}

function Day({ hub, date, setDate }: { hub: ReturnType<typeof useHub>; date: string; setDate: (d: string) => void }) {
  if (hub.status === 'starting' || (hub.status === 'loading' && !hub.waterSnap)) return <div className="center muted">讀取中⋯⋯</div>;
  if (hub.status === 'need-connect')
    return <GoogleConnectPrompt onConnect={hub.connect} busy={hub.busy} error={hub.error} />;
  if (hub.status === 'error' || !hub.waterSnap || !hub.healthSnap || !hub.bowelSnap || !hub.moneySnap)
    return (
      <div className="center">
        <p className="error-text">{hub.error ?? '讀取失敗'}</p>
        <button className="primary" onClick={() => location.reload()}>
          重新載入
        </button>
      </div>
    );

  const w = waterSummary(hub.waterSnap, date);
  const timelineKinds = hub.hubSnap?.settings.timelineKinds;
  const entries = sortEntries([
    ...healthEntries(hub.healthSnap, date),
    ...waterEntries(hub.waterSnap, date),
    ...bowelEntries(hub.bowelSnap, date),
    ...moneyEntries(hub.moneySnap, date),
  ].filter((entry) => !timelineKinds || timelineKinds.includes(entry.ref.kind)));
  const money = moneyDayTotals(hub.moneySnap, date);
  // 借出太久沒還（天數在記帳 APP 設定，2026-11-18）
  const loans = loanReminders(hub.moneySnap);
  // 定存 7 天內到期、或已到期還沒處理（2026-11-18）
  const deps = depositReminders(hub.moneySnap, todayKey());
  // 信用卡 3 天內要繳、禮券／儲值卡 30 天內到期，過期後保留 30 天（2026-12-23 使用者決定）
  const cardsDue = cardDueReminders(hub.moneySnap, todayKey());
  // 餘額不夠扣已出帳的信用卡費（2026-12-24 使用者決定）
  const shortages = autoPayShortages(hub.moneySnap, todayKey());
  const vouchers = voucherExpiryReminders(hub.moneySnap, todayKey());
  const recurring = recurringReminders(hub.moneySnap, todayKey());
  // 月底盤點：每月最後一天起，到盤點完或下個月 10 號（2026-11-18 確認）
  const stocktakes = stocktakeTracking(hub.moneySnap, todayKey()).filter((period) => period.active && period.pending.length > 0);
  const depCur = (name: string) => hub.moneySnap!.accounts.find((a) => a.name === name)?.currency ?? 'TWD';
  // 昨天排便較少（「喝水 +500ml」按鈕等喝水的加量功能做好再加）
  const bowelMsg = bowelHomeMessage(hub.bowelSnap, hub.healthSnap.body);
  const pct = w.goal > 0 ? Math.min(100, Math.round((w.total / w.goal) * 100)) : 0;
  const left = w.goal - w.total;

  // 點一列：打開那個 APP 的修改畫面（改完會回到首頁）
  const pick = (e: TimelineEntry) => {
    location.href = appUrl(e.ref.app, editHash(e.ref));
  };

  return (
    <>
      {date === todayKey() && hub.calendarError && <div className="msg warn">暫時無法讀取行程提醒</div>}
      {date === todayKey() && hub.calendarSnap && <CalendarReminderList snapshot={hub.calendarSnap} eventHref={(event) => appUrl('calendar', `#event/${encodeURIComponent(event.id)}`, event.startDate)} />}
      {stocktakes.length > 0 && (
        <div className="messages">
          {stocktakes.map((stocktake) => <a key={stocktake.month} className="msg warn with-icon" href={appUrl('money', '#reminders/stocktake')}>
            <Icon name="calculator" size={18} className="inline-icon" />
            <span>{Number(stocktake.month.slice(5))} 月底盤點：還有 {stocktake.pending.length} 個帳戶沒盤點（{stocktake.to.slice(5).replace('-', '/')} 前）</span>
          </a>)}
        </div>
      )}
      {cardsDue.length > 0 && (
        <div className="messages">
          {cardsDue.map((c) => (
            <a key={`${c.account.id}:${c.closeDate}`} className="msg warn with-icon" href={appUrl('money', `#account/${encodeURIComponent(c.account.id)}`)}>
              <Icon name="creditCard" size={18} className="inline-icon" />
              <span>{c.account.name} {c.overdue ? `已過繳款日（${shortDate(c.dueDate)}），還沒繳` : `${shortDate(c.dueDate)} 前要繳`}
              {c.amount != null ? `${c.overdue ? '清' : ''} ${fmtMoney(c.amount, c.account.currency)}` : c.hasStatement ? '款，帳單還沒填應繳金額' : '款，還沒建立帳單'}</span>
            </a>
          ))}
        </div>
      )}
      {recurring.length > 0 && (
        <div className="messages">
          {recurring.map((item) => {
            const account = hub.moneySnap!.accounts.find((a) => a.id === item.rule.accountId);
            const amount = account ? fmtMoney(item.rule.amount, account.currency) : item.rule.amount.toLocaleString('zh-TW');
            return <a key={item.id} className="msg warn with-icon" href={appUrl('money', '#recurring')}>
              <Icon name="calendar" size={18} className="inline-icon" />
              <span>{item.rule.name} · {shortDate(item.dueDate)}{item.status === 'overdue' ? ' 已逾期' : item.status === 'due' ? ' 今日到期' : ' 即將到期'} · {item.rule.kind} {item.rule.estimated ? '約 ' : ''}{amount}</span>
            </a>;
          })}
        </div>
      )}
      {shortages.length > 0 && (
        <div className="messages">
          {shortages.map((s) => (
            <a key={s.account.id} className="msg warn with-icon" href={appUrl('money', `#account/${encodeURIComponent(s.account.id)}`)}>
              <Icon name="bank" size={18} className="inline-icon" />
              <span>{s.account.name} 餘額不夠扣信用卡費，還要補 {fmtMoney(s.shortage, s.account.currency)}{s.nextDue && `（最早 ${shortDate(s.nextDue)} 繳款）`}</span>
            </a>
          ))}
        </div>
      )}
      {vouchers.length > 0 && (
        <div className="messages">
          {vouchers.map((v) => (
            <a key={v.voucherId ?? v.account.id} className="msg warn with-icon" href={appUrl('money', `#account/${encodeURIComponent(v.account.id)}`)}>
              <Icon name="gift" size={18} className="inline-icon" />
              <span>{v.account.name}{v.label ? `・${v.label}` : ''} {shortDate(v.expiryDate)} {v.expired ? '已過期' : '到期'}{v.balance != null && `，還有 ${fmtMoney(v.balance, v.account.currency)}`}</span>
            </a>
          ))}
        </div>
      )}
      {deps.length > 0 && (
        <div className="messages">
          {deps.map((d) => (
            <a key={d.id} className="msg warn with-icon" href={appUrl('money')}>
              <Icon name="bank" size={18} className="inline-icon" />
              <span>定存 {fmtMoney(d.principal, depCur(d.account))}（{d.account}）{d.maturityDate < todayKey() ? '已經' : '將在 '}
              {d.maturityDate.slice(5).replace('-', '/')} 到期，記得解約或續存</span>
            </a>
          ))}
        </div>
      )}
      {loans.length > 0 && (
        <div className="messages">
          {loans.map((l) => (
            <a key={l.person + l.currency} className="msg warn with-icon" href={appUrl('money')}>
              <Icon name="user" size={18} className="inline-icon" />
              <span>{l.person} 欠你 {fmtMoney(l.amount, l.currency)}，已經 {l.days} 天</span>
            </a>
          ))}
        </div>
      )}
      {bowelMsg && (
        <div className="messages">
          <div className="msg info">
            💩 {bowelMsg.text}
            {bowelMsg.weightGain != null && `；今天體重 +${bowelMsg.weightGain}kg 屬正常現象`}
          </div>
        </div>
      )}
      <section className="card">
        {/* 2026-11-22 使用者決定：綜合首頁尚在規劃，暫時只用日期列，不顯示月曆與快速按鈕。 */}
        <DateNav date={date} setDate={setDate} />
        <a className="water-sum" href={appUrl('water', '', date)}>
          <span className="sum-icon">
            <Icon name="droplet" size={18} />
          </span>
          <span className="water-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="喝水進度">
            <i style={{ width: `${pct}%` }} />
          </span>
          <span className="water-text">
            {w.total.toLocaleString()} / {w.goal.toLocaleString()} ml{' '}
            <span className="muted small">{left > 0 ? `還差 ${left.toLocaleString()}` : '已達標 🎉'}</span>
          </span>
        </a>
        {(money.expense !== 0 || money.income !== 0) && (
          <a className="money-sum" href={appUrl('money', '', date)}>
            <span className="sum-icon">
              <Icon name="wallet" size={18} />
            </span>
            支出 <b>{fmtMoney(money.expense)}</b>
            {money.income !== 0 && (
              <>
                {' '}・ 收入 <b>{fmtMoney(money.income)}</b>
              </>
            )}
          </a>
        )}
        {timelineKinds?.length === 0
          ? <p className="muted small">時間軸目前未選取任何紀錄。可到「更多 → 首頁設定」調整。</p>
          : <Timeline entries={entries} onPick={pick} />}
      </section>
    </>
  );
}
