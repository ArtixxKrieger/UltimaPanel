import { and, desc, eq, gte, sql, type SQL } from "drizzle-orm";
import { dbRead } from "@/lib/db";
import { activations, licenses, products as productsTable } from "@/lib/db/schema";

export const DAY_MS = 86_400_000;

export type DayBucket = { key: string; label: string };

export type ApplicationPerformance = {
  id: string;
  name: string;
  keys: number;
  active: number;
  validations: number;
};

export type TransactionRow = {
  id: string;
  type: string;
  amount: number;
  balanceAfter: number;
  reason: string | null;
  createdAt: Date;
};

export function numberFrom(value: unknown): number {
  return Number(value ?? 0) || 0;
}

export function buildDays(startOfDay: Date): DayBucket[] {
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(startOfDay.getTime() - (6 - index) * DAY_MS);
    return {
      key: day.toISOString().slice(0, 10),
      label: new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(day),
    };
  });
}

export async function loadLicenseAnalytics(
  scope: SQL | undefined,
  now: Date,
  weekAhead: Date,
  startOfDay: Date,
  sevenDaysStart: Date,
) {
  const [statsRows, deviceRows, keyDailyRows, activationDailyRows, appRows] = await Promise.all([
    dbRead
      .select({
        total: sql<number>`count(*)::int`,
        active: sql<number>`(count(*) filter (where ${licenses.status} = 'active' and (${licenses.expiresAt} is null or ${licenses.expiresAt} > ${now})))::int`,
        expired: sql<number>`(count(*) filter (where ${licenses.expiresAt} is not null and ${licenses.expiresAt} <= ${now}))::int`,
        expiring: sql<number>`(count(*) filter (where ${licenses.status} = 'active' and ${licenses.expiresAt} between ${now} and ${weekAhead}))::int`,
        validatedToday: sql<number>`(count(*) filter (where ${licenses.lastValidatedAt} >= ${startOfDay}))::int`,
        validations: sql<number>`coalesce(sum(${licenses.validationCount}), 0)::bigint`,
        createdToday: sql<number>`(count(*) filter (where ${licenses.createdAt} >= ${startOfDay}))::int`,
        createdWeek: sql<number>`(count(*) filter (where ${licenses.createdAt} >= ${sevenDaysStart}))::int`,
      })
      .from(licenses)
      .where(scope),
    dbRead
      .select({
        active: sql<number>`(count(*) filter (where ${activations.isActive}))::int`,
        total: sql<number>`count(*)::int`,
      })
      .from(activations)
      .innerJoin(licenses, eq(activations.licenseId, licenses.id))
      .where(scope),
    dbRead
      .select({
        day: sql<string>`to_char(date_trunc('day', ${licenses.createdAt} at time zone 'UTC'), 'YYYY-MM-DD')`,
        count: sql<number>`count(*)::int`,
      })
      .from(licenses)
      .where(and(scope, gte(licenses.createdAt, sevenDaysStart)))
      .groupBy(sql`date_trunc('day', ${licenses.createdAt} at time zone 'UTC')`),
    dbRead
      .select({
        day: sql<string>`to_char(date_trunc('day', ${activations.firstSeenAt} at time zone 'UTC'), 'YYYY-MM-DD')`,
        count: sql<number>`count(*)::int`,
      })
      .from(activations)
      .innerJoin(licenses, eq(activations.licenseId, licenses.id))
      .where(and(scope, gte(activations.firstSeenAt, sevenDaysStart)))
      .groupBy(sql`date_trunc('day', ${activations.firstSeenAt} at time zone 'UTC')`),
    dbRead
      .select({
        id: productsTable.id,
        name: productsTable.name,
        keys: sql<number>`count(${licenses.id})::int`,
        active: sql<number>`(count(${licenses.id}) filter (where ${licenses.status} = 'active' and (${licenses.expiresAt} is null or ${licenses.expiresAt} > ${now})))::int`,
        validations: sql<number>`coalesce(sum(${licenses.validationCount}), 0)::bigint`,
      })
      .from(licenses)
      .innerJoin(productsTable, eq(licenses.productId, productsTable.id))
      .where(scope)
      .groupBy(productsTable.id, productsTable.name)
      .orderBy(desc(sql`count(${licenses.id})`))
      .limit(8),
  ]);

  const stats = {
    total: numberFrom(statsRows[0]?.total),
    active: numberFrom(statsRows[0]?.active),
    expired: numberFrom(statsRows[0]?.expired),
    expiring: numberFrom(statsRows[0]?.expiring),
    validatedToday: numberFrom(statsRows[0]?.validatedToday),
    validations: numberFrom(statsRows[0]?.validations),
    createdToday: numberFrom(statsRows[0]?.createdToday),
    createdWeek: numberFrom(statsRows[0]?.createdWeek),
  };
  const devices = {
    active: numberFrom(deviceRows[0]?.active),
    total: numberFrom(deviceRows[0]?.total),
  };
  const applications: ApplicationPerformance[] = appRows.map((row) => ({
    id: row.id,
    name: row.name,
    keys: numberFrom(row.keys),
    active: numberFrom(row.active),
    validations: numberFrom(row.validations),
  }));

  return {
    stats,
    devices,
    applications,
    keyDaily: new Map(keyDailyRows.map((row) => [row.day, numberFrom(row.count)])),
    activationDaily: new Map(activationDailyRows.map((row) => [row.day, numberFrom(row.count)])),
  };
}
