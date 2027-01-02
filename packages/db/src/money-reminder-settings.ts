/** 2027-01-02 使用者決定：記帳與綜合提醒共用設定，舊資料沿用原預設。 */
export interface MoneyReminderSettings {
  loanEnabled: boolean;
  depositEnabled: boolean;
  voucherEnabled: boolean;
  cardEnabled: boolean;
  depositDays: number;
  voucherDays: number;
  cardDays: number;
  cardOverdueDays: number;
  recurringDays: number;
  stocktakeStartDay: number;
  stocktakeEndDay: number;
}

export const DEFAULT_MONEY_REMINDERS: MoneyReminderSettings = {
  loanEnabled: true, depositEnabled: true, voucherEnabled: true, cardEnabled: true,
  depositDays: 7, voucherDays: 30, cardDays: 3, cardOverdueDays: 30, recurringDays: 7,
  stocktakeStartDay: 31, stocktakeEndDay: 10,
};

export function moneyReminderSettings(settings?: { reminders?: Partial<MoneyReminderSettings> }): MoneyReminderSettings {
  return { ...DEFAULT_MONEY_REMINDERS, ...settings?.reminders };
}

export function validReminderDays(value: unknown, min = 0, max = 365): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

export function readMoneyReminderSettings(raw: unknown): MoneyReminderSettings {
  let value: Partial<MoneyReminderSettings> = {};
  try { if (typeof raw === 'string') value = JSON.parse(raw) ?? {}; } catch { /* 使用預設值 */ }
  const settings = { ...DEFAULT_MONEY_REMINDERS };
  for (const key of ['loanEnabled', 'depositEnabled', 'voucherEnabled', 'cardEnabled'] as const) {
    if (typeof value[key] === 'boolean') settings[key] = value[key];
  }
  for (const key of ['depositDays', 'voucherDays', 'cardDays', 'cardOverdueDays', 'recurringDays'] as const) {
    if (validReminderDays(value[key])) settings[key] = value[key];
  }
  for (const key of ['stocktakeStartDay', 'stocktakeEndDay'] as const) {
    if (validReminderDays(value[key], 1, 31)) settings[key] = value[key];
  }
  return settings;
}
