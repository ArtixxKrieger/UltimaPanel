export const PRICE_UNITS = ["hour", "day"] as const;
export type PriceUnit = (typeof PRICE_UNITS)[number];

export const MAX_KEY_COST_CREDITS = 1_000_000_000;
