import { and, desc, eq, sql } from "drizzle-orm";
import { ArrowUpRight, Boxes, KeyRound, Radar, Store, Wallet } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, StatCard } from "@/components/ui/page";
import { GenerateKeysDialog } from "@/components/admin/generate-keys-dialog";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { dbRead } from "@/lib/db";
import { admins, auditLogs, licenses, products as productsTable, resellers, workspaces } from "@/lib/db/schema";
import { isTwoFactorEnabled, requirePanelAccessPage } from "@/lib/admin";
import { formatNumber, statusTone, timeAgo } from "@/lib/utils";

export const metadata = { title: "Overview" };

export default async function AdminOverviewPage() {
  const { user, role, workspaceId } = await requirePanelAccessPage();
  if (role === "reseller") {
    return (
      <ResellerOverview
        userId={user.id}
        email={user.email}
        workspaceId={workspaceId}
        twoFactorEnabled={await isTwoFactorEnabled(user.id)}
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
    adminWallet,
    recentAudit,
    topProducts,
  ] = await Promise.all([
    workspacePromise,
    dbRead
      .select({
        total: sql<number>`count(*)::int`,
        active: sql<number>`(count(*) filter (where ${licenses.status} = 'active'))::int`,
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
    role === "admin"
      ? dbRead.query.admins.findFirst({
          where: and(eq(admins.userId, user.id), eq(admins.workspaceId, workspaceId), eq(admins.role, "admin")),
          columns: { creditBalance: true },
        })
      : Promise.resolve(null),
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
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-panel-2 px-3 text-xs font-medium text-fg transition-colors hover:border-[#3a4048]"
          >
            <KeyRound className="size-3.5" />
            Manage licenses
            <ArrowUpRight className="size-3.5 text-muted" />
          </Link>
        }
      />

      <div className={`grid grid-cols-2 gap-3 ${role === "admin" ? "lg:grid-cols-5" : "lg:grid-cols-4"}`}>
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
            value={formatNumber(adminWallet?.creditBalance ?? 0)}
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
        />
      </div>

      {!hasData ? (
        <Card className="overflow-hidden">
          <div className="grid gap-6 p-6 md:grid-cols-[1.2fr_1fr] md:p-8">
            <div>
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
                <Link href="/admin/products" className="rounded-lg bg-accent px-3 py-2 text-xs font-medium text-accent-ink hover:bg-accent-dim">
                  Create an application
                </Link>
                <Link href="/admin/licenses" className="rounded-lg border border-line px-3 py-2 text-xs font-medium text-fg hover:bg-panel-2">
                  Generate keys
                </Link>
              </div>
            </div>
            <div className="rounded-xl border border-line-soft bg-ink-2 p-4">
              <p className="text-[11px] uppercase tracking-wider text-muted">Example request · not executed</p>
              <pre className="mono mt-2 overflow-x-auto text-[11px] leading-relaxed text-fg/80">
{`POST /api/v1/projects/${workspace.publicId}/validate
content-type: application/json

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
                        <p className="mono truncate text-[11px] text-fg/85">{entry.action}</p>
                        <p className="truncate text-[11px] text-muted">
                          {entry.actorLabel} · {entry.actorType}
                        </p>
                      </div>
                      <span className="shrink-0 text-[10px] text-muted">{timeAgo(entry.createdAt)}</span>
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
  userId,
  email,
  workspaceId,
  twoFactorEnabled,
}: {
  userId: string;
  email: string;
  workspaceId: string;
  twoFactorEnabled: boolean;
}) {
  const reseller = await dbRead.query.resellers.findFirst({
    where: and(eq(resellers.userId, userId), eq(resellers.workspaceId, workspaceId)),
    columns: { id: true, name: true, creditBalance: true },
  });
  if (!reseller) return null;

  const [products, [stats], recent] = await Promise.all([
    dbRead
      .select({
        id: productsTable.id,
        name: productsTable.name,
        defaultDurationDays: productsTable.defaultDurationDays,
        priceCredits: productsTable.priceCredits,
        priceUnit: productsTable.priceUnit,
        active: productsTable.active,
      })
      .from(productsTable)
      .where(eq(productsTable.workspaceId, workspaceId))
      .orderBy(productsTable.name),
    dbRead
      .select({
        total: sql<number>`count(*)::int`,
        active: sql<number>`(count(*) filter (where ${licenses.status} = 'active'))::int`,
      })
      .from(licenses)
      .where(and(eq(licenses.resellerId, reseller.id), eq(licenses.workspaceId, workspaceId))),
    dbRead.query.licenses.findMany({
      where: and(eq(licenses.resellerId, reseller.id), eq(licenses.workspaceId, workspaceId)),
      with: { product: { columns: { name: true } } },
      orderBy: [desc(licenses.createdAt)],
      limit: 6,
    }),
  ]);
  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${reseller.name}`}
        description={`Reseller workspace · ${email}`}
        actions={
          <GenerateKeysDialog
            products={products.filter((product) => product.active)}
            hasApplications={products.length > 0}
            role="reseller"
            availableCredits={reseller.creditBalance}
            twoFactorEnabled={twoFactorEnabled}
          />
        }
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard label="Credits" value={formatNumber(reseller.creditBalance)} sub="For generating keys" icon={<Wallet className="size-4" />} accent />
        <StatCard label="Active keys" value={formatNumber(stats?.active ?? 0)} sub={`${formatNumber(stats?.total ?? 0)} total`} icon={<KeyRound className="size-4" />} />
        <StatCard label="Applications" value={formatNumber(products.filter((product) => product.active).length)} sub="Available to your account" icon={<Boxes className="size-4" />} />
      </div>
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Your recent keys</CardTitle>
            <CardDescription>Keys generated through your reseller account.</CardDescription>
          </div>
          <Link href="/admin/licenses" className="text-xs text-muted hover:text-fg">Manage keys</Link>
        </CardHeader>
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
      </Card>
    </div>
  );
}
