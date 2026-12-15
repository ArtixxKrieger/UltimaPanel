import { and, desc, eq, gte, like, sql, type SQL } from "drizzle-orm";
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Boxes,
  KeyRound,
  Radar,
  ShieldCheck,
  Store,
  Users,
  Wallet,
} from "lucide-react";
import { redirect } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, StatCard } from "@/components/ui/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requirePanelAccessPage } from "@/lib/admin";
import { dbRead } from "@/lib/db";
import {
  activations,
  adminTransactions,
  admins,
  auditLogs,
  licenses,
  products as productsTable,
  resellerTransactions,
  resellers,
} from "@/lib/db/schema";
import { formatNumber, timeAgo } from "@/lib/utils";

export const metadata = { title: "Analytics" };

const DAY_MS = 86_400_000;

type DayBucket = { key: string; label: string };

type ApplicationPerformance = {
  id: string;
  name: string;
  keys: number;
  active: number;
  validations: number;
};

type TransactionRow = {
  id: string;
  type: string;
  amount: number;
  balanceAfter: number;
  reason: string | null;
  createdAt: Date;
};

function numberFrom(value: unknown): number {
  return Number(value ?? 0) || 0;
}

function buildDays(startOfDay: Date): DayBucket[] {
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(startOfDay.getTime() - (6 - index) * DAY_MS);
    return {
      key: day.toISOString().slice(0, 10),
      label: new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(day),
    };
  });
}

async function loadLicenseAnalytics(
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

export default async function AnalyticsPage() {
  const { user, role, workspaceId } = await requirePanelAccessPage();
  if (role === "reseller") return <ResellerAnalytics userId={user.id} workspaceId={workspaceId} />;
  if (role === "admin") return <AdminAnalytics userId={user.id} email={user.email} workspaceId={workspaceId} />;
  return <OwnerAnalytics workspaceId={workspaceId} />;
}

async function ResellerAnalytics({ userId, workspaceId }: { userId: string; workspaceId: string }) {
  const reseller = await dbRead.query.resellers.findFirst({
    where: and(eq(resellers.userId, userId), eq(resellers.workspaceId, workspaceId)),
    columns: { id: true, name: true, creditBalance: true, active: true },
  });
  if (!reseller || !reseller.active) redirect("/admin");

  const now = new Date();
  const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const sevenDaysStart = new Date(startOfDay.getTime() - 6 * DAY_MS);
  const weekAhead = new Date(now.getTime() + 7 * DAY_MS);
  const scope = and(eq(licenses.workspaceId, workspaceId), eq(licenses.resellerId, reseller.id));

  const [analytics, txRows, recentTransactions] = await Promise.all([
    loadLicenseAnalytics(scope, now, weekAhead, startOfDay, sevenDaysStart),
    dbRead
      .select({
        spent: sql<number>`coalesce(sum(case when ${resellerTransactions.type} = 'debit' then -${resellerTransactions.amount} else 0 end), 0)::bigint`,
        topups: sql<number>`coalesce(sum(case when ${resellerTransactions.type} = 'topup' then ${resellerTransactions.amount} else 0 end), 0)::bigint`,
        adjustments: sql<number>`coalesce(sum(case when ${resellerTransactions.type} in ('refund', 'adjustment') then ${resellerTransactions.amount} else 0 end), 0)::bigint`,
      })
      .from(resellerTransactions)
      .where(and(eq(resellerTransactions.workspaceId, workspaceId), eq(resellerTransactions.resellerId, reseller.id))),
    dbRead.query.resellerTransactions.findMany({
      where: and(eq(resellerTransactions.workspaceId, workspaceId), eq(resellerTransactions.resellerId, reseller.id)),
      orderBy: [desc(resellerTransactions.createdAt)],
      limit: 8,
    }),
  ]);

  const summary = txRows[0];
  const detail = analytics.stats;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        description={`Reseller performance for ${reseller.name}. Keys, devices, validations, and credit usage for your account.`}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard
          label="Credit balance"
          value={formatNumber(reseller.creditBalance)}
          sub="Available for key generation"
          icon={<Wallet className="size-4" />}
          accent
        />
        <StatCard
          label="Keys issued"
          value={formatNumber(detail.total)}
          sub={`${formatNumber(detail.active)} active · ${formatNumber(detail.expired)} expired`}
          icon={<KeyRound className="size-4" />}
          accent
        />
        <StatCard
          label="Validations today"
          value={formatNumber(detail.validatedToday)}
          sub={`${formatNumber(detail.validations)} total validation calls`}
          icon={<Radar className="size-4" />}
        />
        <StatCard
          label="Active devices"
          value={formatNumber(analytics.devices.active)}
          sub={`${formatNumber(analytics.devices.total)} total activations`}
          icon={<Activity className="size-4" />}
        />
        <StatCard
          label="Expiring in 7 days"
          value={formatNumber(detail.expiring)}
          sub="Active keys nearing expiry"
          icon={<ArrowUpRight className="size-4" />}
        />
        <StatCard
          label="Credits spent"
          value={formatNumber(numberFrom(summary?.spent))}
          sub={`${formatNumber(numberFrom(summary?.topups))} topped up · ${formatNumber(numberFrom(summary?.adjustments))} adjustments`}
          icon={<BarChart3 className="size-4" />}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <DailyActivity
          days={buildDays(startOfDay)}
          keyCounts={analytics.keyDaily}
          activationCounts={analytics.activationDaily}
        />
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Key health</CardTitle>
              <CardDescription>Status mix for keys issued by your reseller account.</CardDescription>
            </div>
            <ShieldCheck className="size-4 text-accent" />
          </CardHeader>
          <CardContent className="space-y-3">
            <HealthRow label="Active" value={detail.active} total={detail.total} />
            <HealthRow label="Expired" value={detail.expired} total={detail.total} />
            <HealthRow label="Expiring in 7 days" value={detail.expiring} total={detail.total} />
            <HealthRow label="Created in last 7 days" value={detail.createdWeek} total={detail.total} />
            <p className="pt-1 text-[11px] text-muted">
              {formatNumber(detail.createdToday)} key{detail.createdToday === 1 ? "" : "s"} created today · updated live.
            </p>
          </CardContent>
        </Card>
      </div>

      <ApplicationTable applications={analytics.applications} />

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Recent credit history</CardTitle>
            <CardDescription>Latest reseller wallet transactions for your account.</CardDescription>
          </div>
          <Wallet className="size-4 text-muted" />
        </CardHeader>
        <CardContent>
          <TransactionList transactions={recentTransactions} empty="No reseller credit transactions yet." />
        </CardContent>
      </Card>
    </div>
  );
}

async function AdminAnalytics({
  userId,
  email,
  workspaceId,
}: {
  userId: string;
  email: string;
  workspaceId: string;
}) {
  const admin = await dbRead.query.admins.findFirst({
    where: and(eq(admins.userId, userId), eq(admins.workspaceId, workspaceId), eq(admins.role, "admin")),
    columns: { id: true, creditBalance: true, active: true },
  });
  if (!admin || !admin.active) redirect("/admin");

  const now = new Date();
  const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const sevenDaysStart = new Date(startOfDay.getTime() - 6 * DAY_MS);
  const weekAhead = new Date(now.getTime() + 7 * DAY_MS);
  const workspaceScope = eq(licenses.workspaceId, workspaceId);
  const personalScope = and(eq(licenses.workspaceId, workspaceId), eq(licenses.ownerUserId, userId));

  const [analytics, personalRows, txRows, recentTransactions] = await Promise.all([
    loadLicenseAnalytics(workspaceScope, now, weekAhead, startOfDay, sevenDaysStart),
    dbRead
      .select({
        total: sql<number>`count(*)::int`,
        active: sql<number>`(count(*) filter (where ${licenses.status} = 'active' and (${licenses.expiresAt} is null or ${licenses.expiresAt} > ${now})))::int`,
        expiring: sql<number>`(count(*) filter (where ${licenses.status} = 'active' and ${licenses.expiresAt} between ${now} and ${weekAhead}))::int`,
        validations: sql<number>`coalesce(sum(${licenses.validationCount}), 0)::bigint`,
      })
      .from(licenses)
      .where(personalScope),
    dbRead
      .select({
        spent: sql<number>`coalesce(sum(case when ${adminTransactions.type} = 'debit' then -${adminTransactions.amount} else 0 end), 0)::bigint`,
        topups: sql<number>`coalesce(sum(case when ${adminTransactions.type} = 'topup' then ${adminTransactions.amount} else 0 end), 0)::bigint`,
        adjustments: sql<number>`coalesce(sum(case when ${adminTransactions.type} = 'adjustment' then ${adminTransactions.amount} else 0 end), 0)::bigint`,
      })
      .from(adminTransactions)
      .where(and(eq(adminTransactions.workspaceId, workspaceId), eq(adminTransactions.adminId, admin.id))),
    dbRead.query.adminTransactions.findMany({
      where: and(eq(adminTransactions.workspaceId, workspaceId), eq(adminTransactions.adminId, admin.id)),
      orderBy: [desc(adminTransactions.createdAt)],
      limit: 8,
    }),
  ]);

  const personal = personalRows[0];
  const summary = txRows[0];
  const stats = analytics.stats;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        description={`Admin overview for ${email}. Workspace key health, application performance, and your own credit activity.`}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard
          label="Your credits"
          value={formatNumber(admin.creditBalance)}
          sub="For generating keys"
          icon={<Wallet className="size-4" />}
          accent
        />
        <StatCard
          label="Your issued keys"
          value={formatNumber(numberFrom(personal?.total))}
          sub={`${formatNumber(numberFrom(personal?.active))} active · ${formatNumber(numberFrom(personal?.validations))} validations`}
          icon={<KeyRound className="size-4" />}
          accent
        />
        <StatCard
          label="Workspace active keys"
          value={formatNumber(stats.active)}
          sub={`${formatNumber(stats.total)} total keys`}
          icon={<KeyRound className="size-4" />}
        />
        <StatCard
          label="Validations today"
          value={formatNumber(stats.validatedToday)}
          sub={`${formatNumber(stats.validations)} total validation calls`}
          icon={<Radar className="size-4" />}
        />
        <StatCard
          label="Active devices"
          value={formatNumber(analytics.devices.active)}
          sub={`${formatNumber(analytics.devices.total)} total activations`}
          icon={<Activity className="size-4" />}
        />
        <StatCard
          label="Expiring in 7 days"
          value={formatNumber(stats.expiring)}
          sub={`Workspace keys · ${formatNumber(numberFrom(personal?.expiring))} from you`}
          icon={<ArrowUpRight className="size-4" />}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <DailyActivity
          days={buildDays(startOfDay)}
          keyCounts={analytics.keyDaily}
          activationCounts={analytics.activationDaily}
        />
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Your contribution</CardTitle>
              <CardDescription>Activity tied to your admin account and admin wallet.</CardDescription>
            </div>
            <Users className="size-4 text-accent" />
          </CardHeader>
          <CardContent className="space-y-3">
            <MiniRow label="Keys you generated" value={formatNumber(numberFrom(personal?.total))} />
            <MiniRow label="Active keys you generated" value={formatNumber(numberFrom(personal?.active))} />
            <MiniRow label="Credits spent" value={formatNumber(numberFrom(summary?.spent))} />
            <MiniRow label="Credits topped up" value={formatNumber(numberFrom(summary?.topups))} />
            <MiniRow label="Adjustments" value={formatNumber(numberFrom(summary?.adjustments))} />
          </CardContent>
        </Card>
      </div>

      <ApplicationTable applications={analytics.applications} />

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Your credit history</CardTitle>
            <CardDescription>Latest transactions on your admin wallet.</CardDescription>
          </div>
          <Wallet className="size-4 text-muted" />
        </CardHeader>
        <CardContent>
          <TransactionList transactions={recentTransactions} empty="No admin credit transactions yet." />
        </CardContent>
      </Card>
    </div>
  );
}

async function OwnerAnalytics({ workspaceId }: { workspaceId: string }) {
  const now = new Date();
  const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const sevenDaysStart = new Date(startOfDay.getTime() - 6 * DAY_MS);
  const weekAhead = new Date(now.getTime() + 7 * DAY_MS);

  const [analytics, adminTeamRows, resellerTeamRows, resellerTxRows, adminTxRows, issuerRows, adminRoleRows, resellerEmails, resellerLeaderboard, validationFailures] = await Promise.all([
    loadLicenseAnalytics(eq(licenses.workspaceId, workspaceId), now, weekAhead, startOfDay, sevenDaysStart),
    dbRead
      .select({
        total: sql<number>`count(*)::int`,
        active: sql<number>`(count(*) filter (where ${admins.active}))::int`,
        credits: sql<number>`coalesce(sum(${admins.creditBalance}), 0)::bigint`,
      })
      .from(admins)
      .where(eq(admins.workspaceId, workspaceId)),
    dbRead
      .select({
        total: sql<number>`count(*)::int`,
        active: sql<number>`(count(*) filter (where ${resellers.active}))::int`,
        credits: sql<number>`coalesce(sum(${resellers.creditBalance}), 0)::bigint`,
      })
      .from(resellers)
      .where(eq(resellers.workspaceId, workspaceId)),
    dbRead
      .select({
        spent: sql<number>`coalesce(sum(case when ${resellerTransactions.type} = 'debit' then -${resellerTransactions.amount} else 0 end), 0)::bigint`,
        topups: sql<number>`coalesce(sum(case when ${resellerTransactions.type} = 'topup' then ${resellerTransactions.amount} else 0 end), 0)::bigint`,
        adjustments: sql<number>`coalesce(sum(case when ${resellerTransactions.type} in ('refund', 'adjustment') then ${resellerTransactions.amount} else 0 end), 0)::bigint`,
      })
      .from(resellerTransactions)
      .where(eq(resellerTransactions.workspaceId, workspaceId)),
    dbRead
      .select({
        spent: sql<number>`coalesce(sum(case when ${adminTransactions.type} = 'debit' then -${adminTransactions.amount} else 0 end), 0)::bigint`,
        topups: sql<number>`coalesce(sum(case when ${adminTransactions.type} = 'topup' then ${adminTransactions.amount} else 0 end), 0)::bigint`,
        adjustments: sql<number>`coalesce(sum(case when ${adminTransactions.type} = 'adjustment' then ${adminTransactions.amount} else 0 end), 0)::bigint`,
      })
      .from(adminTransactions)
      .where(eq(adminTransactions.workspaceId, workspaceId)),
    dbRead
      .select({
        createdBy: licenses.createdBy,
        keys: sql<number>`count(*)::int`,
        active: sql<number>`(count(*) filter (where ${licenses.status} = 'active' and (${licenses.expiresAt} is null or ${licenses.expiresAt} > ${now})))::int`,
        credits: sql<number>`coalesce(sum(${licenses.salePriceCredits}), 0)::bigint`,
        validations: sql<number>`coalesce(sum(${licenses.validationCount}), 0)::bigint`,
      })
      .from(licenses)
      .where(eq(licenses.workspaceId, workspaceId))
      .groupBy(licenses.createdBy)
      .orderBy(desc(sql`count(*)`))
      .limit(10),
    dbRead
      .select({ email: admins.email, role: admins.role })
      .from(admins)
      .where(eq(admins.workspaceId, workspaceId)),
    dbRead
      .select({ email: resellers.email })
      .from(resellers)
      .where(eq(resellers.workspaceId, workspaceId)),
    dbRead
      .select({
        id: resellers.id,
        name: resellers.name,
        email: resellers.email,
        active: resellers.active,
        creditBalance: resellers.creditBalance,
        keys: sql<number>`count(${licenses.id})::int`,
        activeKeys: sql<number>`(count(${licenses.id}) filter (where ${licenses.status} = 'active' and (${licenses.expiresAt} is null or ${licenses.expiresAt} > ${now})))::int`,
        validations: sql<number>`coalesce(sum(${licenses.validationCount}), 0)::bigint`,
      })
      .from(resellers)
      .leftJoin(licenses, and(eq(licenses.resellerId, resellers.id), eq(licenses.workspaceId, workspaceId)))
      .where(eq(resellers.workspaceId, workspaceId))
      .groupBy(resellers.id)
      .orderBy(desc(sql`count(${licenses.id})`), resellers.name)
      .limit(10),
    dbRead
      .select({
        action: auditLogs.action,
        count: sql<number>`count(*)::int`,
        lastAt: sql<Date | string>`max(${auditLogs.createdAt})`,
      })
      .from(auditLogs)
      .where(and(eq(auditLogs.workspaceId, workspaceId), like(auditLogs.action, "license.validate.%"), gte(auditLogs.createdAt, sevenDaysStart)))
      .groupBy(auditLogs.action)
      .orderBy(desc(sql`count(*)`))
      .limit(8),
  ]);

  const stats = analytics.stats;
  const adminTeam = adminTeamRows[0];
  const resellerTeam = resellerTeamRows[0];
  const resellerCredit = resellerTxRows[0];
  const adminCredit = adminTxRows[0];
  const issuerRole = new Map<string, string>();
  for (const row of adminRoleRows) issuerRole.set(row.email.toLowerCase(), row.role);
  for (const row of resellerEmails) issuerRole.set(row.email.toLowerCase(), "reseller");
  const resellerCreditsHeld = numberFrom(resellerTeam?.credits);
  const adminCreditsHeld = numberFrom(adminTeam?.credits);
  const creditsSpent = numberFrom(resellerCredit?.spent) + numberFrom(adminCredit?.spent);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        description="Owner analytics for the whole workspace: keys, validations, devices, applications, team performance, and credit flow."
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Active keys"
          value={formatNumber(stats.active)}
          sub={`${formatNumber(stats.total)} total · ${formatNumber(stats.expired)} expired`}
          icon={<KeyRound className="size-4" />}
          accent
        />
        <StatCard
          label="Validation calls"
          value={formatNumber(stats.validations)}
          sub={`${formatNumber(stats.validatedToday)} keys checked today`}
          icon={<Radar className="size-4" />}
          accent
        />
        <StatCard
          label="Active devices"
          value={formatNumber(analytics.devices.active)}
          sub={`${formatNumber(analytics.devices.total)} total activations`}
          icon={<Activity className="size-4" />}
        />
        <StatCard
          label="Expiring in 7 days"
          value={formatNumber(stats.expiring)}
          sub={`${formatNumber(stats.createdToday)} keys created today`}
          icon={<ArrowUpRight className="size-4" />}
        />
        <StatCard
          label="Reseller credits held"
          value={formatNumber(resellerCreditsHeld)}
          sub={`${formatNumber(numberFrom(resellerTeam?.active))} active of ${formatNumber(numberFrom(resellerTeam?.total))} resellers`}
          icon={<Store className="size-4" />}
        />
        <StatCard
          label="Admin credits held"
          value={formatNumber(adminCreditsHeld)}
          sub={`${formatNumber(numberFrom(adminTeam?.active))} active of ${formatNumber(numberFrom(adminTeam?.total))} admins`}
          icon={<Users className="size-4" />}
        />
        <StatCard
          label="Credits spent"
          value={formatNumber(creditsSpent)}
          sub={`${formatNumber(numberFrom(resellerCredit?.topups) + numberFrom(adminCredit?.topups))} total topped up`}
          icon={<Wallet className="size-4" />}
        />
        <StatCard
          label="Top applications"
          value={formatNumber(analytics.applications.length)}
          sub="Applications with keys shown below"
          icon={<Boxes className="size-4" />}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <DailyActivity
          days={buildDays(startOfDay)}
          keyCounts={analytics.keyDaily}
          activationCounts={analytics.activationDaily}
        />
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Credit flow</CardTitle>
              <CardDescription>Workspace reseller and admin wallet movement.</CardDescription>
            </div>
            <Wallet className="size-4 text-accent" />
          </CardHeader>
          <CardContent className="space-y-4">
            <CreditFlowRow
              label="Reseller wallets"
              held={resellerCreditsHeld}
              spent={numberFrom(resellerCredit?.spent)}
              topups={numberFrom(resellerCredit?.topups)}
              adjustments={numberFrom(resellerCredit?.adjustments)}
            />
            <CreditFlowRow
              label="Admin wallets"
              held={adminCreditsHeld}
              spent={numberFrom(adminCredit?.spent)}
              topups={numberFrom(adminCredit?.topups)}
              adjustments={numberFrom(adminCredit?.adjustments)}
            />
            <p className="text-[11px] leading-relaxed text-muted">
              Credits are internal panel credits, not cash payments. Owner-generated keys do not charge a wallet.
            </p>
          </CardContent>
        </Card>
      </div>

      <ApplicationTable applications={analytics.applications} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Issuer performance</CardTitle>
              <CardDescription>Keys generated grouped by the account that created them.</CardDescription>
            </div>
            <Users className="size-4 text-muted" />
          </CardHeader>
          <Table>
            <THead>
              <TR>
                <TH>Account</TH>
                <TH>Role</TH>
                <TH>Keys</TH>
                <TH>Active</TH>
                <TH>Credits</TH>
              </TR>
            </THead>
            <TBody>
              {issuerRows.length === 0 ? (
                <TR><TD colSpan={5} className="py-8 text-center text-xs text-muted">No keys generated yet.</TD></TR>
              ) : issuerRows.map((row) => {
                const role = issuerRole.get(row.createdBy.toLowerCase()) ?? "unknown";
                return (
                  <TR key={row.createdBy}>
                    <TD className="max-w-48 truncate text-xs text-fg">{row.createdBy}</TD>
                    <TD><Badge tone={role === "owner" ? "success" : role === "reseller" ? "info" : "neutral"}>{role}</Badge></TD>
                    <TD className="mono text-xs">{formatNumber(numberFrom(row.keys))}</TD>
                    <TD className="mono text-xs text-muted">{formatNumber(numberFrom(row.active))}</TD>
                    <TD className="mono text-xs text-muted">{formatNumber(numberFrom(row.credits))}</TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Validation failures</CardTitle>
              <CardDescription>Rejected validation attempts in the last 7 days.</CardDescription>
            </div>
            <ShieldCheck className="size-4 text-warning" />
          </CardHeader>
          <Table>
            <THead>
              <TR>
                <TH>Reason</TH>
                <TH>Count</TH>
                <TH>Last seen</TH>
              </TR>
            </THead>
            <TBody>
              {validationFailures.length === 0 ? (
                <TR><TD colSpan={3} className="py-8 text-center text-xs text-muted">No validation failures recorded.</TD></TR>
              ) : validationFailures.map((row) => (
                <TR key={row.action}>
                  <TD className="text-xs text-fg">{row.action.replace("license.validate.", "").replaceAll("_", " ")}</TD>
                  <TD className="mono text-xs">{formatNumber(numberFrom(row.count))}</TD>
                  <TD className="text-xs text-muted">{row.lastAt ? timeAgo(row.lastAt) : "—"}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Reseller leaderboard</CardTitle>
            <CardDescription>Key volume, active keys, validations, and remaining credits per reseller.</CardDescription>
          </div>
          <Store className="size-4 text-muted" />
        </CardHeader>
        <Table>
          <THead>
            <TR>
              <TH>Reseller</TH>
              <TH>Status</TH>
              <TH>Keys</TH>
              <TH>Active</TH>
              <TH>Validations</TH>
              <TH>Credits left</TH>
            </TR>
          </THead>
          <TBody>
            {resellerLeaderboard.length === 0 ? (
              <TR><TD colSpan={6} className="py-8 text-center text-xs text-muted">No resellers yet.</TD></TR>
            ) : resellerLeaderboard.map((row) => (
              <TR key={row.id}>
                <TD>
                  <p className="text-xs text-fg">{row.name}</p>
                  <p className="text-[11px] text-muted">{row.email}</p>
                </TD>
                <TD><Badge tone={row.active ? "success" : "neutral"} dot>{row.active ? "Active" : "Disabled"}</Badge></TD>
                <TD className="mono text-xs">{formatNumber(numberFrom(row.keys))}</TD>
                <TD className="mono text-xs text-muted">{formatNumber(numberFrom(row.activeKeys))}</TD>
                <TD className="mono text-xs text-muted">{formatNumber(numberFrom(row.validations))}</TD>
                <TD className="mono text-xs text-accent">{formatNumber(numberFrom(row.creditBalance))}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>

      <p className="text-[11px] text-muted">
        Last 7 days: {formatNumber(stats.createdWeek)} keys created · {formatNumber(stats.validatedToday)} keys validated today.
        {" "}Activity charts use UTC days.
      </p>
    </div>
  );
}

function DailyActivity({
  days,
  keyCounts,
  activationCounts,
}: {
  days: DayBucket[];
  keyCounts: Map<string, number>;
  activationCounts: Map<string, number>;
}) {
  const max = Math.max(
    1,
    ...days.map((day) => Math.max(keyCounts.get(day.key) ?? 0, activationCounts.get(day.key) ?? 0)),
  );
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>7-day activity</CardTitle>
          <CardDescription>Keys created and first-time device activations per day.</CardDescription>
        </div>
        <BarChart3 className="size-4 text-accent" />
      </CardHeader>
      <CardContent>
        <div className="flex items-end justify-between gap-2 sm:gap-4">
          {days.map((day) => {
            const keys = keyCounts.get(day.key) ?? 0;
            const activations = activationCounts.get(day.key) ?? 0;
            return (
              <div key={day.key} className="flex min-w-0 flex-1 flex-col items-center gap-2">
                <div className="flex h-28 w-full items-end justify-center gap-1">
                  <div
                    title={`${keys} key${keys === 1 ? "" : "s"}`}
                    className="w-1/2 max-w-7 rounded-t bg-accent/80"
                    style={{ height: `${Math.max(2, (keys / max) * 100)}%` }}
                  />
                  <div
                    title={`${activations} activation${activations === 1 ? "" : "s"}`}
                    className="w-1/2 max-w-7 rounded-t bg-info/60"
                    style={{ height: `${Math.max(2, (activations / max) * 100)}%` }}
                  />
                </div>
                <span className="text-[10px] text-muted">{day.label}</span>
              </div>
            );
          })}
        </div>
        <div className="mt-4 flex flex-wrap gap-4 text-[11px] text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-accent/80" /> New keys
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-info/60" /> Device activations
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

function HealthRow({ label, value, total }: { label: string; value: number; total: number }) {
  const percent = total > 0 ? Math.min(100, (value / total) * 100) : 0;
  return (
    <div>
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted">{label}</span>
        <span className="mono text-fg">{formatNumber(value)}</span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-ink-2">
        <div className="h-full rounded-full bg-accent/70" style={{ width: `${Math.max(2, percent)}%` }} />
      </div>
    </div>
  );
}

function MiniRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-line-soft bg-ink-2 px-3 py-2.5 text-xs">
      <span className="text-muted">{label}</span>
      <span className="mono text-fg">{value}</span>
    </div>
  );
}

function CreditFlowRow({
  label,
  held,
  spent,
  topups,
  adjustments,
}: {
  label: string;
  held: number;
  spent: number;
  topups: number;
  adjustments: number;
}) {
  return (
    <div className="rounded-lg border border-line-soft bg-ink-2 p-3">
      <p className="text-xs font-medium text-fg">{label}</p>
      <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-muted">
        <span>Held: <span className="mono text-fg">{formatNumber(held)}</span></span>
        <span>Spent: <span className="mono text-fg">{formatNumber(spent)}</span></span>
        <span>Topped up: <span className="mono text-fg">{formatNumber(topups)}</span></span>
        <span>Adjustments: <span className="mono text-fg">{formatNumber(adjustments)}</span></span>
      </div>
    </div>
  );
}

function ApplicationTable({ applications }: { applications: ApplicationPerformance[] }) {
  const max = Math.max(...applications.map((app) => app.keys), 1);
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Application performance</CardTitle>
          <CardDescription>Keys, active keys, and validations by application.</CardDescription>
        </div>
        <Boxes className="size-4 text-muted" />
      </CardHeader>
      <Table>
        <THead>
          <TR>
            <TH>Application</TH>
            <TH>Keys</TH>
            <TH>Active</TH>
            <TH>Validations</TH>
            <TH>Share</TH>
          </TR>
        </THead>
        <TBody>
          {applications.length === 0 ? (
            <TR><TD colSpan={5} className="py-8 text-center text-xs text-muted">No applications with keys yet.</TD></TR>
          ) : applications.map((app) => (
            <TR key={app.id}>
              <TD className="text-xs text-fg">{app.name}</TD>
              <TD className="mono text-xs">{formatNumber(app.keys)}</TD>
              <TD className="mono text-xs text-muted">{formatNumber(app.active)}</TD>
              <TD className="mono text-xs text-muted">{formatNumber(app.validations)}</TD>
              <TD className="w-32">
                <div className="h-1.5 overflow-hidden rounded-full bg-ink-2">
                  <div
                    className="h-full rounded-full bg-accent/70"
                    style={{ width: `${Math.max(4, (app.keys / max) * 100)}%` }}
                  />
                </div>
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </Card>
  );
}

function TransactionList({ transactions, empty }: { transactions: TransactionRow[]; empty: string }) {
  if (transactions.length === 0) {
    return <p className="text-xs text-muted">{empty}</p>;
  }
  return (
    <div className="space-y-2">
      {transactions.map((transaction) => (
        <div key={transaction.id} className="flex items-center justify-between gap-3 rounded-lg border border-line-soft bg-ink-2 px-3 py-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Badge tone={transaction.type === "debit" ? "warning" : transaction.type === "topup" ? "success" : "neutral"}>
                {transaction.type}
              </Badge>
              <span className="mono text-xs text-fg">
                {transaction.amount > 0 ? "+" : ""}{formatNumber(transaction.amount)}
              </span>
            </div>
            <p className="mt-1 truncate text-[11px] text-muted">
              {transaction.reason ?? "No reason"} · balance {formatNumber(transaction.balanceAfter)}
            </p>
          </div>
          <span className="shrink-0 text-[10px] text-muted">{timeAgo(transaction.createdAt)}</span>
        </div>
      ))}
    </div>
  );
}
