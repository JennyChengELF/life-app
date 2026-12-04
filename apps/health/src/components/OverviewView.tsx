import { useMemo } from 'react';
import type { HealthSnapshot } from '@life/db';
import { Icon } from '@life/ui/icon';
import { healthDayCounts, healthEntries, healthForPerson, mismatchFields, sortEntries, todayKey } from '@life/db';
import { MonthCalendar } from '@life/ui/month-calendar';
import { dateLabel, Timeline } from '@life/ui/timeline';
import type { HealthApi } from '../useHealth';
import type { Nav } from '../App';

function badgeTextColor(color: string) {
  const [red, green, blue] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(color.slice(start, start + 2), 16) / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  });
  return .2126 * red + .7152 * green + .0722 * blue > .179 ? '#000' : '#fff';
}

/** （2026-12-03 使用者決定：日曆人物篩選同步限制圓點與所選日期清單。） */
export function OverviewView(props: {
  api: HealthApi; snap: HealthSnapshot; nav: Nav; date: string; setDate: (d: string) => void;
  personId: string | null | undefined; setPersonId: (id: string | null | undefined) => void;
}) {
  const { api, snap, nav, date, setDate, personId, setPersonId } = props;
  const showAll = personId === undefined;
  const mismatches = showAll ? snap.body.filter((m) => mismatchFields(m, snap).length > 0) : [];
  const people = useMemo(() => snap.people
    .filter((person) => personId === undefined || person.id === personId)
    .map((person) => {
      const records = healthForPerson(snap, person.id);
      return { person, records, counts: healthDayCounts(records) };
    }), [snap, personId]);
  const groups = people.map(({ person, records }) => ({
    person,
    entries: sortEntries(healthEntries(records, date, { separateSizes: true })).map((entry) => ({
      ...entry,
      name: `${person.id === null ? '我' : person.name}的${entry.name}`,
    })),
  })).filter(({ entries }) => entries.length > 0);
  const calendarInfo = (calendarDate: string) => {
    const marks = people.flatMap(({ person, counts }) => {
      const count = counts.get(calendarDate);
      return count ? [{ kind: 'badge' as const, color: person.color, textColor: badgeTextColor(person.color), text: String(count), label: `${person.name} ${count} 筆` }] : [];
    });
    return marks.length ? { marks, label: marks.map(({ label }) => label).join('、') } : null;
  };

  return (
    <div className="overview">
      <div className="messages">
        {showAll && snap.issues.length > 0 && (
          <button className="msg warn" onClick={() => nav.go('issues')}>
            ⚠️ 健康試算表有 {snap.issues.length} 筆資料需要補齊 ›
          </button>
        )}
        {mismatches.length > 0 && (
          <button className="msg warn" onClick={() => nav.edit(mismatches[mismatches.length - 1], 'calendar')}>
            ⚠️ 有 {mismatches.length} 筆身體量測的數值對不起來（BMI 或 % 和 kg） ›
          </button>
        )}
      </div>

      <MonthCalendar selected={date} setDate={setDate} dayInfo={calendarInfo} maxDate={todayKey()} wrapMarks />

      <section className="card">
        <label className="field">顯示對象
          <select value={showAll ? '*' : personId ?? ''} onChange={(event) => setPersonId(event.target.value === '*' ? undefined : event.target.value || null)}>
            <option value="*">全部</option>
            {snap.people.map((person) => <option key={person.id ?? ''} value={person.id ?? ''}>{person.name}</option>)}
          </select>
        </label>
        <div className="health-person-legend" aria-label="日曆顏色對照">
          {!showAll && <strong>目前顯示</strong>}
          {people.map(({ person }) => <span key={person.id ?? ''}><i className="health-person-dot" style={{ backgroundColor: person.color }} aria-hidden="true" />{person.name}</span>)}
        </div>
      </section>

      <h2>{dateLabel(date)}健康紀錄</h2>
      {/* 2026-12-04 使用者決定：日曆下方的每筆健康紀錄都可直接編輯。 */}
      {groups.length === 0 ? <section className="card"><p className="day-record-empty">這天沒有紀錄</p></section> : groups.map(({ person, entries }) => (
        <section className="card" key={person.id ?? ''}>
          <h2>{person.name}</h2>
          <Timeline entries={entries} pickTitle="點一下編輯" onPick={({ ref }) => {
            if (ref.app === 'health') nav.openRecord(ref.kind, ref.id, 'calendar');
          }} />
        </section>
      ))}
      <button type="button" className="calendar-add-button" onClick={() => nav.go('add')} aria-label={`新增 ${date} 健康紀錄`}><Icon name="plus" size={28} /></button>
      {api.busy && <p className="muted small center-text">更新中⋯⋯</p>}
      <p className="muted small center-text">數值僅供記錄參考，不能取代醫療建議。</p>
    </div>
  );
}
