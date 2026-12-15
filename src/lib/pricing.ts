export const PRICE_UNITS = ["hour", "day"] as const;
export type PriceUnit = (typeof PRICE_UNITS)[number];

export const HOURS_PER_DAY = 24;
export const MAX_KEY_COST_CREDITS = 1_000_000_000;

export function isPriceUnit(value: unknown): value is PriceUnit {
  return value === "hour" || value === "day";
}

export function priceUnitsForDuration(durationDays: number, unit: PriceUnit): number {
  const days = Math.max(0, Math.trunc(durationDays));
  return unit === "hour" ? days * HOURS_PER_DAY : days;
}

export function keyPriceForDuration(
  priceCredits: number,
  priceUnit: PriceUnit,
  durationDays: number,
): number {
  return Math.max(0, Math.trunc(priceCredits)) * priceUnitsForDuration(durationDays, priceUnit);
}

export function priceUnitLabel(unit: PriceUnit, amount: number): string {
  return amount === 1 ? unit : `${unit}s`;
}
