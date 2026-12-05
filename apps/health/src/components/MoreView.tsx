import type { HealthSnapshot } from '@life/db';
import { mismatchFields } from '@life/db';
import { MoreMenuRow, VersionMenuRow } from '@life/ui/more-menu-row';
import type { Nav } from '../App';
import type { HealthSettingSection } from './SettingsView';

/** 健康更多：先顯示功能清單，各設定再進獨立子頁。 */
export function MoreView({ snap, nav, onSettings }: { snap: HealthSnapshot; nav: Nav; onSettings: (section: HealthSettingSection) => void }) {
  const issueCount = snap.issues.length + snap.body.filter((measurement) => mismatchFields(measurement, snap).length > 0).length;
  return (
    <nav className="app-menu-rows" aria-label="更多功能">
      <h2>更多</h2>
      <MoreMenuRow icon="user" title="記錄對象" detail="新增代記人物、顏色與停用" onClick={() => onSettings('people')} />
      <MoreMenuRow icon="clipboard" title="身體狀況項目" detail="名稱、分類、填寫參考與排序" onClick={() => nav.go('conditionItems')} />
      <MoreMenuRow icon="weight" title="體重紀錄設定" detail="顯示欄位與順序" onClick={() => onSettings('body')} />
      <MoreMenuRow icon="heartPulse" title="血壓設定" detail="722 早晚量測時段" onClick={() => onSettings('bp')} />
      <MoreMenuRow icon="thermometer" title="體溫設定" detail="一般／基礎體溫預設部位" onClick={() => onSettings('temp')} />
      <MoreMenuRow icon="ruler" title="身體尺寸項目" detail="名稱、單位、排序與停用" onClick={() => onSettings('occ')} />
      <MoreMenuRow icon="testTube" title="健檢／檢驗項目" detail="類型、單位與參考範圍" onClick={() => nav.lab({ mode: 'items' }, 'more')} />
      {issueCount > 0 && <MoreMenuRow icon="alert" title="需要處理的資料" detail={`${issueCount} 筆資料需要確認`} onClick={() => nav.go('issues')} warn />}
      <MoreMenuRow icon="clipboard" title="資料與試算表" detail="開啟健康資料與連線設定" onClick={() => onSettings('data')} />
      <VersionMenuRow />
    </nav>
  );
}
