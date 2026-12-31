import { useId, useRef, useState } from 'react';
import type { HealthSnapshot, LabItem, LabItemInput, LabKind, LabReport, LabResult, LabResultInput, LabInterpretation, LabPasteEntry } from '@life/db';
import { healthForPerson, judgeLab, LAB_KINDS, LAB_INTERPRETATIONS, LAB_UNCATEGORIZED, labOrganizationOptions, labItemMatches, formatLabValue, parseLabNumber, parseLabRange, parseLabPaste, resolveLabItem, defaultLabCategory, rangeOf, rangeText, startOfDay, todayKey } from '@life/db';
import type { HealthApi } from '../useHealth';
import type { LabOpen, Nav } from '../App';
import { parseNum } from '../format';
import { TrendChart } from './TrendChart';
import { Badge, Choice } from './vital';
import { RecordPersonField } from './RecordPeople';
import { OrganizationPicker } from '@life/ui/organization-picker';
import { StatsPeriodHeading, useStatsPeriod } from './StatsPeriod';

const itemOf = (snap: HealthSnapshot, name: string) => snap.labItems.find((i) => i.name === name) ?? null;
const resultsOf = (snap: HealthSnapshot, reportId: string) => snap.labResults.filter((r) => r.reportId === reportId);
const showDate = (d: string) => d.replace(/-/g, '/');
const showResult = (r: LabResult, item: LabItem | null) => `${formatLabValue(r)}${r.value != null && item?.unit ? ` ${item.unit}` : ''}`;
const labCategories = (items: LabItem[]) => {
  const categories = new Set(items.map((item) => item.category));
  const unclassified = categories.delete(LAB_UNCATEGORIZED);
  return unclassified ? [...categories, LAB_UNCATEGORIZED] : [...categories];
};

export function LabView({ api, snap, statsSnap, nav, open }: { api: HealthApi; snap: HealthSnapshot; statsSnap: HealthSnapshot; nav: Nav; open: LabOpen }) {
  if (open?.mode === 'items') return <div><button type="button" className="link more-back" onClick={() => nav.go('more')}>返回更多</button><LabList api={api} snap={snap} nav={nav} initialView="items" /></div>;
  if (open?.mode === 'stats') return <div><button type="button" className="link more-back" onClick={() => nav.go('stats')}>返回健康統計</button><LabStatistics snap={statsSnap} nav={nav} /></div>;
  if (open?.mode === 'detail') {
    const report = snap.labReports.find((r) => r.id === open.id);
    if (report) return <ReportDetail api={api} snap={snap} nav={nav} report={report} />;
  }
  if (open?.mode === 'form') {
    const report = open.id ? (snap.labReports.find((r) => r.id === open.id) ?? null) : null;
    return <ReportForm api={api} snap={snap} nav={nav} report={report} initialDate={open.date} />;
  }
  return <LabList api={api} snap={snap} statsSnap={statsSnap} nav={nav} />;
}

// ───────────── 列表 ─────────────

function LabList({ api, snap, statsSnap = snap, nav, initialView = 'reports' }: { api: HealthApi; snap: HealthSnapshot; statsSnap?: HealthSnapshot; nav: Nav; initialView?: 'reports' | 'trend' | 'items' }) {
  const [view, setView] = useState<'reports' | 'trend' | 'items'>(initialView);
  return (
    <div className="vital">
      <button className="primary big full" onClick={() => nav.lab({ mode: 'form', id: null })}>
        🧪 新增檢驗報告
      </button>
      <div className="chips">
        {(
          [
            ['reports', '報告'],
            ['trend', '各項趨勢'],
            ['items', '項目清單'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} className={view === k ? 'active' : ''} onClick={() => setView(k)}>
            {label}
          </button>
        ))}
      </div>
      {view === 'reports' && <ReportList snap={statsSnap} nav={nav} />}
      {view === 'trend' && <ItemTrend snap={statsSnap} nav={nav} />}
      {view === 'items' && <ItemsCard api={api} snap={snap} />}
    </div>
  );
}

function abnormalCount(snap: HealthSnapshot, reportId: string) {
  const judges = resultsOf(snap, reportId).map((r) => judgeLab(r, itemOf(snap, r.item)));
  return { warn: judges.filter((j) => j?.level === 'warn').length, bad: judges.filter((j) => j?.level === 'bad').length, unknown: judges.filter((j) => !j).length, n: judges.length };
}

function LinkedMeasurements({ snap, reportId }: { snap: HealthSnapshot; reportId: string }) {
  const body = snap.body.filter((entry) => entry.labReportId === reportId);
  const occ = snap.occ.filter((entry) => entry.labReportId === reportId);
  const bp = snap.bp.filter((entry) => entry.labReportId === reportId);
  if (!body.length && !occ.length && !bp.length) return null;
  return <div className="lab-linked-measurements"><h3>健檢量測</h3><ul>
    {body.map((entry) => <li key={entry.id}>體重 {entry.kg} kg</li>)}
    {occ.map((entry) => <li key={entry.id}>{entry.item} {entry.value} {snap.items.find((item) => item.name === entry.item)?.unit}</li>)}
    {bp.map((entry) => <li key={entry.id}>血壓 {entry.systolic}/{entry.diastolic} mmHg{entry.pulse != null && ` ・ 脈搏 ${entry.pulse}`}</li>)}
  </ul></div>;
}

function ReportList({ snap, nav }: { snap: HealthSnapshot; nav: Nav }) {
  const reports = [...snap.labReports].reverse();
  if (!reports.length) return <p className="muted center-text">還沒有檢驗報告</p>;
  return (
    <section className="card">
      <ul className="timeline">
        {reports.map((rep) => {
          const c = abnormalCount(snap, rep.id);
          const bad = c.warn + c.bad;
          return (
            <li key={rep.id} onClick={() => nav.lab({ mode: 'detail', id: rep.id })}>
              <span className="tl-time">{showDate(rep.date)}</span>
              <span className="tl-main">
                <span className="tl-value">{rep.kind}</span> <span className="tl-name">{rep.place ?? ''}</span>
                <div className="tl-extra">{c.n} 項</div>
              </span>
              {bad > 0 ? <Badge judge={{ level: c.bad ? 'bad' : 'warn', label: `${bad} 項異常` }} /> : c.unknown ? <small className="muted">{c.unknown} 項未判讀</small> : c.n > 0 && <Badge judge={{ level: 'ok', label: '都正常' }} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ───────────── 一份報告 ─────────────

function ReportDetail({ api, snap, nav, report }: { api: HealthApi; snap: HealthSnapshot; nav: Nav; report: LabReport }) {
  const results = resultsOf(snap, report.id);
  const remove = async () => {
    if (!confirm('確定要刪除這份報告和裡面所有的結果嗎？')) return;
    const ok = await api.run((s) => s.deleteLabReport(report, snap.labResults).then(() => true));
    if (ok) nav.closeLab();
  };
  return (
    <div className="vital">
      <section className="card">
        <div className="sum-head">
          <h2>
            🧪 {report.kind} {report.place && <span className="muted">· {report.place}</span>}
          </h2>
          <span className="muted small">檢驗日期 {showDate(report.date)}</span>
        </div>
        {report.note && <p className="small muted">📝 {report.note}</p>}
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>項目</th>
                <th>結果</th>
                <th>正常範圍</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {results.map((r) => {
                const item = itemOf(snap, r.item);
                const range = rangeOf(r, item);
                return (
                  <tr key={r.id}>
                    <td>
                      {r.item}
                      {r.date && r.date !== report.date && <div className="tl-extra">{showDate(r.date)}</div>}
                      {r.note && <div className="tl-extra">{r.note}</div>}
                    </td>
                    <td className="num">{showResult(r, item)}</td>
                    <td className="num muted small">
                      {item?.type === '文字' ? '' : rangeText(range.low, range.high)}
                      {!range.fromReport && (range.low != null || range.high != null) && <div className="tl-extra">預設</div>}
                    </td>
                    <td className="num">
                      <Badge judge={judgeLab(r, item)} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <LinkedMeasurements snap={snap} reportId={report.id} />
        <div className="card-actions">
          <button className="primary" onClick={() => nav.closeLab({ mode: 'form', id: report.id })}>
            修改
          </button>
          <button onClick={() => nav.closeLab()}>回去</button>
          <button className="danger" onClick={remove} disabled={api.busy}>
            刪除
          </button>
        </div>
      </section>
      <p className="muted small">正常範圍：有填報告上印的就用報告的，沒有才用項目清單的預設（標「預設」）。</p>
    </div>
  );
}

// ───────────── 新增 / 修改報告 ─────────────

interface Row {
  key: string;
  id?: string;
  item: string;
  value: string;
  refLow: string;
  refHigh: string;
  interpretation?: LabInterpretation | null;
  note?: string;
  date?: string | null;
}

const str = (n: number | null) => (n == null ? '' : String(n));
let rowSeq = 0;
const newRow = (item: string, refLow: number | null = null, refHigh: number | null = null, extra: Partial<Row> = {}): Row => ({
  key: `r${++rowSeq}`,
  item,
  value: '',
  refLow: str(refLow),
  refHigh: str(refHigh),
  ...extra,
});

function LabPaste({ api, items, onApply }: { api: HealthApi; items: LabItem[]; onApply: (rows: Row[]) => void }) {
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<(LabPasteEntry & { target: string; newName: string; newCategory: string; type: LabItem['type'] })[]>([]);
  const [error, setError] = useState('');
  const prepare = () => {
    setError('');
    const parsed = parseLabPaste(text);
    setPreview(parsed.map((entry) => {
      const matched = resolveLabItem(items, entry.name, entry.category || null);
      const category = entry.category || defaultLabCategory(entry.name) || '';
      return { ...entry, target: matched?.name ?? '', newName: /^尿/.test(category) && !/^尿/.test(entry.name) ? `尿${entry.name}` : entry.name,
        newCategory: category, type: category !== '影像／其他檢查' && Number.isFinite(parseLabNumber(entry.value).value) ? '數字' : '文字' };
    }));
    if (!parsed.length) setError('找不到可貼上的項目，請確認有項目與結果欄。');
  };
  const update = (index: number, patch: Partial<(typeof preview)[number]>) => setPreview((list) => list.map((row, i) => i === index ? { ...row, ...patch } : row));
  const apply = async () => {
    const mappings = preview.map((row) => ({ source: row.name, item: row.target === '$new' ? row.newName.trim() : row.target,
      category: row.newCategory, type: row.type, create: row.target === '$new' }));
    if (mappings.some((mapping) => !mapping.item || (mapping.create && !mapping.category.trim()))) return setError('請逐筆選擇對應項目，新項目須有名稱與分類。');
    if (new Set(mappings.map((mapping) => mapping.item)).size !== mappings.length) return setError('同一報告有重複的項目，請先調整對應。');
    const incoming: Row[] = [];
    for (let i = 0; i < preview.length; i++) {
      const row = preview[i], mapping = mappings[i];
      const type = mapping.create ? mapping.type : items.find((item) => item.name === mapping.item)?.type;
      if (type === '數字' && !Number.isFinite(parseLabNumber(row.value).value)) return setError(`${row.name} 的結果不是數字，請確認對應項目。`);
      const range = parseLabRange(row.range);
      if (range.low != null && range.high != null && range.low > range.high) return setError(`${row.name} 的範圍上下限不正確。`);
      incoming.push(newRow(mapping.item, range.low, range.high, { value: row.value, interpretation: row.interpretation,
        note: [row.note, row.range && `參考範圍：${row.range}`].filter(Boolean).join('；') }));
    }
    const saved = await api.run((store) => store.applyLabPasteMappings(mappings));
    if (saved) onApply(incoming);
  };
  return <div className="lab-paste">
    <label className="field">從 Excel／試算表貼上（項目、結果、範圍；可在第一欄加入分類）<textarea rows={5} value={text} placeholder={'項目\t結果\t範圍\n空腹血糖\t95\t70–99'} onChange={(event) => { setText(event.target.value); setPreview([]); setError(''); }} /></label>
    <button type="button" onClick={prepare} disabled={!text.trim()}>預覽貼上資料</button>
    {preview.length > 0 && <><p className="hint">確認區段和對應項目後加入報告。新寫法會記為別名。</p><ul className="lab-rows">{preview.map((entry, index) => <li key={index}>
      <strong>{entry.category && `${entry.category} ・ `}{entry.name}　{entry.value}</strong>{entry.range && <small className="muted"> ・ {entry.range}</small>}
      <label className="field">對應項目<select value={entry.target} onChange={(event) => update(index, { target: event.target.value })}><option value="">請選擇</option>{items.map((item) => <option key={item.id} value={item.name}>{item.category}／{item.name}</option>)}<option value="$new">＋ 新增檢驗項目</option></select></label>
      {entry.target === '$new' && <div className="form-grid"><label className="field">名稱<input value={entry.newName} onChange={(e) => update(index, { newName: e.target.value })} /></label><label className="field">分類<input value={entry.newCategory} list="lab-paste-categories" onChange={(e) => update(index, { newCategory: e.target.value })} /></label><label className="field">結果類型<select value={entry.type} onChange={(e) => update(index, { type: e.target.value as LabItem['type'] })}><option>數字</option><option>文字</option></select></label></div>}
      <button type="button" className="link" onClick={() => setPreview((rows) => rows.filter((_, i) => index !== i))}>移除此列</button>
    </li>)}</ul><datalist id="lab-paste-categories">{labCategories(items).map((category) => <option key={category} value={category} />)}</datalist>
      <button type="button" className="primary" disabled={api.busy} onClick={() => void apply()}>確認加入 {preview.length} 項</button></>}
    {error && <p className="msg warn" role="alert">{error}</p>}
  </div>;
}

/** 新增報告時先列出的項目：上一次同種類報告做過的（範圍一起帶入）；沒有就列出全部項目 */
function templateRows(snap: HealthSnapshot, kind: LabKind): Row[] {
  const last = [...snap.labReports].reverse().find((r) => r.kind === kind) ?? snap.labReports[snap.labReports.length - 1];
  if (last) {
    const rows = resultsOf(snap, last.id)
      .filter((r) => itemOf(snap, r.item))
      .map((r) => newRow(r.item, r.refLow, r.refHigh));
    if (rows.length) return rows;
  }
  return snap.labItems.map((i) => newRow(i.name));
}

function ReportForm({ api, snap, nav, report, initialDate }: { api: HealthApi; snap: HealthSnapshot; nav: Nav; report: LabReport | null; initialDate?: string }) {
  const existing = report ? resultsOf(snap, report.id) : [];
  const [date, setDate] = useState(report?.date ?? initialDate ?? todayKey());
  const [personId, setPersonId] = useState(report?.personId ?? null);
  const [kind, setKindRaw] = useState<LabKind>(report?.kind ?? '健檢');
  const [place, setPlace] = useState(report?.place ?? '');
  const [note, setNote] = useState(report?.note ?? '');
  const [rows, setRows] = useState<Row[]>(() =>
    report
      ? existing.map((r) => newRow(r.item, r.refLow, r.refHigh, { id: r.id, value: formatLabValue(r), interpretation: r.interpretation, note: r.note ?? '', date: r.date }))
      : templateRows(healthForPerson(snap, null), '健檢'),
  );
  const [touched, setTouched] = useState(!!report);
  const [adding, setAdding] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [paste, setPaste] = useState(false);
  const id = report?.id;
  const body = id ? snap.body.find((entry) => entry.labReportId === id) : undefined;
  const bp = id ? snap.bp.find((entry) => entry.labReportId === id) : undefined;
  const heightName = snap.items.find((item) => item.code === 'height')?.name ?? '身高';
  const occ = (name: string) => id ? snap.occ.find((entry) => entry.labReportId === id && entry.item === name)?.value : null;
  const [measure, setMeasure] = useState({ kg: str(body?.kg ?? null), height: str(occ(heightName) ?? null), waist: str(occ('腰圍') ?? null),
    systolic: str(bp?.systolic ?? null), diastolic: str(bp?.diastolic ?? null), pulse: str(bp?.pulse ?? null) });
  const placeOptions = new Set(labOrganizationOptions(snap.organizations));
  const organizations = [...placeOptions, ...snap.organizations.filter((org) => !placeOptions.has(org))];

  // 新增時換種類：還沒填東西的話，換成那個種類上一次的項目
  const setKind = (k: LabKind) => {
    setKindRaw(k);
    if (!touched) setRows(templateRows(healthForPerson(snap, personId), k));
  };
  const changePerson = (id: string | null) => {
    setPersonId(id);
    if (!touched) setRows(templateRows(healthForPerson(snap, id), kind));
  };
  const update = (key: string, patch: Partial<Row>) => {
    setTouched(true);
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };
  const categories = labCategories(snap.labItems);
  const activeCategory = category && categories.includes(category) ? category : null;
  const matches = (item: LabItem) => (!activeCategory || item.category === activeCategory) && labItemMatches(item, query);
  const visibleRows = rows.filter((r) => { const item = itemOf(snap, r.item); return item && matches(item); });
  const unused = snap.labItems.filter((i) => matches(i) && !rows.some((r) => r.item === i.name));
  const selectedItem = unused.find((i) => i.name === adding);
  const filled = rows.filter((r) => r.value.trim() || r.interpretation).length;

  const save = async () => {
    const input: LabResultInput[] = [];
    for (const r of rows) {
      const item = itemOf(snap, r.item);
      if (!item) continue;
      const lo = parseNum(r.refLow);
      const hi = parseNum(r.refHigh);
      const number = item.type === '數字' ? parseLabNumber(r.value) : { value: null, qualifier: null };
      if ([lo, hi, number.value].some((x) => Number.isNaN(x))) return api.showToast({ kind: 'error', text: `${r.item} 要填數字` });
      input.push({ id: r.id, item: r.item, value: number.value, qualifier: number.qualifier, text: item.type === '文字' ? r.value.trim() || null : null, refLow: lo, refHigh: hi,
        interpretation: r.interpretation ?? null, note: r.note || null, date: r.date ?? null });
    }
    const measurements = { kg: parseNum(measure.kg), height: parseNum(measure.height), waist: parseNum(measure.waist), systolic: parseNum(measure.systolic), diastolic: parseNum(measure.diastolic), pulse: parseNum(measure.pulse) };
    if (Object.values(measurements).some((value) => Number.isNaN(value))) return api.showToast({ kind: 'error', text: '健檢量測請填有效數字' });
    const id = await api.run((s) =>
      s.saveLabReport({ date, kind, place: place || null, note: note || null, personId, measurements }, input, snap.labItems, report ? { report, results: existing } : undefined),
    );
    if (id) {
      api.showToast({ kind: 'info', text: report ? '已修改' : `已新增報告（${input.filter((r) => r.value != null || r.text || r.interpretation).length} 項）` });
      nav.closeLab({ mode: 'detail', id });
    }
  };

  return (
    <div className="lab-form">
      <section className="card">
        <h2>{report ? '修改檢驗報告' : '新增檢驗報告'}</h2>
        <RecordPersonField people={snap.people} value={personId} onChange={changePerson} />
        <div className="form-grid lab-report-fields">
          <label className="field">
            檢驗日期
            <input type="date" value={date} max={todayKey()} onChange={(e) => setDate(e.target.value)} />
          </label>
          <OrganizationPicker label="醫院／診所" value={place || null} busy={api.busy}
            organizations={organizations} eligible={(org) => placeOptions.has(org)}
            onSelect={(org) => setPlace(org?.name ?? '')} onCreate={async (name) => {
              const saved = await api.run((store) => store.addLabOrganization(name));
              if (!saved) return false;
              setPlace(saved);
              return true;
            }} />
        </div>
        <div className="field">
          種類
          <Choice options={LAB_KINDS} value={kind} onChange={setKind} />
        </div>
        <label className="field">
          備註
          <input value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </section>

      <section className="card">
        <h2>結果（已填 {filled} 項）</h2>
        <p className="muted small">沒填結果的項目不會存。正常範圍填報告上印的；空白就用項目清單的預設。</p>
        <div className="card-actions"><button type="button" onClick={() => setPaste(!paste)}>{paste ? '收起貼上表格' : '貼上表格'}</button></div>
        {paste && <LabPaste api={api} items={snap.labItems} onApply={(incoming) => {
          setTouched(true);
          setRows((old) => {
            const next = [...old];
            for (const row of incoming) {
              const index = next.findIndex((item) => item.item === row.item);
              if (index >= 0) next[index] = { ...next[index], ...row, key: next[index].key, id: next[index].id };
              else next.push(row);
            }
            return next;
          });
          setPaste(false); setQuery(''); setCategory(null);
        }} />}
        <input className="note-input" type="search" placeholder="搜尋項目名稱或別名" value={query} onChange={(event) => { setQuery(event.target.value); setAdding(''); }} />
        {categories.length > 0 && <div className="chips" role="group" aria-label="檢驗項目分類">
          {[null, ...categories].map((option) => (
            <button key={option ?? ''} type="button" className={activeCategory === option ? 'active' : undefined}
              aria-pressed={activeCategory === option} onClick={() => { setCategory(option); setAdding(''); }}>
              {option ?? '全部項目'}
            </button>
          ))}
        </div>}
        <ul className="lab-rows">
          {visibleRows.map((r) => {
            const item = itemOf(snap, r.item);
            if (!item) return null;
            const number = item.type === '數字' ? parseLabNumber(r.value) : { value: null, qualifier: null };
            const v = number.value;
            const judge =
              r.value.trim() && !Number.isNaN(v)
                ? judgeLab({ value: v, qualifier: number.qualifier, interpretation: r.interpretation, text: item.type === '文字' ? r.value : null, refLow: parseNum(r.refLow) ?? null, refHigh: parseNum(r.refHigh) ?? null }, item)
                : null;
            return (
              <li key={r.key} className={r.value.trim() ? 'has' : ''}>
                <div className="lab-row-head">
                  <span className="lab-name">
                    {item.name} {item.unit && <span className="muted small">{item.unit}</span>}
                  </span>
                  <Badge judge={judge} />
                  <button className="icon-small" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} aria-label={`拿掉 ${item.name}`}>
                    ✕
                  </button>
                </div>
                {item.type === '文字' ? (
                  <><Choice options={item.options} value={r.value || null} onChange={(o) => update(r.key, { value: r.value === o ? '' : o })} /><input placeholder="文字結果" value={r.value} onChange={(e) => update(r.key, { value: e.target.value })} /></>
                ) : (
                  <div className="lab-row-inputs">
                    <input type="text" placeholder="結果（可填 < 或 >）" value={r.value} onChange={(e) => update(r.key, { value: e.target.value })} />
                    <span className="muted small">範圍</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="any"
                      className="narrow"
                      placeholder={item.refLow != null ? String(item.refLow) : '下限'}
                      value={r.refLow}
                      onChange={(e) => update(r.key, { refLow: e.target.value })}
                      aria-label="正常範圍下限"
                    />
                    –
                    <input
                      type="number"
                      inputMode="decimal"
                      step="any"
                      className="narrow"
                      placeholder={item.refHigh != null ? String(item.refHigh) : '上限'}
                      value={r.refHigh}
                      onChange={(e) => update(r.key, { refHigh: e.target.value })}
                      aria-label="正常範圍上限"
                    />
                  </div>
                )}
                <details className="lab-result-extra" open={!!(r.value || r.interpretation || r.note)}><summary className="muted small">報告判讀與備註</summary><div className="form-grid">
                  <label className="field">報告判讀<select value={r.interpretation ?? ''} onChange={(e) => update(r.key, { interpretation: (e.target.value || null) as LabInterpretation | null })}><option value="">依範圍判斷</option>{LAB_INTERPRETATIONS.map((value) => <option key={value}>{value}</option>)}</select></label>
                  <label className="field">備註／參考範圍原文<input value={r.note ?? ''} onChange={(e) => update(r.key, { note: e.target.value })} /></label>
                </div></details>
              </li>
            );
          })}
        </ul>
        {unused.length > 0 && (
          <div className="row">
            <select value={selectedItem?.name ?? ''} onChange={(e) => setAdding(e.target.value)} aria-label="加項目">
              <option value="">加其他項目⋯</option>
              {unused.map((i) => (
                <option key={i.id} value={i.name}>
                  {i.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!selectedItem}
              onClick={() => {
                if (!selectedItem) return;
                setTouched(true);
                setRows((rs) => [...rs, newRow(selectedItem.name)]);
                setAdding('');
              }}
            >
              加入
            </button>
          </div>
        )}
        <p className="muted small">清單裡沒有的項目，先到「項目清單」新增。</p>
      </section>
      <section className="card"><h2>健檢量測（選填）</h2><p className="hint">數值會記到既有健康紀錄，並連結這份報告。</p>
        <div className="form-grid">{([['kg', '體重 kg'], ['height', '身高 cm'], ['waist', '腰圍 cm'], ['systolic', '收縮壓'], ['diastolic', '舒張壓'], ['pulse', '脈搏']] as const).map(([key, label]) => <label key={key} className="field">{label}<input inputMode="decimal" type="number" step="any" value={measure[key]} onChange={(event) => setMeasure((old) => ({ ...old, [key]: event.target.value }))} /></label>)}</div>
      </section>
      <div className="sticky-form-actions">
        <button className="primary" onClick={save} disabled={api.busy}>
          儲存
        </button>
        <button onClick={() => nav.closeLab(report ? { mode: 'detail', id: report.id } : undefined)}>取消</button>
      </div>
    </div>
  );
}

// ───────────── 各項趨勢 ─────────────

function LabStatistics({ snap, nav }: { snap: HealthSnapshot; nav: Nav }) {
  const [trend, setTrend] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [category, setCategory] = useState('');
  const [query, setQuery] = useState('');
  const reports = [...snap.labReports].sort((a, b) => a.date.localeCompare(b.date) || a.rowNumber - b.rowNumber);
  const results = new Map<string, LabResult[]>();
  for (const result of snap.labResults) {
    const key = `${result.item}\u0000${result.reportId}`;
    results.set(key, [...(results.get(key) ?? []), result]);
  }
  const names = new Set(snap.labResults.map((row) => row.item));
  const items = snap.labItems.filter((item) => names.has(item.name) && (showAll || item.important) && (!category || item.category === category) && labItemMatches(item, query));
  return <>
    <div className="seg lab-stat-tabs"><button type="button" className={trend == null ? 'active' : ''} onClick={() => setTrend(null)}>歷年對照表</button><button type="button" className={trend != null ? 'active' : ''} onClick={() => { if (trend == null) setTrend(''); }}>各項趨勢</button></div>
    {trend != null ? <ItemTrend key={trend} snap={snap} nav={nav} initialName={trend} /> : <section className="card">
      <h2>歷年對照表</h2>
      <div className="card-actions"><button type="button" className={!showAll ? 'primary' : ''} onClick={() => setShowAll(false)}>重點項目</button><button type="button" className={showAll ? 'primary' : ''} onClick={() => setShowAll(true)}>全部項目</button></div>
      <div className="form-grid"><label className="field">分類<select value={category} onChange={(e) => setCategory(e.target.value)}><option value="">全部分類</option>{labCategories(snap.labItems).map((entry) => <option key={entry}>{entry}</option>)}</select></label><label className="field">搜尋<input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="名稱或別名" /></label></div>
      {reports.length && items.length ? <div className="table-wrap lab-comparison-wrap"><table className="data-table lab-comparison"><thead><tr><th scope="col">項目</th>{reports.map((report) => <th scope="col" key={report.id}>{showDate(report.date)}<small>{report.place ?? report.kind}</small></th>)}</tr></thead><tbody>
        {items.map((item) => <tr key={item.id}><th scope="row"><button className="link" onClick={() => setTrend(item.name)}>{item.name}</button>{item.unit && <small>{item.unit}</small>}</th>{reports.map((report) => <td key={report.id}>{(results.get(`${item.name}\u0000${report.id}`) ?? []).map((result) => <button className="link lab-comparison-result" key={result.id} onClick={() => nav.lab({ mode: 'detail', id: report.id })}><span>{showResult(result, item)}</span><Badge judge={judgeLab(result, item)} /></button>)}{!results.has(`${item.name}\u0000${report.id}`) && '—'}</td>)}</tr>)}
      </tbody></table></div> : <p className="muted">{!reports.length ? '目前沒有健檢報告。' : '沒有符合的項目，可切換全部項目。'}</p>}
    </section>}
  </>;
}

function ItemTrend({ snap, nav, initialName }: { snap: HealthSnapshot; nav: Nav; initialName?: string }) {
  const counts = new Map<string, number>();
  for (const result of snap.labResults) counts.set(result.item, (counts.get(result.item) ?? 0) + 1);
  const withData = snap.labItems.filter((item) => counts.has(item.name));
  const [selected, setSelected] = useState<string[]>(() => {
    const initial = withData.find((item) => item.name === initialName)
      ?? [...withData].sort((a, b) => (counts.get(b.name) ?? 0) - (counts.get(a.name) ?? 0))[0];
    return initial ? [initial.id] : [];
  });
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const period = useStatsPeriod(0);
  if (!withData.length) return <p className="muted center-text">還沒有檢驗結果</p>;
  const selectedItems = selected.flatMap((id) => withData.filter((item) => item.id === id));
  const choices = query.trim() ? withData.filter((item) => !selected.includes(item.id) && labItemMatches(item, query)) : [];
  const pick = (id: string) => {
    setSelected((current) => current.includes(id) ? current : [...current, id]);
    setQuery('');
    input.current?.focus();
  };
  // （2026-12-30 使用者決定：搜尋多選檢驗項目，每項各自顯示趨勢與歷次結果。）
  return <>
    <section className="card people-picker lab-trend-picker">
      <label className="field">搜尋檢驗項目<input ref={input} type="search" placeholder="輸入名稱或英文縮寫" value={query}
        onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && choices.length) {
            event.preventDefault();
            pick(choices[0].id);
          }
        }} /></label>
      {query.trim() && (choices.length ? <div className="people-choices" aria-label="符合的檢驗項目">
        {choices.map((item) => <button type="button" key={item.id} onClick={() => pick(item.id)}>{item.name}<span aria-hidden="true">＋</span></button>)}
      </div> : <p className="muted small" role="status">沒有符合的未選項目</p>)}
      {selectedItems.length > 0 && <ul className="selected-people" aria-label="已選檢驗項目">
        {selectedItems.map((item) => <li key={item.id}>{item.name}
          <button type="button" className="link" aria-label={`移除${item.name}`} onClick={() => setSelected((current) => current.filter((id) => id !== item.id))}>×</button>
        </li>)}
      </ul>}
    </section>
    {selectedItems.length ? <>
      <section className="card"><StatsPeriodHeading period={period} title="統計期間" /></section>
      {selectedItems.map((item) => <LabItemTrend key={item.id} snap={snap} nav={nav} item={item} period={period} />)}
    </> : <p className="muted">請搜尋並選取檢驗項目</p>}
  </>;
}

function LabItemTrend({ snap, nav, item, period }: { snap: HealthSnapshot; nav: Nav; item: LabItem; period: ReturnType<typeof useStatsPeriod> }) {
  const [attentionOnly, setAttentionOnly] = useState(false);
  const reportOf = (id: string) => snap.labReports.find((r) => r.id === id);
  const dateOf = (r: LabResult) => r.date ?? reportOf(r.reportId)?.date ?? '';
  const list = snap.labResults.filter((r) => r.item === item.name).sort((a, b) => dateOf(a).localeCompare(dateOf(b)));
  const records = list.filter((result) => period.contains(startOfDay(dateOf(result))));
  const shown = attentionOnly ? records.filter((result) => {
    const level = judgeLab(result, item)?.level;
    return level === 'warn' || level === 'bad';
  }) : records;
  const latest = list[list.length - 1];
  const numericTrend = item.type === '數字' && item.category !== '影像／其他檢查';
  const pts = records.filter((r) => r.value != null && dateOf(r)).map((r) => ({ time: startOfDay(dateOf(r)) + 12 * 3600e3, value: r.value!, qualifier: r.qualifier, label: showDate(dateOf(r)) }));
  const refs = [
    ...(item.refLow != null ? [{ value: item.refLow, label: `下限 ${item.refLow}` }] : []),
    ...(item.refHigh != null ? [{ value: item.refHigh, label: `上限 ${item.refHigh}` }] : []),
  ];
  return (
      <section className="card lab-item-trend">
        <h2>{item.name}</h2>
        {latest && <><h3>最近結果</h3><div className="big-num">{showResult(latest, item)} <Badge judge={judgeLab(latest, item)} /></div><p className="muted small">{showDate(dateOf(latest))}・參考範圍 {item.type === '文字' ? '依文字判斷' : rangeText(rangeOf(latest, item).low, rangeOf(latest, item).high) || '未設定'}</p></>}
        {numericTrend && <>
          <TrendChart points={pts} unit={item.unit} format={(v) => String(Number(v.toFixed(2)))} refs={refs} dateRange={period.range} />
          <p className="muted small">虛線是項目清單的預設範圍；每次報告印的範圍可能不同，以下表為準。</p>
        </>}
        <div className="chart-head"><h3>歷次結果</h3><div className="seg"><button type="button" className={!attentionOnly ? 'active' : ''} onClick={() => setAttentionOnly(false)}>全部</button><button type="button" className={attentionOnly ? 'active' : ''} onClick={() => setAttentionOnly(true)}>只看需注意</button></div></div>
        {!shown.length && <p className="muted small">這段期間沒有符合的結果</p>}
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>檢驗日期</th>
                <th>結果</th>
                <th>正常範圍</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {[...shown].reverse().map((r) => {
                const range = rangeOf(r, item);
                return (
                  <tr key={r.id} onClick={() => nav.lab({ mode: 'detail', id: r.reportId })} title="看這份報告">
                    <td className="nowrap">{showDate(dateOf(r))}</td>
                    <td className="num">{showResult(r, item)}</td>
                    <td className="num muted small">{item.type === '文字' ? '' : rangeText(range.low, range.high)}</td>
                    <td className="num">
                      <Badge judge={judgeLab(r, item)} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
  );
}

// ───────────── 項目清單 ─────────────

function ItemsCard({ api, snap }: { api: HealthApi; snap: HealthSnapshot }) {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <section className="card">
      <h2>檢驗項目清單</h2>
      <p className="muted small">預設範圍是成人的一般參考值，報告上有印範圍時會優先用報告的。可以自己新增、修改。</p>
      <ul className="order-list">
        {snap.labItems.map((i) =>
          editing === i.id ? (
            <LabItemEditor key={i.id} api={api} snap={snap} item={i} onDone={() => setEditing(null)} />
          ) : (
            <li key={i.id}>
              <span className="grow">
                {i.name} {i.unit && <span className="muted small">（{i.unit}）</span>}
                <div className="tl-extra">
                  {i.category} · {i.important && '重點 · '}{i.aliases?.length ? `別名：${i.aliases.join('、')} · ` : ''}
                  {i.type === '文字'
                    ? `選項：${i.options.join('、')}${i.badOptions.length ? `；異常：${i.badOptions.join('、')}` : ''}`
                    : rangeText(i.refLow, i.refHigh) || '沒有預設範圍'}
                  {(i.redLow != null || i.redHigh != null) && `；明顯異常：${[i.redLow != null && `< ${i.redLow}`, i.redHigh != null && `≥ ${i.redHigh}`].filter(Boolean).join('、')}`}
                </div>
              </span>
              <button className="link" onClick={() => setEditing(i.id)}>
                修改
              </button>
            </li>
          ),
        )}
        {editing === 'new' && <LabItemEditor api={api} snap={snap} item={null} onDone={() => setEditing(null)} />}
      </ul>
      {editing !== 'new' && <button onClick={() => setEditing('new')}>＋ 新增項目</button>}
    </section>
  );
}

function LabItemEditor({ api, snap, item, onDone }: { api: HealthApi; snap: HealthSnapshot; item: LabItem | null; onDone: () => void }) {
  const categoryListId = useId();
  const [v, setV] = useState({
    name: item?.name ?? '',
    category: item?.category ?? '',
    unit: item?.unit ?? '',
    type: item?.type ?? ('數字' as const),
    refLow: str(item?.refLow ?? null),
    refHigh: str(item?.refHigh ?? null),
    redLow: str(item?.redLow ?? null),
    redHigh: str(item?.redHigh ?? null),
    options: item?.options.join(',') ?? '',
    warnOptions: item?.warnOptions.join(',') ?? '',
    badOptions: item?.badOptions.join(',') ?? '',
    aliases: item?.aliases?.join(',') ?? '',
  });
  const [important, setImportant] = useState(item?.important ?? false);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((s) => ({ ...s, [k]: e.target.value }));
  const split = (t: string) =>
    t
      .split(/[,，、]/)
      .map((x) => x.trim())
      .filter(Boolean);
  const save = async () => {
    const nums = [v.refLow, v.refHigh, v.redLow, v.redHigh].map(parseNum);
    if (nums.some((n) => Number.isNaN(n))) return api.showToast({ kind: 'error', text: '範圍要填數字' });
    const input: LabItemInput = {
      name: v.name,
      category: v.category,
      unit: v.unit,
      type: v.type,
      refLow: nums[0],
      refHigh: nums[1],
      redLow: nums[2],
      redHigh: nums[3],
      options: v.type === '文字' ? split(v.options) : [],
      warnOptions: v.type === '文字' ? split(v.warnOptions) : [],
      badOptions: v.type === '文字' ? split(v.badOptions) : [],
      aliases: split(v.aliases), important,
    };
    const ok = await api.run((s) => (item ? s.updateLabItem(item, input, snap.labItems) : s.addLabItem(input, snap.labItems)).then(() => true));
    if (ok) onDone();
  };
  const remove = async () => {
    if (!item || !confirm(`確定要刪除「${item.name}」嗎？`)) return;
    const ok = await api.run((s) => s.deleteLabItem(item, snap.labResults).then(() => true));
    if (ok) onDone();
  };
  return (
    <li className="editor">
      <div className="form-grid">
        <label className="field">
          名稱
          <input value={v.name} onChange={set('name')} autoFocus={!item} />
        </label>
        <label className="field">
          單位
          <input value={v.unit} onChange={set('unit')} />
        </label>
        <label className="field">
          分類
          <input value={v.category} onChange={set('category')} list={categoryListId} placeholder={LAB_UNCATEGORIZED} />
          <datalist id={categoryListId}>
            {[...new Set([...labCategories(snap.labItems), LAB_UNCATEGORIZED])].map((category) => <option key={category} value={category} />)}
          </datalist>
        </label>
      </div>
      <label className="field">別名（逗號分隔）<input value={v.aliases} onChange={set('aliases')} /></label>
      <label className="field"><input type="checkbox" checked={important} onChange={(event) => setImportant(event.target.checked)} /> 重點項目</label>
      <div className="field">
        結果是
        <Choice options={['數字', '文字'] as const} value={v.type} onChange={(t) => setV((s) => ({ ...s, type: t }))} />
      </div>
      {v.type === '數字' ? (
        <div className="form-grid">
          <label className="field">
            正常範圍下限
            <input type="number" step="any" value={v.refLow} onChange={set('refLow')} />
          </label>
          <label className="field">
            正常範圍上限
            <input type="number" step="any" value={v.refHigh} onChange={set('refHigh')} />
          </label>
          <label className="field">
            低於這個算明顯異常（紅）
            <input type="number" step="any" value={v.redLow} onChange={set('redLow')} />
          </label>
          <label className="field">
            高於或等於這個算明顯異常（紅）
            <input type="number" step="any" value={v.redHigh} onChange={set('redHigh')} />
          </label>
        </div>
      ) : (
        <>
          <label className="field">
            選項（用逗號分開）
            <input value={v.options} onChange={set('options')} placeholder="例：陰性,陽性" />
          </label>
          <label className="field">
            算「注意」的選項（黃）
            <input value={v.warnOptions} onChange={set('warnOptions')} placeholder="例：±" />
          </label>
          <label className="field">
            算「異常」的選項（紅）
            <input value={v.badOptions} onChange={set('badOptions')} placeholder="例：陽性" />
          </label>
        </>
      )}
      {item && <p className="muted small">改名稱的話，已記的結果也會一起改。</p>}
      <div className="sticky-form-actions">
        <button className="primary" onClick={save} disabled={api.busy || !v.name.trim()}>
          儲存
        </button>
        <button onClick={onDone}>取消</button>
        {item && !item.code && (
          <button className="danger" onClick={remove}>
            刪除
          </button>
        )}
      </div>
    </li>
  );
}
