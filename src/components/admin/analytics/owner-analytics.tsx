import { and, desc, eq, gte, like, sql } from "drizzle-orm";
import {
  Activity,
  ArrowUpRight,
  Boxes,
  KeyRound,
  Radar,
  ShieldCheck,
  Store,
  Users,
  Wallet,
} from "lucide-react";
import {
  ApplicationTable,
  CreditFlowRow,
  DailyActivity,
} from "@/components/admin/analytics/analytics-widgets";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, StatCard } from "@/components/ui/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { DAY_MS, buildDays, loadLicenseAnalytics, numberFrom } from "@/lib/analytics";
import { dbRead } from "@/lib/db";
import {
  adminTransactions,
  admins,
  auditLogs,
  licenses,
  resellerTransactions,
  resellers,
} from "@/lib/db/schema";
import { formatNumber, timeAgo } from "@/lib/utils";

export async function OwnerAnalytics({ workspaceId }: { workspaceId: string }) {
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
      .select({ email: admins.email, name: admins.name, role: admins.role })
      .from(admins)
      .where(eq(admins.workspaceId, workspaceId)),
    dbRead
      .select({ email: resellers.email, name: resellers.name })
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
  const issuerName = new Map<string, string>();
  for (const row of adminRoleRows) {
    issuerRole.set(row.email.toLowerCase(), row.role);
    if (row.name?.trim()) issuerName.set(row.email.toLowerCase(), row.name.trim());
  }
  for (const row of resellerEmails) {
    issuerRole.set(row.email.toLowerCase(), "reseller");
    if (row.name?.trim()) issuerName.set(row.email.toLowerCase(), row.name.trim());
  }
  const issuerLabel = (createdBy: string) => issuerName.get(createdBy.toLowerCase()) ?? createdBy;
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
          <div className="hidden md:block">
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
                      <TD className="max-w-48 truncate text-xs text-fg">{issuerLabel(row.createdBy)}</TD>
                      <TD><Badge tone={role === "owner" ? "success" : role === "reseller" ? "info" : "neutral"}>{role}</Badge></TD>
                      <TD className="mono text-xs">{formatNumber(numberFrom(row.keys))}</TD>
                      <TD className="mono text-xs text-muted">{formatNumber(numberFrom(row.active))}</TD>
                      <TD className="mono text-xs text-muted">{formatNumber(numberFrom(row.credits))}</TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </div>
          <div className="space-y-2 p-3 md:hidden">
            {issuerRows.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted">No keys generated yet.</p>
            ) : issuerRows.map((row) => {
              const role = issuerRole.get(row.createdBy.toLowerCase()) ?? "unknown";
              return (
                <div key={row.createdBy} className="rounded-lg border border-line-soft bg-ink-2 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 break-all text-xs text-fg">{issuerLabel(row.createdBy)}</p>
                    <Badge tone={role === "owner" ? "success" : role === "reseller" ? "info" : "neutral"} className="shrink-0">{role}</Badge>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2 text-[11px]">
                    <div>
                      <p className="text-muted">Keys</p>
                      <p className="mono text-fg">{formatNumber(numberFrom(row.keys))}</p>
                    </div>
                    <div>
                      <p className="text-muted">Active</p>
                      <p className="mono text-fg">{formatNumber(numberFrom(row.active))}</p>
                    </div>
                    <div>
                      <p className="text-muted">Credits</p>
                      <p className="mono text-fg">{formatNumber(numberFrom(row.credits))}</p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Validation failures</CardTitle>
              <CardDescription>Rejected validation attempts in the last 7 days.</CardDescription>
            </div>
            <ShieldCheck className="size-4 text-warning" />
          </CardHeader>
          <div className="hidden md:block">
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
          </div>
          <div className="space-y-2 p-3 md:hidden">
            {validationFailures.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted">No validation failures recorded.</p>
            ) : validationFailures.map((row) => (
              <div key={row.action} className="rounded-lg border border-line-soft bg-ink-2 p-3">
                <p className="break-all text-xs text-fg">
                  {row.action.replace("license.validate.", "").replaceAll("_", " ")}
                </p>
                <div className="mt-2 flex items-center justify-between text-[11px] text-muted">
                  <span>Count <span className="mono text-fg">{formatNumber(numberFrom(row.count))}</span></span>
                  <span>{row.lastAt ? timeAgo(row.lastAt) : "—"}</span>
                </div>
              </div>
            ))}
          </div>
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
        <div className="hidden md:block">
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
                  <TD><Badge tone={row.active ? "success" : "danger"} dot>{row.active ? "Active" : "Disabled"}</Badge></TD>
                  <TD className="mono text-xs">{formatNumber(numberFrom(row.keys))}</TD>
                  <TD className="mono text-xs text-muted">{formatNumber(numberFrom(row.activeKeys))}</TD>
                  <TD className="mono text-xs text-muted">{formatNumber(numberFrom(row.validations))}</TD>
                  <TD className="mono text-xs text-accent">{formatNumber(numberFrom(row.creditBalance))}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </div>
        <div className="space-y-2 p-3 md:hidden">
          {resellerLeaderboard.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted">No resellers yet.</p>
          ) : resellerLeaderboard.map((row) => (
            <div key={row.id} className="rounded-lg border border-line-soft bg-ink-2 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs text-fg">{row.name}</p>
                  <p className="break-all text-[11px] text-muted">{row.email}</p>
                </div>
                <Badge tone={row.active ? "success" : "danger"} dot className="shrink-0">
                  {row.active ? "Active" : "Disabled"}
                </Badge>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                <div>
                  <p className="text-muted">Keys</p>
                  <p className="mono text-fg">{formatNumber(numberFrom(row.keys))}</p>
                </div>
                <div>
                  <p className="text-muted">Active</p>
                  <p className="mono text-fg">{formatNumber(numberFrom(row.activeKeys))}</p>
                </div>
                <div>
                  <p className="text-muted">Validations</p>
                  <p className="mono text-fg">{formatNumber(numberFrom(row.validations))}</p>
                </div>
                <div>
                  <p className="text-muted">Credits left</p>
                  <p className="mono text-accent">{formatNumber(numberFrom(row.creditBalance))}</p>
                </div>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <p className="text-[11px] text-muted">
        Last 7 days: {formatNumber(stats.createdWeek)} keys created · {formatNumber(stats.validatedToday)} keys validated today.
        {" "}Activity charts use UTC days.
      </p>
    </div>
  );
}
