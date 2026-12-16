import { and, desc, eq, gt, ilike, isNull, or, sql, type SQL } from "drizzle-orm";
import { Filter, X } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BulkLicenseActions } from "@/components/admin/bulk-license-actions";
import { GenerateKeysDialog } from "@/components/admin/generate-keys-dialog";
import { LicenseActions } from "@/components/admin/license-actions";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { EmptyState, PageHeader } from "@/components/ui/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { dbRead } from "@/lib/db";
import { requirePanelAccessPage } from "@/lib/admin";
import { activations, admins, licenses, products, resellers } from "@/lib/db/schema";
import { hashKey } from "@/lib/keys";
import { formatDay, formatNumber, statusTone, timeAgo } from "@/lib/utils";
import { isSafeUuid } from "@/lib/sanitize";

export const metadata = { title: "Licenses" };

const PAGE_SIZE = 40;

type SearchParams = { q?: string; status?: string; product?: string; page?: string };

export default async function LicensesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const { user, role, workspaceId, twoFactorEnabled, memberId, creditBalance, displayName } =
    await requirePanelAccessPage();
  const q = (params.q ?? "").trim().slice(0, 200);
  const status = params.status ?? "all";
  const rawProductId = params.product ?? "all";
  const productId = rawProductId === "all" || isSafeUuid(rawProductId) ? rawProductId : "all";
  const requestedPage = Math.trunc(Number(params.page ?? 1));
  const page = Math.min(Math.max(1, Number.isFinite(requestedPage) ? requestedPage : 1), 10_000);
  const now = new Date();

  let availableCredits: number | null = null;
  const conditions: SQL[] = [eq(licenses.workspaceId, workspaceId)];
  if (role === "reseller") {
    if (!memberId) redirect("/admin");
    availableCredits = creditBalance ?? 0;
    conditions.push(eq(licenses.resellerId, memberId));
  } else if (role === "admin") {
    availableCredits = creditBalance ?? 0;
  }
  if (q) {
    const search = or(
      ilike(licenses.keyPreview, `%${q}%`),
      ilike(licenses.ownerEmail, `%${q}%`),
      ilike(licenses.createdByName, `%${q}%`),
      ilike(licenses.hwid, `%${q}%`),
      ilike(licenses.note, `%${q}%`),
      eq(licenses.keyHash, hashKey(q)),
      sql`exists (select 1 from ${activations} where ${activations.licenseId} = ${licenses.id} and (${activations.hwid} ilike ${`%${q}%`} or ${activations.ip} ilike ${`%${q}%`}))`,
    );
    if (search) conditions.push(search);
  }
  if (status === "active") {
    conditions.push(sql`${licenses.status} = 'active' and (${licenses.expiresAt} is null or ${licenses.expiresAt} > ${now})`);
  } else if (status === "expired") {
    conditions.push(sql`${licenses.expiresAt} is not null and ${licenses.expiresAt} <= ${now}`);
  } else if (status === "disabled") {
    conditions.push(eq(licenses.status, "disabled"));
  } else if (status === "revoked") {
    conditions.push(eq(licenses.status, "revoked"));
  } else if (status === "unactivated") {
    conditions.push(and(isNull(licenses.expiresAt), gt(licenses.durationDays, 0))!);
  }
  if (productId !== "all") conditions.push(eq(licenses.productId, productId));

  const where = conditions.length ? and(...conditions) : undefined;

  const [rows, [countRow], productOptions, adminNameRows, resellerNameRows] = await Promise.all([
    dbRead.query.licenses.findMany({
      where,
      with: { product: { columns: { name: true } }, reseller: { columns: { name: true } } },
      orderBy: [desc(licenses.createdAt)],
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
    }),
    dbRead.select({ count: sql<number>`count(*)::int` }).from(licenses).where(where),
    dbRead
      .select({
        id: products.id,
        name: products.name,
        licenseOptions: products.licenseOptions,
        active: products.active,
      })
      .from(products)
      .where(eq(products.workspaceId, workspaceId))
      .orderBy(products.name),
    dbRead
      .select({ email: admins.email, name: admins.name })
      .from(admins)
      .where(eq(admins.workspaceId, workspaceId)),
    dbRead
      .select({ email: resellers.email, name: resellers.name })
      .from(resellers)
      .where(eq(resellers.workspaceId, workspaceId)),
  ]);

  const activationStats = rows.length
    ? (
        await dbRead.execute<{ license_id: string; active_devices: number; total_devices: number }>(sql`
          SELECT license_id,
            count(*) filter (where is_active)::int AS active_devices,
            count(*)::int AS total_devices
          FROM ${activations}
          WHERE ${activations.licenseId} IN (${sql.join(rows.map((row) => sql`${row.id}`), sql`, `)})
          GROUP BY license_id
        `)
      ).rows
    : [];
  const deviceStatsByLicense = new Map(
    activationStats.map((stats) => [
      stats.license_id,
      { activeDevices: Number(stats.active_devices) || 0, totalDevices: Number(stats.total_devices) || 0 },
    ]),
  );

  const total = countRow?.count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const creatorNames = new Map<string, string>();
  for (const row of resellerNameRows) {
    if (row.name?.trim()) creatorNames.set(row.email.toLowerCase(), row.name.trim());
  }
  for (const row of adminNameRows) {
    if (row.name?.trim()) creatorNames.set(row.email.toLowerCase(), row.name.trim());
  }
  if (displayName?.trim()) creatorNames.set(user.email.toLowerCase(), displayName.trim());

  function creatorNameFor(license: (typeof rows)[number]) {
    const stored = license.createdByName?.trim();
    if (stored) return stored;
    if (license.reseller?.name) return license.reseller.name;
    const email = license.ownerEmail?.toLowerCase();
    return (email && creatorNames.get(email)) || license.ownerEmail || "—";
  }

  function pageHref(target: number) {
    const query = new URLSearchParams();
    if (q) query.set("q", q);
    if (status !== "all") query.set("status", status);
    if (productId !== "all") query.set("product", productId);
    query.set("page", String(target));
    return `/admin/licenses?${query.toString()}`;
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={role === "reseller" ? "My keys" : "Licenses"}
        description={`${formatNumber(total)} key${total === 1 ? " matches" : "s match"} the current filters.`}
        actions={
          <div className="flex w-full flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
            {role === "owner" ? <BulkLicenseActions twoFactorEnabled={twoFactorEnabled} /> : null}
            <GenerateKeysDialog
              products={productOptions.filter((product) => product.active)}
              hasApplications={productOptions.length > 0}
              role={role}
              availableCredits={availableCredits}
              twoFactorEnabled={twoFactorEnabled}
            />
          </div>
        }
      />

      <Card className="p-3">
        <form className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Input
              name="q"
              defaultValue={q}
              placeholder="Search key, creator, HWID, IP, or note…"
              className="sm:min-w-64"
            />
          </div>
          <Select name="status" defaultValue={status} className="sm:w-40">
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="unactivated">Not activated</option>
            <option value="expired">Expired</option>
            <option value="disabled">Disabled</option>
            <option value="revoked">Revoked</option>
          </Select>
          <Select name="product" defaultValue={productId} className="sm:w-44">
            <option value="all">All applications</option>
            {productOptions.map((product) => (
              <option key={product.id} value={product.id}>
                {product.name}
              </option>
            ))}
          </Select>
          <button
            type="submit"
            className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-panel-2 px-3 text-xs font-medium text-fg transition-colors hover:border-[#3a4048] sm:h-9 sm:w-auto"
          >
            <Filter className="size-3.5" />
            Filter
          </button>
          {q || status !== "all" || productId !== "all" ? (
            <Link
              href="/admin/licenses"
              className="inline-flex h-10 w-full items-center justify-center gap-1 rounded-lg px-2 text-xs text-muted hover:text-fg sm:h-9 sm:w-auto"
            >
              <X className="size-3.5" />
              Clear
            </Link>
          ) : null}
        </form>
      </Card>

      <Card>
        {rows.length === 0 ? (
          <EmptyState
            title={total === 0 && !q ? "No licenses yet" : "No matches"}
            description={
              total === 0 && !q
                ? "Generate your first batch of keys. They are shown once, so copy or export them immediately."
                : "Try a different key preview, creator, or status filter."
            }
          />
        ) : (
          <>
          <div className="hidden md:block">
          <Table>
            <THead>
              <TR>
                <TH>Key</TH>
                <TH>Application</TH>
                <TH>Status</TH>
                <TH>Plan</TH>
                <TH>Expires</TH>
                <TH>Generated by</TH>
                <TH>Devices</TH>
                <TH>Last check</TH>
                <TH className="text-right">Actions</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((license) => {
                const expired =
                  license.status === "active" && license.expiresAt !== null && license.expiresAt <= now;
                const deviceStats = deviceStatsByLicense.get(license.id);
                const activeDevices = deviceStats?.activeDevices ?? 0;
                return (
                  <TR key={license.id}>
                    <TD>
                      <span className="mono text-[12px] text-fg">{license.keyPreview}</span>
                      {license.note ? (
                        <p className="max-w-40 truncate text-[10px] text-muted">{license.note}</p>
                      ) : null}
                    </TD>
                    <TD className="text-xs text-muted">{license.product?.name ?? "—"}</TD>
                    <TD>
                      <div className="flex items-center gap-1.5">
                        <Badge tone={statusTone(license.status)} className="capitalize">
                          {license.status}
                        </Badge>
                        {expired ? <Badge tone="warning">expired</Badge> : null}
                      </div>
                    </TD>
                    <TD className="text-xs text-muted">
                      {license.durationDays === 0 ? "Lifetime" : `${license.durationDays}d`}
                    </TD>
                    <TD className="text-xs text-muted">
                      {license.expiresAt
                        ? formatDay(license.expiresAt)
                        : license.durationDays === 0
                          ? "Never"
                          : "On activation"}
                    </TD>
                    <TD className="max-w-40 truncate text-xs text-muted">{creatorNameFor(license)}</TD>
                    <TD className="text-[11px] text-muted">
                      <span className="mono text-fg">
                        {activeDevices} / {license.deviceLimit}
                      </span>
                      <p className="text-[10px]">
                        {deviceStats?.totalDevices
                          ? `${deviceStats.totalDevices} recorded`
                          : "No activations"}
                      </p>
                    </TD>
                    <TD className="text-xs text-muted">{timeAgo(license.lastValidatedAt)}</TD>
                    <TD className="text-right">
                      <LicenseActions
                        licenseId={license.id}
                        preview={license.keyPreview}
                        status={license.status}
                        durationDays={license.durationDays}
                        role={role}
                        deviceLimit={license.deviceLimit}
                        activeDevices={activeDevices}
                        canManageDuration={role === "owner" || license.salePriceCredits === 0}
                      />
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
          </div>
          <div className="space-y-2 p-3 md:hidden">
            {rows.map((license) => {
              const expired =
                license.status === "active" && license.expiresAt !== null && license.expiresAt <= now;
              const deviceStats = deviceStatsByLicense.get(license.id);
              const activeDevices = deviceStats?.activeDevices ?? 0;
              return (
                <div key={license.id} className="rounded-lg border border-line-soft bg-ink-2 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="mono block break-all text-[11px] text-fg">{license.keyPreview}</span>
                      {license.note ? (
                        <p className="mt-0.5 truncate text-[10px] text-muted">{license.note}</p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Badge tone={statusTone(license.status)} className="capitalize">
                        {license.status}
                      </Badge>
                      {expired ? <Badge tone="warning">expired</Badge> : null}
                      <LicenseActions
                        licenseId={license.id}
                        preview={license.keyPreview}
                        status={license.status}
                        durationDays={license.durationDays}
                        role={role}
                        deviceLimit={license.deviceLimit}
                        activeDevices={activeDevices}
                        canManageDuration={role === "owner" || license.salePriceCredits === 0}
                      />
                    </div>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                    <div className="min-w-0">
                      <p className="text-muted">Application</p>
                      <p className="truncate text-fg">{license.product?.name ?? "—"}</p>
                    </div>
                    <div>
                      <p className="text-muted">Plan</p>
                      <p className="text-fg">{license.durationDays === 0 ? "Lifetime" : `${license.durationDays}d`}</p>
                    </div>
                    <div>
                      <p className="text-muted">Expires</p>
                      <p className="text-fg">
                        {license.expiresAt
                          ? formatDay(license.expiresAt)
                          : license.durationDays === 0
                            ? "Never"
                            : "On activation"}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted">Devices</p>
                      <p className="mono text-fg">{activeDevices} / {license.deviceLimit}</p>
                    </div>
                    <div className="col-span-2 min-w-0">
                      <p className="text-muted">Generated by</p>
                      <p className="break-words text-fg">{creatorNameFor(license)}</p>
                    </div>
                    <div className="col-span-2 flex items-center justify-between gap-2">
                      <span className="text-muted">Last check</span>
                      <span className="text-muted">{timeAgo(license.lastValidatedAt)}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          </>
        )}
      </Card>

      {pages > 1 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <span>
            Page {page} of {pages}
          </span>
          <div className="flex gap-2">
            {page > 1 ? (
              <Link href={pageHref(page - 1)} className="rounded-md border border-line px-2.5 py-1 hover:bg-panel-2">
                Previous
              </Link>
            ) : null}
            {page < pages ? (
              <Link href={pageHref(page + 1)} className="rounded-md border border-line px-2.5 py-1 hover:bg-panel-2">
                Next
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
