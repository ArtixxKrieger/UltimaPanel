import { and, desc, eq, sql } from "drizzle-orm";
import { Store, Wallet } from "lucide-react";
import Link from "next/link";
import { NewResellerDialog, ResellerRowActions } from "@/components/admin/reseller-actions";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader, StatCard } from "@/components/ui/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { dbRead } from "@/lib/db";
import { licenses, resellers } from "@/lib/db/schema";
import { requireAdminPage } from "@/lib/admin";
import { formatNumber } from "@/lib/utils";

export const metadata = { title: "Resellers" };
const PAGE_SIZE = 50;

export default async function ResellersPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const { workspaceId, role } = await requireAdminPage();
  const canManageCredits = role === "owner";
  const { page: pageParam } = await searchParams;
  const requestedPage = Math.trunc(Number(pageParam ?? 1));
  const page = Math.min(Math.max(1, Number.isFinite(requestedPage) ? requestedPage : 1), 10_000);

  const [rows, [countRow], [resellerStats], [issuedRow]] = await Promise.all([
    dbRead
      .select({
        id: resellers.id,
        name: resellers.name,
        email: resellers.email,
        creditBalance: resellers.creditBalance,
        active: resellers.active,
        createdAt: resellers.createdAt,
        licenseCount: sql<number>`count(${licenses.id})::int`,
      })
      .from(resellers)
      .leftJoin(
        licenses,
        and(eq(licenses.resellerId, resellers.id), eq(licenses.workspaceId, workspaceId)),
      )
      .where(eq(resellers.workspaceId, workspaceId))
      .groupBy(resellers.id)
      .orderBy(desc(resellers.createdAt))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
    dbRead
      .select({ count: sql<number>`count(*)::int` })
      .from(resellers)
      .where(eq(resellers.workspaceId, workspaceId)),
    dbRead
      .select({
        total: sql<number>`count(*)::int`,
        active: sql<number>`(count(*) filter (where ${resellers.active}))::int`,
        credits: sql<number>`coalesce(sum(${resellers.creditBalance}), 0)::bigint`,
      })
      .from(resellers)
      .where(eq(resellers.workspaceId, workspaceId)),
    dbRead
      .select({ count: sql<number>`count(*)::int` })
      .from(licenses)
      .where(and(eq(licenses.workspaceId, workspaceId), sql`${licenses.resellerId} is not null`)),
  ]);

  const total = countRow?.count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Resellers"
        description="Invite partners to the panel, set their credit balance, and manage their access."
        actions={<NewResellerDialog canAssignCredits={canManageCredits} />}
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatCard label="Resellers" value={formatNumber(resellerStats?.total ?? 0)} sub={`${formatNumber(resellerStats?.active ?? 0)} active`} icon={<Store className="size-4" />} accent />
        <StatCard label="Credits held" value={formatNumber(Number(resellerStats?.credits ?? 0))} sub="Unspent across accounts" icon={<Wallet className="size-4" />} />
        <StatCard
          label="Keys issued"
          value={formatNumber(issuedRow?.count ?? 0)}
          sub="By resellers"
          className="col-span-2 sm:col-span-1"
        />
      </div>

      <Card>
        {rows.length === 0 ? (
          <EmptyState
            title="No resellers yet"
            description="Create a reseller account and share the sign-in link with the invited email."
          />
        ) : (
          <>
          <div className="hidden md:block">
          <Table>
            <THead>
              <TR>
                <TH>Reseller</TH>
                <TH>Credits</TH>
                <TH>Keys</TH>
                <TH>Status</TH>
                <TH className="text-right">Manage</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((row) => (
                <TR key={row.id}>
                  <TD>
                    <p className="text-[13px] text-fg">{row.name}</p>
                    <p className="text-[11px] text-muted">{row.email}</p>
                  </TD>
                  <TD className="mono text-xs text-fg">{formatNumber(row.creditBalance)}</TD>
                  <TD className="mono text-xs text-muted">{formatNumber(row.licenseCount)}</TD>
                  <TD>
                    <Badge tone={row.active ? "success" : "neutral"} dot>
                      {row.active ? "Active" : "Disabled"}
                    </Badge>
                  </TD>
                  <TD className="text-right">
                    <ResellerRowActions
                      id={row.id}
                      name={row.name}
                      active={row.active}
                      credits={row.creditBalance}
                      canManageCredits={canManageCredits}
                    />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          </div>
          <div className="space-y-2 p-3 md:hidden">
            {rows.map((row) => (
              <div key={row.id} className="rounded-lg border border-line-soft bg-ink-2 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[13px] text-fg">{row.name}</p>
                    <p className="break-all text-[11px] text-muted">{row.email}</p>
                  </div>
                  <Badge tone={row.active ? "success" : "neutral"} dot className="shrink-0">
                    {row.active ? "Active" : "Disabled"}
                  </Badge>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                  <div>
                    <p className="text-muted">Credits</p>
                    <p className="mono text-fg">{formatNumber(row.creditBalance)}</p>
                  </div>
                  <div>
                    <p className="text-muted">Keys</p>
                    <p className="mono text-fg">{formatNumber(row.licenseCount)}</p>
                  </div>
                </div>
                <div className="mt-3 flex justify-end border-t border-line-soft pt-3">
                  <ResellerRowActions
                    id={row.id}
                    name={row.name}
                    active={row.active}
                    credits={row.creditBalance}
                    canManageCredits={canManageCredits}
                  />
                </div>
              </div>
            ))}
          </div>
          </>
        )}
      </Card>

      {pages > 1 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <span>Page {page} of {pages}</span>
          <div className="flex gap-2">
            {page > 1 ? (
              <Link href={`/admin/resellers?page=${page - 1}`} className="rounded-md border border-line px-2.5 py-1 hover:bg-panel-2">
                Previous
              </Link>
            ) : null}
            {page < pages ? (
              <Link href={`/admin/resellers?page=${page + 1}`} className="rounded-md border border-line px-2.5 py-1 hover:bg-panel-2">
                Next
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
