import { useState } from 'react';
import type { ConditionSnapshot, PeriodSettings, PeriodSnapshot } from '@life/db';
import type { PeriodApi } from '../usePeriod';
import { Icon } from '@life/ui/icon';
import { ConditionSettings } from '@life/ui/conditions';

export type PeriodSettingSection = 'cycle' | 'reminders' | 'conditions' | 'data' | 'issues';
export function SettingsView({ api, snap, conditions, section, onBack }: { api: PeriodApi; snap: PeriodSnapshot; conditions: ConditionSnapshot; section: PeriodSettingSection; onBack: () => void }) {
  const [settings, setSettings] = useState<PeriodSettings>(snap.settings);
  const set = <K extends keyof PeriodSettings>(key: K, value: PeriodSettings[K]) => setSettings({ ...settings, [key]: value });
  const save = () => void api.run(async (p) => { await p.saveSettings(settings); return true; }).then((ok) => ok && api.showToast('設定已儲存'));
  const issues = [...snap.issues, ...conditions.issues];
  return <div className="settings">
    <button type="button" className="link more-back" onClick={onBack}><Icon name="left" size={18} /> 返回更多</button>
    {section === 'cycle' && <section className="card"><h2>週期與預測</h2>
      <div className="two-cols"><label className="field">預設週期天數<input type="number" min="1" max="365" value={settings.defaultCycleDays ?? ''} onChange={(e) => set('defaultCycleDays', e.target.value ? Number(e.target.value) : null)} placeholder="資料不足時使用" /></label><label className="field">預設經期天數<input type="number" min="1" max="60" value={settings.defaultPeriodDays ?? ''} onChange={(e) => set('defaultPeriodDays', e.target.value ? Number(e.target.value) : null)} placeholder="資料不足時使用" /></label></div>
      <label className="check"><input type="checkbox" checked={settings.ovulationEnabled} onChange={(e) => set('ovulationEnabled', e.target.checked)} />在月曆顯示估計排卵日與易孕期</label>
      {settings.ovulationEnabled && <label className="field">黃體期天數<input type="number" min="1" max="30" value={settings.lutealPhaseDays} onChange={(e) => set('lutealPhaseDays', Number(e.target.value))} /></label>}
      <p className="muted small">有至少 3 個有效週期間隔後，預測會改用最近最多 6 個實際週期的中間值；你的設定仍會保留。</p>
      <div className="card-actions"><button type="button" className="primary" disabled={api.busy} onClick={save}>儲存設定</button></div>
    </section>}
    {section === 'reminders' && <section className="card"><h2>提醒</h2>
      <label className="check"><input type="checkbox" checked={settings.upcomingReminderEnabled} onChange={(e) => set('upcomingReminderEnabled', e.target.checked)} />經期將至</label>
      {settings.upcomingReminderEnabled && <label className="field">提前幾天<input type="number" min="0" max="30" value={settings.upcomingReminderDaysBefore} onChange={(e) => set('upcomingReminderDaysBefore', Number(e.target.value))} /></label>}
      <label className="check"><input type="checkbox" checked={settings.startDatePromptEnabled} onChange={(e) => set('startDatePromptEnabled', e.target.checked)} />預計開始日詢問是否已經來了</label>
      <label className="check"><input type="checkbox" checked={settings.suppliesReminderEnabled} onChange={(e) => set('suppliesReminderEnabled', e.target.checked)} />提前 3 天提醒準備生理用品</label>
      <p className="muted small">第一版只顯示在生理期 APP，不使用瀏覽器通知或手機推播。</p>
      <div className="card-actions"><button type="button" className="primary" disabled={api.busy} onClick={save}>儲存設定</button></div>
    </section>}
    {section === 'conditions' && <ConditionSettings items={conditions.items} app="period" busy={api.busy}
      run={async (action) => (await api.run(async (_p, c) => { await action(c); return true; })) === true} />}
    {section === 'issues' && <section className="card issues"><h2>試算表有 {issues.length} 列需要修正</h2>{issues.length ? <><p className="muted small">APP 不會自動刪除、合併或改寫這些內容，請依列數回試算表修正。</p>{issues.map((x) => <div className="issue-row" key={`${x.table}-${x.rowNumber}`}><strong>{x.table} 第 {x.rowNumber} 列</strong><ul className="problems">{x.problems.map((p) => <li key={p}>{p}</li>)}</ul></div>)}</> : <p className="muted">目前沒有需要處理的資料。</p>}</section>}
    {section === 'data' && <section className="card"><h2>試算表</h2><div className="editor-actions">{api.periodFileUrl() && <a className="btn" href={api.periodFileUrl()!} target="_blank" rel="noreferrer">開啟生理期試算表</a>}{api.healthFileUrl() && <a className="btn" href={api.healthFileUrl()!} target="_blank" rel="noreferrer">開啟健康試算表</a>}</div><p className="muted small">補舊資料時，一列填一次經期的開始日與結束日即可，其他欄位可留白。</p></section>}
  </div>;
}
