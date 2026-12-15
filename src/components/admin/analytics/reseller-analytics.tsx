import { and, desc, eq, sql } from "drizzle-orm";
import { Activity, ArrowUpRight, BarChart3, KeyRound, Radar, ShieldCheck, Wallet } from "lucide-react";
import {
  ApplicationTable,
  DailyActivity,
  HealthRow,
  TransactionList,
} from "@/components/admin/analytics/analytics-widgets";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, StatCard } from "@/components/ui/page";
import { DAY_MS, buildDays, loadLicenseAnalytics, numberFrom } from "@/lib/analytics";
import { dbRead } from "@/lib/db";
import { licenses, resellerTransactions } from "@/lib/db/schema";
import { formatNumber } from "@/lib/utils";

export async function ResellerAnalytics({
  resellerId,
  name,
  workspaceId,
  creditBalance,
}: {
  resellerId: string;
  name: string;
  workspaceId: string;
  creditBalance: number;
}) {
  const now = new Date();
  const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const sevenDaysStart = new Date(startOfDay.getTime() - 6 * DAY_MS);
  const weekAhead = new Date(now.getTime() + 7 * DAY_MS);
  const scope = and(eq(licenses.workspaceId, workspaceId), eq(licenses.resellerId, resellerId));

  const [analytics, txRows, recentTransactions] = await Promise.all([
    loadLicenseAnalytics(scope, now, weekAhead, startOfDay, sevenDaysStart),
    dbRead
      .select({
        spent: sql<number>`coalesce(sum(case when ${resellerTransactions.type} = 'debit' then -${resellerTransactions.amount} else 0 end), 0)::bigint`,
        topups: sql<number>`coalesce(sum(case when ${resellerTransactions.type} = 'topup' then ${resellerTransactions.amount} else 0 end), 0)::bigint`,
        adjustments: sql<number>`coalesce(sum(case when ${resellerTransactions.type} in ('refund', 'adjustment') then ${resellerTransactions.amount} else 0 end), 0)::bigint`,
      })
      .from(resellerTransactions)
      .where(and(eq(resellerTransactions.workspaceId, workspaceId), eq(resellerTransactions.resellerId, resellerId))),
    dbRead.query.resellerTransactions.findMany({
      where: and(eq(resellerTransactions.workspaceId, workspaceId), eq(resellerTransactions.resellerId, resellerId)),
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
        description={`Reseller performance for ${name}. Keys, devices, validations, and credit usage for your account.`}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard
          label="Credit balance"
          value={formatNumber(creditBalance)}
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
