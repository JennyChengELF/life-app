import { fmtDateTime } from '../format';

export function RecordHistory<T extends { id: string; time: number }>({ records, describe, onEdit }: {
  records: T[];
  describe: (record: T) => string;
  onEdit: (record: T) => void;
}) {
  if (!records.length) return null;
  return <details className="health-record-history">
    <summary>查看與編輯量測紀錄</summary>
    <ul>{[...records].reverse().map((record) => <li key={record.id}>
      <span>{fmtDateTime(record.time)}<br /><strong>{describe(record)}</strong></span>
      <button type="button" onClick={() => onEdit(record)}>編輯</button>
    </li>)}</ul>
  </details>;
}
