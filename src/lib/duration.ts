export const DURATION_MINUTES = {
  minutes: 1,
  hours: 60,
  days: 1_440,
} as const;

export type DurationUnit = keyof typeof DURATION_MINUTES;

export const MAX_DURATION_MINUTES = 52_560_000;

export function durationToMinutes(amount: number, unit: DurationUnit): number {
  return amount * DURATION_MINUTES[unit];
}

export function maxDurationValue(unit: DurationUnit): number {
  return Math.floor(MAX_DURATION_MINUTES / DURATION_MINUTES[unit]);
}
