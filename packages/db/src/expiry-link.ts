import type { RowValues } from './backend';
import type { ExpiryPrecision } from './expiry';

export interface ExpiryTracking {
  groupId: string;
  primary: boolean;
  count?: number;
  defaultDate?: string;
  precision?: ExpiryPrecision;
  installment?: boolean;
  /** 儲存前明確指定要移除的使用中批次，不寫入明細欄位。 */
  removeIds?: string[];
}

export interface ExpiryAmount { currency: string; amount: number }

export function expiryTrackingFrom(values: RowValues): ExpiryTracking | undefined {
  const groupId = String(values.expiryGroupId ?? '').trim();
  if (!groupId || values.expiryTracked === false) return undefined;
  const count = typeof values.expiryCount === 'number' ? values.expiryCount : undefined;
  return { groupId, primary: values.expiryPrimary === true, count,
    ...(values.expiryPrimary === true ? { defaultDate: String(values.expiryDefaultDate ?? ''), precision: values.expiryDefaultPrecision === 'month' ? 'month' as const : 'day' as const } : {}),
    installment: values.expiryInstallment === true };
}

export function expiryTrackingValues(tracking: ExpiryTracking | null): RowValues {
  return {
    expiryTracked: tracking ? true : null, expiryGroupId: tracking?.groupId || null,
    expiryPrimary: tracking?.primary ?? null, expiryCount: tracking?.primary ? tracking.count ?? 1 : null,
    expiryDefaultDate: tracking?.primary ? tracking.defaultDate || null : null,
    expiryDefaultPrecision: tracking?.primary && tracking.defaultDate ? tracking.precision ?? 'day' : null,
    expiryInstallment: tracking?.installment || null,
  };
}

export function readExpiryAmounts(value: unknown): ExpiryAmount[] {
  if (typeof value !== 'string' || !value) return [];
  try {
    const items: unknown = JSON.parse(value);
    if (!Array.isArray(items)) return [];
    return items.filter((item): item is ExpiryAmount => !!item && typeof item === 'object' &&
      typeof item.currency === 'string' && /^[A-Z]{3}$/.test(item.currency) && typeof item.amount === 'number' && Number.isFinite(item.amount) && item.amount >= 0);
  } catch { return []; }
}
