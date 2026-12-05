import type { BowelSnapshot, ConditionSnapshot } from '@life/db';
import { previewBowelObservationMigration, toHHmm } from '@life/db';

export function ObservationMigrationPreview({ bowel, conditions, onBack }: {
  bowel: BowelSnapshot;
  conditions: ConditionSnapshot;
  onBack: () => void;
}) {
  const { rows, issues, conditionIssues } = previewBowelObservationMigration(bowel, conditions);
  const addCount = rows.reduce((sum, row) => sum + row.add.length, 0);
  const keepCount = rows.reduce((sum, row) => sum + row.keep.length, 0);
  const reviewCount = rows.filter((row) => row.review.length > 0).length + issues.length + conditionIssues.length;
  return <section className="card">
    <button type="button" className="link more-back" onClick={onBack}>返回更多</button>
    <h2>舊排便觀察搬移預覽</h2>
    <p>舊紀錄 {rows.length + issues.length} 筆，預計新增觀察 {addCount} 筆、沿用新版觀察 {keepCount} 筆、標記無特殊狀況 {rows.filter((row) => row.setNoSpecial).length} 筆，待確認 {reviewCount} 筆。</p>
    <p className="muted small">這裡只供核對。正式搬移需先備份，確認新版紀錄及提示後再處理舊欄位。</p>
    {issues.map((issue) => <p key={issue.rowNumber}>排便表第 {issue.rowNumber} 列：{issue.problems.join('、')}</p>)}
    {conditionIssues.map((issue) => <p key={issue.rowNumber}>共用症狀表第 {issue.rowNumber} 列：{issue.problems.join('、')}</p>)}
    {rows.length > 0 && <details>
      <summary>查看逐筆對照</summary>
      <ul>{rows.map((row) => <li key={row.id}>
        {row.date} {toHHmm(row.time)}（第 {row.rowNumber} 列） · 原有：{row.old.join('、')}
        {row.add.length > 0 && <div>新增：{row.add.join('、')}</div>}
        {row.keep.length > 0 && <div>沿用：{row.keep.join('、')}</div>}
        {row.setNoSpecial && <div>標記無特殊狀況</div>}
        {row.review.length > 0 && <div>待確認：{row.review.join('；')}</div>}
      </li>)}</ul>
    </details>}
  </section>;
}
