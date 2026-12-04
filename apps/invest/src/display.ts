import { fmtMoney } from '@life/db';

const numberFormat = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 10 });

export const format = (value: number | null | undefined) => value == null ? '—' : numberFormat.format(value);

/** 一般投資明細保留原幣顯示精度，台幣總額沿用記帳的整元格式。 */
export function formatInvestmentAmount(value: number | null | undefined, currency?: string | null) {
  if (value == null) return '—';
  if (currency?.toUpperCase() === 'TWD') return fmtMoney(value);
  return currency ? `${currency} ${format(value)}` : format(value);
}
