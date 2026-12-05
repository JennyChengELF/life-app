import type { IconName } from '@life/ui/icon';
import { MoreMenuRow, VersionMenuRow } from '@life/ui/more-menu-row';

export type PeriodMoreKey = 'cycle' | 'reminders' | 'conditions' | 'data' | 'issues';
const ITEMS: { key: PeriodMoreKey; icon: IconName; label: string; note: string }[] = [
  { key: 'cycle', icon: 'calendar', label: '週期與預測設定', note: '預設週期、經期、排卵與易孕期' },
  { key: 'reminders', icon: 'alert', label: '提醒設定', note: '經期將至、開始日詢問與用品提醒' },
  { key: 'conditions', icon: 'heartPulse', label: '身體狀況項目', note: '顯示、新增、改名與停用' },
];

export function MoreMenu({ issues, open }: { issues: number; open: (key: PeriodMoreKey) => void }) {
  return (
    <nav className="app-menu-rows" aria-label="更多功能">
      <h2>設定與資料</h2>
      {ITEMS.map((item) => (
        <MoreMenuRow key={item.key} icon={item.icon} title={item.label} detail={item.note} onClick={() => open(item.key)} />
      ))}
      {issues > 0 && <MoreMenuRow icon="alert" title="需要處理的資料" detail={`${issues} 列需要修正`} onClick={() => open('issues')} warn />}
      <MoreMenuRow icon="clipboard" title="資料與試算表" detail="生理期與健康共用資料" onClick={() => open('data')} />
      <VersionMenuRow />
    </nav>
  );
}
