export type LicenseOption = {
  days: number;
  priceCredits: number;
};

export const MAX_LICENSE_OPTIONS = 20;
export const MAX_LICENSE_OPTION_PRICE = 1_000_000_000;

export function normalizeLicenseOptions(value: unknown): LicenseOption[] | null {
  if (!Array.isArray(value) || value.length > MAX_LICENSE_OPTIONS) return null;
  const seen = new Set<number>();
  const options: LicenseOption[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const record = item as Record<string, unknown>;
    const days = Number(record.days);
    const priceCredits = Number(record.priceCredits);
    if (!Number.isInteger(days) || days < 1 || days > 36_500) return null;
    if (!Number.isInteger(priceCredits) || priceCredits < 0 || priceCredits > MAX_LICENSE_OPTION_PRICE) return null;
    if (seen.has(days)) return null;
    seen.add(days);
    options.push({ days, priceCredits });
  }
  return options.sort((left, right) => left.days - right.days);
}

export function minimumDailyRate(options: LicenseOption[]): number {
  const finite = options.filter((option) => option.days > 0);
  if (finite.length === 0) return 0;
  return Math.min(...finite.map((option) => option.priceCredits / option.days));
}

export function formatLicenseDuration(days: number): string {
  if (days === 0) return "Lifetime";
  return `${days} day${days === 1 ? "" : "s"}`;
}
