import { MoreMenuRow, VersionMenuRow } from '@life/ui/more-menu-row';

export type MoreKey = 'budgets' | 'accounts' | 'monthlyReconcile' | 'recurring' | 'categories' | 'people' | 'stores' | 'settings' | 'data' | 'issues';

export function MoreMenu({ issues, open }: { issues: number; open: (key: MoreKey) => void }) {
  return (
    <nav className="app-menu-rows" aria-label="更多功能">
      <h2>主要功能</h2>
      <MoreMenuRow icon="wallet" title="預算" detail="每月、追加、重新盤點與期初" onClick={() => open('budgets')} />
      <MoreMenuRow icon="bank" title="帳戶" detail="餘額、卡費、對帳、盤點與定存" onClick={() => open('accounts')} />
      <MoreMenuRow icon="clipboard" title="每月對帳清單" detail="查看銀行與信用卡的對帳進度" onClick={() => open('monthlyReconcile')} />
      <MoreMenuRow icon="calendar" title="固定收支" detail="即將到期、已逾期及固定收支設定" onClick={() => open('recurring')} />
      <MoreMenuRow icon="tag" title="分類" detail="收入、支出、子分類與預設預算" onClick={() => open('categories')} />
      <h2>管理與設定</h2>
      <MoreMenuRow icon="user" title="人物" detail="代墊與借還款對象" onClick={() => open('people')} />
      <MoreMenuRow icon="home" title="店家／機構" detail="店家、銀行與醫療機構" onClick={() => open('stores')} />
      <MoreMenuRow icon="settings" title="記帳設定" detail="預算收入比較與欠款提醒" onClick={() => open('settings')} />
      {issues > 0 && <MoreMenuRow icon="alert" title="需要處理的資料" detail={`${issues} 筆資料需要確認`} onClick={() => open('issues')} warn />}
      <MoreMenuRow icon="clipboard" title="資料與試算表" detail="記帳資料與 Google 連線" onClick={() => open('data')} />
      <VersionMenuRow />
    </nav>
  );
}
