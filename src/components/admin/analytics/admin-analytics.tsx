import { and, desc, eq, sql } from "drizzle-orm";
import { Activity, ArrowUpRight, KeyRound, Radar, Users, Wallet } from "lucide-react";
import {
  ApplicationTable,
  DailyActivity,
  MiniRow,
  TransactionList,
} from "@/components/admin/analytics/analytics-widgets";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, StatCard } from "@/components/ui/page";
import { DAY_MS, buildDays, loadLicenseAnalytics, numberFrom } from "@/lib/analytics";
import { dbRead } from "@/lib/db";
import { adminTransactions, licenses } from "@/lib/db/schema";
import { formatNumber } from "@/lib/utils";

export async function AdminAnalytics({
  adminId,
  email,
  workspaceId,
  creditBalance,
}: {
  adminId: string;
  email: string;
  workspaceId: string;
  creditBalance: number;
}) {
  const now = new Date();
  const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const sevenDaysStart = new Date(startOfDay.getTime() - 6 * DAY_MS);
  const weekAhead = new Date(now.getTime() + 7 * DAY_MS);
  const workspaceScope = eq(licenses.workspaceId, workspaceId);
  const personalScope = and(eq(licenses.workspaceId, workspaceId), eq(licenses.ownerUserId, adminId));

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
      .where(and(eq(adminTransactions.workspaceId, workspaceId), eq(adminTransactions.adminId, adminId))),
    dbRead.query.adminTransactions.findMany({
      where: and(eq(adminTransactions.workspaceId, workspaceId), eq(adminTransactions.adminId, adminId)),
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
          value={formatNumber(creditBalance)}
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
