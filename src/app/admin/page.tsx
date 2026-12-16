import { and, desc, eq, sql } from "drizzle-orm";
import { ArrowUpRight, Boxes, KeyRound, Radar, Store, Wallet } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, StatCard } from "@/components/ui/page";
import { GenerateKeysDialog } from "@/components/admin/generate-keys-dialog";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { dbRead } from "@/lib/db";
import { auditLogs, licenses, products as productsTable, resellers, workspaces } from "@/lib/db/schema";
import { requirePanelAccessPage } from "@/lib/admin";
import { formatNumber, statusTone, timeAgo } from "@/lib/utils";

export const metadata = { title: "Overview" };

export default async function AdminOverviewPage() {
  const { user, role, workspaceId, twoFactorEnabled, memberId, creditBalance, displayName } =
    await requirePanelAccessPage();
  if (role === "reseller") {
    if (!memberId) return null;
    return (
      <ResellerOverview
        resellerId={memberId}
        name={displayName ?? user.name ?? user.email}
        workspaceId={workspaceId}
        twoFactorEnabled={twoFactorEnabled}
        creditBalance={creditBalance ?? 0}
      />
    );
  }
  const workspacePromise = dbRead.query.workspaces.findFirst({ where: eq(workspaces.id, workspaceId) });

  const now = new Date();
  const weekAhead = new Date(now.getTime() + 7 * 86_400_000);
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);

  const [
    workspace,
    [licenseStats],
    [resellerStats],
    [productStats],
    recentLicenses,
    recentAudit,
    topProducts,
  ] = await Promise.all([
    workspacePromise,
    dbRead
      .select({
        total: sql<number>`count(*)::int`,
        active: sql<number>`(count(*) filter (where ${licenses.status} = 'active' and (${licenses.expiresAt} is null or ${licenses.expiresAt} > ${now})))::int`,
        expiring: sql<number>`(count(*) filter (where ${licenses.status} = 'active' and ${licenses.expiresAt} between ${now} and ${weekAhead}))::int`,
        checkedToday: sql<number>`(count(*) filter (where ${licenses.lastValidatedAt} >= ${startOfDay}))::int`,
        createdToday: sql<number>`(count(*) filter (where ${licenses.createdAt} >= ${startOfDay}))::int`,
      })
      .from(licenses)
      .where(eq(licenses.workspaceId, workspaceId)),
    dbRead
      .select({
        total: sql<number>`count(*)::int`,
        active: sql<number>`(count(*) filter (where ${resellers.active}))::int`,
      })
      .from(resellers)
      .where(eq(resellers.workspaceId, workspaceId)),
    dbRead
      .select({
        total: sql<number>`count(*)::int`,
        active: sql<number>`(count(*) filter (where ${productsTable.active}))::int`,
      })
      .from(productsTable)
      .where(eq(productsTable.workspaceId, workspaceId)),
    dbRead.query.licenses.findMany({
      where: eq(licenses.workspaceId, workspaceId),
      with: { product: { columns: { name: true } } },
      orderBy: [desc(licenses.createdAt)],
      limit: 6,
    }),
    role === "owner"
      ? dbRead
          .select({
            id: auditLogs.id,
            action: auditLogs.action,
            actorLabel: auditLogs.actorLabel,
            actorType: auditLogs.actorType,
            createdAt: auditLogs.createdAt,
          })
          .from(auditLogs)
          .where(eq(auditLogs.workspaceId, workspaceId))
          .orderBy(desc(auditLogs.createdAt))
          .limit(8)
      : Promise.resolve([]),
    dbRead
      .select({
        id: productsTable.id,
        name: productsTable.name,
        count: sql<number>`count(${licenses.id})::int`,
      })
      .from(productsTable)
      .leftJoin(
        licenses,
        and(eq(licenses.productId, productsTable.id), eq(licenses.workspaceId, workspaceId)),
      )
      .where(eq(productsTable.workspaceId, workspaceId))
      .groupBy(productsTable.id, productsTable.name)
      .orderBy(desc(sql`count(${licenses.id})`))
      .limit(5),
  ]);

  if (!workspace) throw new Error("Workspace not found.");

  const totalLicenses = licenseStats?.total ?? 0;
  const hasData = totalLicenses > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        description="Everything happening across keys, devices, and resellers."
        actions={
          <Link
            href="/admin/licenses"
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-line bg-panel-2 px-3 text-xs font-medium text-fg transition-colors hover:border-[#3a4048] sm:h-9"
          >
            <KeyRound className="size-3.5" />
            Manage licenses
            <ArrowUpRight className="size-3.5 text-muted" />
          </Link>
        }
      />

      <div className={`grid grid-cols-2 gap-2.5 sm:gap-3 ${role === "admin" ? "lg:grid-cols-5" : "lg:grid-cols-4"}`}>
        <StatCard
          label="Active keys"
          value={formatNumber(licenseStats?.active ?? 0)}
          sub={`${formatNumber(totalLicenses)} total`}
          icon={<KeyRound className="size-4" />}
          accent
        />
        {role === "admin" ? (
          <StatCard
            label="Credits"
            value={formatNumber(creditBalance ?? 0)}
            sub="For generating keys"
            icon={<Wallet className="size-4" />}
            accent
          />
        ) : null}
        <StatCard
          label="Checked today"
          value={formatNumber(licenseStats?.checkedToday ?? 0)}
          sub="Validation API hits"
          icon={<Radar className="size-4" />}
        />
        <StatCard
          label="Expiring 7d"
          value={formatNumber(licenseStats?.expiring ?? 0)}
          sub="Active keys nearing expiry"
          icon={<ArrowUpRight className="size-4" />}
        />
        <StatCard
          label="Resellers"
          value={formatNumber(resellerStats?.active ?? 0)}
          sub={`${formatNumber(resellerStats?.total ?? 0)} accounts`}
          icon={<Store className="size-4" />}
          className={role === "admin" ? "col-span-2 lg:col-span-1" : undefined}
        />
      </div>

      {!hasData ? (
        <Card className="overflow-hidden">
          <div className="grid min-w-0 gap-4 p-4 sm:gap-6 sm:p-6 md:grid-cols-[1.2fr_1fr] md:p-8">
            <div className="min-w-0">
              <p className="text-[11px] font-medium uppercase tracking-widest text-accent">First run</p>
              <h2 className="mt-2 text-lg font-semibold tracking-tight text-fg">Ship your first key in 60 seconds</h2>
              <ol className="mt-4 space-y-3 text-[13px] text-muted">
                <li className="flex gap-3">
                  <span className="mono grid size-5 shrink-0 place-items-center rounded bg-panel-2 text-[10px] text-fg">1</span>
                  Create an application to set its API, security options, and default key duration.
                </li>
                <li className="flex gap-3">
                  <span className="mono grid size-5 shrink-0 place-items-center rounded bg-panel-2 text-[10px] text-fg">2</span>
                  Generate keys in bulk. Plaintext is shown once; only an encrypted copy is stored.
                </li>
                <li className="flex gap-3">
                  <span className="mono grid size-5 shrink-0 place-items-center rounded bg-panel-2 text-[10px] text-fg">3</span>
                  Call your project&apos;s validation endpoint from the app with the key and HWID.
                </li>
              </ol>
              <div className="mt-5 flex flex-wrap gap-2">
                <Link href="/admin/products" className="inline-flex h-10 items-center justify-center rounded-lg bg-accent px-3 text-xs font-medium text-accent-ink hover:bg-accent-dim">
                  Create an application
                </Link>
                <Link href="/admin/licenses" className="inline-flex h-10 items-center justify-center rounded-lg border border-line px-3 text-xs font-medium text-fg hover:bg-panel-2">
                  Generate keys
                </Link>
              </div>
            </div>
            <div className="min-w-0 rounded-xl border border-line-soft bg-ink-2 p-3 sm:p-4">
              <p className="text-[11px] uppercase tracking-wider text-muted">Example request · not executed</p>
              <pre className="mono mt-2 max-w-full whitespace-pre-wrap break-all text-[10px] leading-relaxed text-fg/80 sm:text-[11px]">
{`POST /api/v1/projects/${workspace.publicId}/applications/YOUR_APPLICATION_SLUG/validate
content-type: application/json
x-ultima-timestamp: <unix seconds>
x-ultima-nonce: <unique nonce>
x-ultima-signature: <HMAC-SHA256 signature>

{
  "key": "YOUR-ISSUED-KEY",
  "hwid": "device-fingerprint"
}

// Example response for a valid key:
{ "valid": true, "code": "valid" }`}
              </pre>
            </div>
          </div>
        </Card>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Recent licenses</CardTitle>
              <CardDescription>Newest keys across all applications.</CardDescription>
            </div>
            <Link href="/admin/licenses" className="text-xs text-muted hover:text-fg">
              View all
            </Link>
          </CardHeader>
          <div className="hidden md:block">
            <Table>
              <THead>
                <TR>
                  <TH>Key</TH>
                  <TH>Product</TH>
                  <TH>Status</TH>
                  <TH>Created</TH>
                </TR>
              </THead>
              <TBody>
                {recentLicenses.length === 0 ? (
                  <TR>
                    <TD colSpan={4} className="py-8 text-center text-xs text-muted">
                      No keys yet.
                    </TD>
                  </TR>
                ) : (
                  recentLicenses.map((license) => (
                    <TR key={license.id}>
                      <TD className="mono text-[12px]">{license.keyPreview}</TD>
                      <TD className="text-xs text-muted">{license.product?.name ?? "—"}</TD>
                      <TD>
                        <Badge tone={statusTone(license.status)} className="capitalize">
                          {license.status}
                        </Badge>
                      </TD>
                      <TD className="text-xs text-muted">{timeAgo(license.createdAt)}</TD>
                    </TR>
                  ))
                )}
              </TBody>
            </Table>
          </div>
          <div className="space-y-2 p-3 md:hidden">
            {recentLicenses.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted">No keys yet.</p>
            ) : recentLicenses.map((license) => (
              <div key={license.id} className="rounded-lg border border-line-soft bg-ink-2 p-3">
                <div className="flex items-start justify-between gap-2">
                  <span className="mono min-w-0 break-all text-[11px] text-fg">{license.keyPreview}</span>
                  <Badge tone={statusTone(license.status)} className="shrink-0 capitalize">
                    {license.status}
                  </Badge>
                </div>
                <div className="mt-2 flex items-center justify-between gap-3 text-[11px] text-muted">
                  <span className="truncate">{license.product?.name ?? "—"}</span>
                  <span className="shrink-0">{timeAgo(license.createdAt)}</span>
                </div>
              </div>
            ))}
          </div>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Top applications</CardTitle>
                <CardDescription>Keys issued per application.</CardDescription>
              </div>
              <Boxes className="size-4 text-muted" />
            </CardHeader>
            <CardContent className="space-y-3">
              {topProducts.length === 0 ? (
                <p className="text-xs text-muted">No applications yet.</p>
              ) : (
                topProducts.map((product) => {
                  const max = Math.max(...topProducts.map((item) => item.count), 1);
                  return (
                    <div key={product.id}>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-fg">{product.name}</span>
                        <span className="mono text-muted">{product.count}</span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-ink-2">
                        <div
                          className="h-full rounded-full bg-accent/70"
                          style={{ width: `${Math.max(4, (product.count / max) * 100)}%` }}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>

          {role === "owner" ? (
            <Card>
              <CardHeader>
                <div>
                  <CardTitle>Activity</CardTitle>
                  <CardDescription>Latest audited actions.</CardDescription>
                </div>
                <Link href="/admin/audit" className="text-xs text-muted hover:text-fg">
                  Log
                </Link>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {recentAudit.length === 0 ? (
                  <p className="text-xs text-muted">Nothing recorded yet.</p>
                ) : (
                  recentAudit.map((entry) => (
                    <div key={entry.id} className="flex items-start justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="mono break-all text-xs text-fg/85">{entry.action}</p>
                        <p className="mt-0.5 break-all text-[11px] text-muted">
                          {entry.actorLabel} · {entry.actorType}
                        </p>
                      </div>
                      <span className="shrink-0 whitespace-nowrap text-[11px] text-muted">{timeAgo(entry.createdAt)}</span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>

      <p className="text-[11px] text-muted">
        {formatNumber(productStats?.active ?? 0)} active applications · {formatNumber(licenseStats?.createdToday ?? 0)} keys created today
      </p>
    </div>
  );
}

async function ResellerOverview({
  resellerId,
  name,
  workspaceId,
  twoFactorEnabled,
  creditBalance,
}: {
  resellerId: string;
  name: string;
  workspaceId: string;
  twoFactorEnabled: boolean;
  creditBalance: number;
}) {
  const now = new Date();
  const [products, [stats], recent] = await Promise.all([
    dbRead
      .select({
        id: productsTable.id,
        name: productsTable.name,
        licenseOptions: productsTable.licenseOptions,
        active: productsTable.active,
      })
      .from(productsTable)
      .where(eq(productsTable.workspaceId, workspaceId))
      .orderBy(productsTable.name),
    dbRead
      .select({
        total: sql<number>`count(*)::int`,
        active: sql<number>`(count(*) filter (where ${licenses.status} = 'active' and (${licenses.expiresAt} is null or ${licenses.expiresAt} > ${now})))::int`,
      })
      .from(licenses)
      .where(and(eq(licenses.resellerId, resellerId), eq(licenses.workspaceId, workspaceId))),
    dbRead.query.licenses.findMany({
      where: and(eq(licenses.resellerId, resellerId), eq(licenses.workspaceId, workspaceId)),
      with: { product: { columns: { name: true } } },
      orderBy: [desc(licenses.createdAt)],
      limit: 6,
    }),
  ]);
  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${name}`}
        description="Reseller workspace"
        actions={
          <GenerateKeysDialog
            products={products.filter((product) => product.active)}
            hasApplications={products.length > 0}
            role="reseller"
            availableCredits={creditBalance}
            twoFactorEnabled={twoFactorEnabled}
          />
        }
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard label="Credits" value={formatNumber(creditBalance)} sub="For generating keys" icon={<Wallet className="size-4" />} accent />
        <StatCard label="Active keys" value={formatNumber(stats?.active ?? 0)} sub={`${formatNumber(stats?.total ?? 0)} total`} icon={<KeyRound className="size-4" />} />
        <StatCard
          label="Applications"
          value={formatNumber(products.filter((product) => product.active).length)}
          sub="Available to your account"
          icon={<Boxes className="size-4" />}
          className="col-span-2 lg:col-span-1"
        />
      </div>
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Your recent keys</CardTitle>
            <CardDescription>Keys generated through your reseller account.</CardDescription>
          </div>
          <Link href="/admin/licenses" className="text-xs text-muted hover:text-fg">Manage keys</Link>
        </CardHeader>
        <div className="hidden md:block">
          <Table>
            <THead><TR><TH>Key</TH><TH>Product</TH><TH>Status</TH><TH>Created</TH></TR></THead>
            <TBody>
              {recent.length ? recent.map((license) => (
                <TR key={license.id}>
                  <TD className="mono text-[12px]">{license.keyPreview}</TD>
                  <TD className="text-xs text-muted">{license.product?.name ?? "—"}</TD>
                  <TD><Badge tone={statusTone(license.status)} className="capitalize">{license.status}</Badge></TD>
                  <TD className="text-xs text-muted">{timeAgo(license.createdAt)}</TD>
                </TR>
              )) : <TR><TD colSpan={4} className="py-8 text-center text-xs text-muted">No keys issued yet.</TD></TR>}
            </TBody>
          </Table>
        </div>
        <div className="space-y-2 p-3 md:hidden">
          {recent.length ? recent.map((license) => (
            <div key={license.id} className="rounded-lg border border-line-soft bg-ink-2 p-3">
              <div className="flex items-start justify-between gap-2">
                <span className="mono min-w-0 break-all text-[11px] text-fg">{license.keyPreview}</span>
                <Badge tone={statusTone(license.status)} className="shrink-0 capitalize">{license.status}</Badge>
              </div>
              <div className="mt-2 flex items-center justify-between gap-3 text-[11px] text-muted">
                <span className="truncate">{license.product?.name ?? "—"}</span>
                <span className="shrink-0">{timeAgo(license.createdAt)}</span>
              </div>
            </div>
          )) : <p className="py-4 text-center text-xs text-muted">No keys issued yet.</p>}
        </div>
      </Card>
    </div>
  );
}
