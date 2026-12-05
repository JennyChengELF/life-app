import type { BowelSnapshot } from './bowel';
import type { ConditionSnapshot } from './conditions';
import { canonicalConditionName, legacyBowelObservationNames, NO_BOWEL_OBSERVATION } from './bowel-observations';

/** 只做預覽。同次如廁已存在的症狀沿用原列及其明細。 */
export function previewBowelObservationMigration(bowel: BowelSnapshot, conditions: ConditionSnapshot) {
  const known = new Set(conditions.items.map((item) => item.name));
  const linked = new Map<string, Map<string, number>>();
  for (const row of conditions.logs) {
    if (!row.bowelId || row.personId !== null) continue;
    const names = linked.get(row.bowelId) ?? new Map<string, number>();
    const name = canonicalConditionName(row.symptom);
    names.set(name, (names.get(name) ?? 0) + 1);
    linked.set(row.bowelId, names);
  }

  const rows = bowel.logs.filter((log) => log.symptoms.length > 0).map((log) => {
    const names = legacyBowelObservationNames(log.symptoms);
    const current = linked.get(log.id) ?? new Map<string, number>();
    const add = names.filter((name) => known.has(name) && !current.has(name));
    const keep = names.filter((name) => current.get(name) === 1);
    const review = names.flatMap((name) => {
      if ((current.get(name) ?? 0) > 1) return [`${name}已有多筆，請確認保留哪筆`];
      if (!current.has(name) && !known.has(name)) return [`${name}未在共用清單`];
      return [];
    });
    const sawNoSpecial = log.symptoms.includes(NO_BOWEL_OBSERVATION);
    if (sawNoSpecial && names.length > 0) review.push('同時填了無特殊狀況及其他觀察');
    const setNoSpecial = sawNoSpecial && names.length === 0 && current.size === 0 && log.noSpecialObservation == null;
    return { id: log.id, rowNumber: log.rowNumber, time: log.time, date: log.date, old: log.symptoms, add, keep, review, setNoSpecial };
  });
  const issues = bowel.issues.filter((issue) => issue.table === 'bowelLogs' && String(issue.raw.symptoms ?? '').trim());
  const conditionIssues = conditions.issues.filter((issue) => issue.table === 'healthConditionLogs' && String(issue.raw.bowelId ?? '').trim());
  return { rows, issues, conditionIssues };
}
