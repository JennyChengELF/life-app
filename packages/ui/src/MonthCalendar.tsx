import { useEffect, useState, type CSSProperties } from 'react';
import { addDays, startOfDay, todayKey } from '@life/db';
import { DateSwitcher } from './DateSwitcher';

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

export interface MonthCalendarMark {
  /** CSS 顏色；可使用 var(--ok) 等共用色彩變數。 */
  color?: string;
  textColor?: string;
  label?: string;
  kind?: 'dot' | 'bar' | 'text' | 'badge' | 'ring';
  /** bar 的完成比例（0～1）；未提供時維持固定寬度。 */
  progress?: number;
  /** bar 內的短文字，例如喝水達標的 ✓。 */
  text?: string;
  /** 虛線標記，例如生理期的預測日期。 */
  dashed?: boolean;
}

export interface MonthCalendarDayInfo {
  marks?: MonthCalendarMark[];
  label?: string;
  /** 行事曆可用來標示台灣休假日紅字與補班日。 */
  tone?: 'holiday' | 'workday';
}

const monthOf = (date: string) => date.slice(0, 7);

function shiftMonth(month: string, delta: number) {
  const [year, value] = month.split('-').map(Number);
  const date = new Date(year, value - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function monthDates(month: string) {
  const first = `${month}-01`;
  const start = addDays(first, -new Date(startOfDay(first)).getDay());
  return Array.from({ length: 42 }, (_, index) => addDays(start, index));
}

/**
 * 各 APP 首頁共用的整月月曆（2026-11-21 使用者決定）。
 * 月曆只負責選日期；各 APP 用 dayInfo 提供自己的簡潔日期標記。
 */
export function MonthCalendar({
  selected,
  setDate,
  dayInfo,
  maxDate,
  wrapMarks = false,
}: {
  selected: string;
  setDate: (date: string) => void;
  dayInfo?: (date: string) => MonthCalendarDayInfo | null;
  /** 有值時，之後的日期不能選（維持原本不能往未來補記的規則）。 */
  maxDate?: string;
  /** 多種標記同一天顯示時，允許換行。 */
  wrapMarks?: boolean;
}) {
  const [month, setMonth] = useState(monthOf(selected));
  useEffect(() => setMonth(monthOf(selected)), [selected]);

  const today = todayKey();
  const dates = monthDates(month);
  const nextMonth = shiftMonth(month, 1);
  const nextDisabled = !!maxDate && nextMonth > monthOf(maxDate);
  const goToday = () => {
    setMonth(monthOf(today));
    setDate(today);
  };

  return (
    <section className="card date-calendar-card">
      <DateSwitcher
        title={`${month.replace('-', ' 年 ')} 月`}
        previousLabel="上個月"
        nextLabel="下個月"
        onPrevious={() => setMonth(shiftMonth(month, -1))}
        onNext={() => setMonth(nextMonth)}
        nextDisabled={nextDisabled}
        reset={{ label: '回到今天', onClick: goToday }}
      />
      <div className="date-calendar-grid">
        {WEEK.map((weekday) => <div className="date-calendar-weekday" key={weekday}>{weekday}</div>)}
        {dates.map((date) => {
          const info = dayInfo?.(date) ?? null;
          const disabled = !!maxDate && date > maxDate;
          const outside = !date.startsWith(month);
          const marks = (wrapMarks ? info?.marks : info?.marks?.slice(0, 3)) ?? [];
          return (
            <button
              key={date}
              className={[
                'date-calendar-day',
                date === selected && 'selected',
                date === today && 'today',
                outside && 'outside',
                info?.tone,
              ].filter(Boolean).join(' ')}
              onClick={() => setDate(date)}
              disabled={disabled}
              aria-label={[date, info?.label].filter(Boolean).join('，')}
              title={info?.label}
            >
              <span>{Number(date.slice(8))}</span>
              <span className={`date-calendar-marks${wrapMarks ? ' wrap-marks' : ''}`} aria-hidden="true">
                {marks.map((mark, index) => (
                  <i
                    key={`${mark.label ?? mark.color ?? 'mark'}-${index}`}
                    className={`${mark.kind === 'bar' ? 'bar' : mark.kind === 'text' ? 'text' : mark.kind === 'badge' ? 'badge' : mark.kind === 'ring' ? 'ring' : 'dot'}${mark.dashed ? ' dashed' : ''}`}
                    style={{
                      '--mark-color': mark.color ?? 'var(--accent)',
                      ...(mark.textColor ? { color: mark.textColor } : {}),
                      ...(mark.progress == null ? {} : { width: `${Math.max(8, Math.min(100, mark.progress * 100))}%` }),
                    } as CSSProperties}
                    title={mark.label}
                  >{mark.text}</i>
                ))}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
