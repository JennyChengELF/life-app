import { MoreMenuRow, VersionMenuRow } from '@life/ui/more-menu-row';

export type MoreSection = 'settings' | 'data' | 'issues' | 'conditions' | 'migration';

export function MoreView({ issueCount, hasLegacy, open }: { issueCount: number; hasLegacy: boolean; open: (section: MoreSection) => void }) {
  return (
    <nav className="app-menu-rows" aria-label="更多功能">
      <h2>更多</h2>
      <MoreMenuRow icon="settings" title="判斷與提醒設定" detail="便秘天數與首頁體重提醒" onClick={() => open('settings')} />
      <MoreMenuRow icon="clipboard" title="身體狀況項目" detail="管理廁所大事的症狀選項" onClick={() => open('conditions')} />
      {hasLegacy && <MoreMenuRow icon="clipboard" title="舊排便觀察搬移預覽" detail="核對舊紀錄與新版症狀" onClick={() => open('migration')} />}
      {issueCount > 0 && <MoreMenuRow icon="alert" title="需要處理的資料" detail={`${issueCount} 筆資料需要確認`} onClick={() => open('issues')} warn />}
      <MoreMenuRow icon="clipboard" title="資料與試算表" detail="開啟排便資料與連線設定" onClick={() => open('data')} />
      <VersionMenuRow />
    </nav>
  );
}
