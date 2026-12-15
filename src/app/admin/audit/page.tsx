import { and, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { Search } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { EmptyState, PageHeader } from "@/components/ui/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { dbRead } from "@/lib/db";
import { auditLogs } from "@/lib/db/schema";
import { requireOwnerPage } from "@/lib/admin";
import { formatDate } from "@/lib/utils";

export const metadata = { title: "Audit log" };

const PAGE_SIZE = 100;

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const { workspaceId } = await requireOwnerPage();
  const { q, page: pageParam } = await searchParams;
  const search = (q ?? "").trim().slice(0, 200);
  const requestedPage = Math.trunc(Number(pageParam ?? 1));
  const page = Math.min(Math.max(1, Number.isFinite(requestedPage) ? requestedPage : 1), 10_000);

  const conditions: SQL[] = [eq(auditLogs.workspaceId, workspaceId)];
  if (search) {
    const clause = or(
      ilike(auditLogs.action, `%${search}%`),
      ilike(auditLogs.actorLabel, `%${search}%`),
      ilike(auditLogs.targetId, `%${search}%`),
    );
    if (clause) conditions.push(clause);
  }
  const where = conditions.length ? and(...conditions) : undefined;

  const [rows, [countRow]] = await Promise.all([
    dbRead
      .select()
      .from(auditLogs)
      .where(where)
      .orderBy(desc(auditLogs.createdAt))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
    dbRead.select({ count: sql<number>`count(*)::int` }).from(auditLogs).where(where),
  ]);
  const total = countRow?.count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Audit log"
        description="Admin, reseller, and API events are retained for 30 days and then automatically removed."
      />

      <Card className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
        <form className="flex flex-1 gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
            <Input name="q" defaultValue={search} placeholder="Filter by action, actor, or target…" className="pl-9" />
          </div>
          <button
            type="submit"
            className="h-10 shrink-0 rounded-lg border border-line bg-panel-2 px-3 text-xs font-medium text-fg hover:border-[#3a4048] sm:h-auto"
          >
            Search
          </button>
        </form>
        <span className="text-[11px] text-muted">{sqlCount(total)} events match</span>
      </Card>

      <Card>
        {rows.length === 0 ? (
          <EmptyState title="Nothing recorded" description="Generate a key or run a validation to see events here." />
        ) : (
          <>
          <div className="hidden md:block">
          <Table>
            <THead>
              <TR>
                <TH>Time</TH>
                <TH>Actor</TH>
                <TH>Action</TH>
                <TH>Target</TH>
                <TH>IP</TH>
                <TH>Metadata</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((row) => (
                <TR key={row.id}>
                  <TD className="text-[11px] text-muted">{formatDate(row.createdAt)}</TD>
                  <TD>
                    <div className="flex items-center gap-2">
                      <Badge tone={row.actorType === "admin" ? "success" : row.actorType === "api" ? "info" : "neutral"}>
                        {row.actorType}
                      </Badge>
                      <span className="max-w-40 truncate text-[11px] text-muted">{row.actorLabel}</span>
                    </div>
                  </TD>
                  <TD className="mono text-[11px] text-fg/85">{row.action}</TD>
                  <TD className="max-w-40 truncate text-[11px] text-muted">
                    {row.targetType ? `${row.targetType}: ${row.targetId ?? "—"}` : "—"}
                  </TD>
                  <TD className="mono text-[11px] text-muted">{row.ip ?? "—"}</TD>
                  <TD className="max-w-64 truncate text-[10px] text-muted">
                    {row.metadata ? JSON.stringify(row.metadata) : "—"}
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
                  <code className="mono min-w-0 break-all text-[11px] text-fg">{row.action}</code>
                  <Badge tone={row.actorType === "admin" ? "success" : row.actorType === "api" ? "info" : "neutral"} className="shrink-0">
                    {row.actorType}
                  </Badge>
                </div>
                <p className="mt-2 break-all text-[11px] text-muted">{row.actorLabel}</p>
                <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                  <div className="col-span-2">
                    <p className="text-muted">Time</p>
                    <p className="text-fg">{formatDate(row.createdAt)}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-muted">Target</p>
                    <p className="break-all text-fg">
                      {row.targetType ? `${row.targetType}: ${row.targetId ?? "—"}` : "—"}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted">IP</p>
                    <p className="mono break-all text-fg">{row.ip ?? "—"}</p>
                  </div>
                  <div className="col-span-2 min-w-0">
                    <p className="text-muted">Metadata</p>
                    <p className="mono break-all text-[10px] text-fg/80">
                      {row.metadata ? JSON.stringify(row.metadata) : "—"}
                    </p>
                  </div>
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
              <Link
                href={`/admin/audit?${new URLSearchParams({ ...(search ? { q: search } : {}), page: String(page - 1) }).toString()}`}
                className="rounded-md border border-line px-2.5 py-1 hover:bg-panel-2"
              >
                Previous
              </Link>
            ) : null}
            {page < pages ? (
              <Link
                href={`/admin/audit?${new URLSearchParams({ ...(search ? { q: search } : {}), page: String(page + 1) }).toString()}`}
                className="rounded-md border border-line px-2.5 py-1 hover:bg-panel-2"
              >
                Next
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function sqlCount(value: number) {
  return new Intl.NumberFormat("en-US").format(value);
}
