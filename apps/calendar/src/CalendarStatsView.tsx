import { useEffect, useState, type ReactNode } from 'react';
import { calendarStats, todayKey, type CalendarSnapshot } from '@life/db';

const TABS = [['overview', '總覽'], ['elapsed', '經過時間'], ['countdown', '倒數日']] as const;
type StatsTab = typeof TABS[number][0];
const slashDate = (date: string) => date.replaceAll('-', '/');
const elapsedDuration = (duration: string) => duration.replace(/天$/, '日');

function useToday() {
  const [today, setToday] = useState(() => todayKey());
  useEffect(() => {
    let timer: number;
    const update = () => {
      setToday(todayKey());
      window.clearTimeout(timer);
      const midnight = new Date();
      midnight.setHours(24, 0, 0, 0);
      timer = window.setTimeout(update, midnight.getTime() - Date.now());
    };
    update();
    window.addEventListener('focus', update);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', update);
    };
  }, []);
  return today;
}

function StatsList({ children, empty }: { children: ReactNode[]; empty: string }) {
  return children.length ? <ul className="calendar-stats-list">{children}</ul>
    : <p className="muted calendar-stats-empty">{empty}</p>;
}

function StatsHistory({ count, children }: { count: number; children: ReactNode }) {
  return <details className="card calendar-stats-history">
    <summary>歷史資訊 <span className="muted small">{count} 筆</span></summary>
    {children}
  </details>;
}

export function CalendarStatsView({ snapshot }: { snapshot: CalendarSnapshot }) {
  const [tab, setTab] = useState<StatsTab>('overview');
  const today = useToday();
  const { elapsed, elapsedHistory, countdown, countdownHistory } = calendarStats(snapshot, today);

  return <div className="calendar-stats">
    <nav className="calendar-view-choice calendar-stats-tabs" aria-label="統計分頁">
      {TABS.map(([value, label]) => <button key={value} type="button" aria-pressed={tab === value}
        onClick={() => setTab(value)}>{label}</button>)}
    </nav>
    {tab !== 'countdown' && <section className="card">
      <h2>經過時間</h2>
      <StatsList empty="目前沒有進行中的項目">{elapsed.map(({ id, title, startDate, duration }) => (
        <li key={id}><strong>{title}</strong> <span>從{slashDate(startDate)}開始，經過 {elapsedDuration(duration)}</span></li>
      ))}</StatsList>
    </section>}
    {tab !== 'elapsed' && <section className="card">
      <h2>倒數日</h2>
      <StatsList empty="目前沒有倒數中的項目">{countdown.map(({ id, title, days, anniversary }) => (
        <li key={id}>距離 <strong>{title}</strong>{anniversary === null ? `，還有 ${days} 天` : ` ${anniversary}年，差 ${days} 天`}</li>
      ))}</StatsList>
    </section>}
    {tab === 'elapsed' && <StatsHistory key="elapsed-history" count={elapsedHistory.length}>
      <StatsList empty="目前沒有已停止的項目">{elapsedHistory.map(({ id, title, startDate, stopDate, duration }) => (
        <li key={id}><strong>{title}</strong>（從{slashDate(startDate)}截至 {slashDate(stopDate)}，共 {elapsedDuration(duration)}）</li>
      ))}</StatsList>
    </StatsHistory>}
    {tab === 'countdown' && <StatsHistory key="countdown-history" count={countdownHistory.length}>
      <StatsList empty="目前沒有已到期的項目">{countdownHistory.map(({ id, title, targetDate }) => (
        <li key={id}><strong>{title}</strong>（{slashDate(targetDate)}・已到期）</li>
      ))}</StatsList>
    </StatsHistory>}
  </div>;
}
