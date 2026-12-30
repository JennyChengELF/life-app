import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { addDays, startOfDay, todayKey } from '@life/db';
import { DateSwitcher } from './DateSwitcher';

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);
const FIRST_YEAR = 1000;
const LAST_YEAR = 9999;

export interface MonthCalendarMark {
  /** CSS 顏色；可使用 var(--ok) 等共用色彩變數。 */
  color?: string;
  textColor?: string;
  label?: string;
  kind?: 'dot' | 'bar' | 'text' | 'badge' | 'ring' | 'meter';
  /** meter 的各段顏色與比例（合計不超過 1）；剩下的部分留白，只有外框。 */
  segments?: { color: string; share: number }[];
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

function meterFill(segments: { color: string; share: number }[]) {
  let position = 0;
  const stops = segments.filter(({ share }) => share > 0).map(({ color, share }) => {
    const start = position;
    position += share * 100;
    return `${color} ${start}% ${position}%`;
  });
  return `linear-gradient(to right, ${[...stops, `transparent ${position}% 100%`].join(', ')})`;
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
  onVisibleEndChange,
  maxDate,
  wrapMarks = false,
}: {
  selected: string;
  setDate: (date: string) => void;
  dayInfo?: (date: string) => MonthCalendarDayInfo | null;
  /** 回報月曆最後一格的日期，供需要展開未來紀錄的 APP 使用。 */
  onVisibleEndChange?: (date: string) => void;
  /** 有值時，之後的日期不能選（維持原本不能往未來補記的規則）。 */
  maxDate?: string;
  /** 多種標記同一天顯示時，允許換行。 */
  wrapMarks?: boolean;
}) {
  const [month, setMonth] = useState(monthOf(selected));
  useEffect(() => setMonth(monthOf(selected)), [selected]);
  const [pickerYear, setPickerYear] = useState('');
  const [pickerMonth, setPickerMonth] = useState(1);
  const picker = useRef<HTMLDialogElement>(null);
  const pickerTitle = useId();

  const today = todayKey();
  const dates = useMemo(() => monthDates(month), [month]);
  useEffect(() => onVisibleEndChange?.(dates[dates.length - 1]), [dates, onVisibleEndChange]);
  const earliestMonth = `${FIRST_YEAR}-01`;
  const latestMonth = maxDate ? monthOf(maxDate) : `${LAST_YEAR}-12`;
  const nextMonth = shiftMonth(month, 1);
  const title = `${month.replace('-', ' 年 ')} 月`;
  const [latestYear, latestMonthNumber] = latestMonth.split('-').map(Number);
  const lastPickerMonth = Number(pickerYear) === latestYear ? latestMonthNumber : 12;
  const chosenMonth = Math.min(pickerMonth, lastPickerMonth);
  const canJump = /^\d{4}$/.test(pickerYear) && Number(pickerYear) >= FIRST_YEAR && Number(pickerYear) <= latestYear;
  const openPicker = () => {
    const [year, value] = month.split('-');
    setPickerYear(year);
    setPickerMonth(Number(value));
    picker.current?.showModal();
  };
  const goToday = () => {
    const resetDate = maxDate && today > maxDate ? maxDate : today;
    setMonth(monthOf(resetDate));
    setDate(resetDate);
  };

  // （2026-12-03 使用者決定：所有 APP 的月曆標題可快速跳到指定年月，仍須另選日期。）
  return (
    <section className="card date-calendar-card">
      <DateSwitcher
        title={title}
        previousLabel="上個月"
        nextLabel="下個月"
        onPrevious={() => setMonth(shiftMonth(month, -1))}
        onNext={() => setMonth(nextMonth)}
        previousDisabled={month <= earliestMonth}
        nextDisabled={month >= latestMonth}
        reset={{ label: '回到今天', onClick: goToday }}
        titleAction={{ label: `${title}，選擇年月`, onClick: openPicker }}
      />
      <dialog ref={picker} className="date-calendar-picker" aria-labelledby={pickerTitle}>
        <form onSubmit={(event) => {
          event.preventDefault();
          if (!canJump) return;
          setMonth(`${pickerYear}-${String(chosenMonth).padStart(2, '0')}`);
          picker.current?.close();
        }}>
          <h2 id={pickerTitle}>選擇年月</h2>
          <div className="date-calendar-picker-fields">
            <label className="field">年份
              <input type="text" inputMode="numeric" maxLength={4} value={pickerYear} onChange={(event) => setPickerYear(event.target.value)} />
            </label>
            <label className="field">月份
              <select value={chosenMonth} onChange={(event) => setPickerMonth(Number(event.target.value))}>
                {MONTHS.map((value) => <option key={value} value={value} disabled={value > lastPickerMonth}>{value} 月</option>)}
              </select>
            </label>
          </div>
          {!canJump && <p className="field-help">請輸入 {FIRST_YEAR} 到 {latestYear} 之間的年份。</p>}
          <div className="date-calendar-picker-actions">
            <button type="button" onClick={() => picker.current?.close()}>取消</button>
            <button type="submit" className="primary" disabled={!canJump}>跳到此月</button>
          </div>
        </form>
      </dialog>
      <div className="date-calendar-grid">
        {WEEK.map((weekday) => <div className="date-calendar-weekday" key={weekday}>{weekday}</div>)}
        {dates.map((date) => {
          const info = dayInfo?.(date) ?? null;
          const disabled = date.length !== 10 || (!!maxDate && date > maxDate);
          const outside = !date.startsWith(month);
          const marks = (wrapMarks ? info?.marks : info?.marks?.slice(0, 3)) ?? [];
          return (
            <button
              type="button"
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
              <span>{Number(date.slice(-2))}</span>
              <span className={`date-calendar-marks${wrapMarks ? ' wrap-marks' : ''}`} aria-hidden="true">
                {marks.map((mark, index) => (
                  <i
                    key={`${mark.label ?? mark.color ?? 'mark'}-${index}`}
                    className={`${mark.kind === 'bar' ? 'bar' : mark.kind === 'text' ? 'text' : mark.kind === 'badge' ? 'badge' : mark.kind === 'ring' ? 'ring' : mark.kind === 'meter' ? 'meter' : 'dot'}${mark.dashed ? ' dashed' : ''}`}
                    style={{
                      '--mark-color': mark.segments ? meterFill(mark.segments) : mark.color ?? 'var(--accent)',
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
