export const TWO_FACTOR_EXTENSION_LIMIT_MINUTES = 3 * 24 * 60;
export const TWO_FACTOR_LARGE_BATCH_THRESHOLD = 100;

export type BulkActionIntent = "reset_hwid" | "delete" | "extend";

export function requiresTwoFactorForBulkAction(
  intent: BulkActionIntent,
  extensionMinutes = 0,
): boolean {
  if (intent === "reset_hwid" || intent === "delete") return true;
  return extensionMinutes > TWO_FACTOR_EXTENSION_LIMIT_MINUTES;
}

export function requiresTwoFactorForKeyBatch(quantity: number): boolean {
  return quantity >= TWO_FACTOR_LARGE_BATCH_THRESHOLD;
}
