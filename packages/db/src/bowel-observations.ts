/** （2026-12-05 使用者決定：排氣多、頻繁排氣統一為放屁多，脹氣保留。） */
export function canonicalConditionName(name: string) {
  return name === '排氣多' || name === '頻繁排氣' ? '放屁多' : name;
}

export const NO_BOWEL_OBSERVATION = '無特殊狀況';
export const BOWEL_OBSERVATION_CATEGORY = '排便觀察';
export const BOWEL_OBSERVATION_ITEMS = [
  '肛門疼痛', '灼熱', '搔癢', '出血', '衛生紙有血', '糞便帶血', '滴血',
  '黏液', '油脂', '未消化食物', '泡沫', '黏馬桶', '不易擦乾淨', '排便失禁',
] as const;

export function legacyBowelObservationNames(symptoms: readonly string[]) {
  return [...new Set(symptoms.filter((name) => name !== NO_BOWEL_OBSERVATION).map(canonicalConditionName))];
}
