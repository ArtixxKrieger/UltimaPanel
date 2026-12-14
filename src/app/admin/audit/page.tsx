import { and, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { EmptyState, PageHeader } from "@/components/ui/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { db } from "@/lib/db";
import { auditLogs } from "@/lib/db/schema";
import { requireOwnerPage } from "@/lib/admin";
import { formatDate } from "@/lib/utils";

export const metadata = { title: "Audit log" };

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { workspaceId } = await requireOwnerPage();
  const { q } = await searchParams;
  const search = q?.trim();

  const conditions: SQL[] = [eq(auditLogs.workspaceId, workspaceId)];
  if (search) {
    const clause = or(
      ilike(auditLogs.action, `%${search}%`),
      ilike(auditLogs.actorLabel, `%${search}%`),
      ilike(auditLogs.targetId, `%${search}%`),
    );
    if (clause) conditions.push(clause);
  }

  const rows = await db
    .select()
    .from(auditLogs)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(auditLogs.createdAt))
    .limit(150);

  const [countRow] = await db.select({ count: sql<number>`count(*)::int` }).from(auditLogs)
    .where(eq(auditLogs.workspaceId, workspaceId));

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
            className="rounded-lg border border-line bg-panel-2 px-3 text-xs font-medium text-fg hover:border-[#3a4048]"
          >
            Search
          </button>
        </form>
        <span className="text-[11px] text-muted">{sqlCount(countRow?.count ?? 0)} events recorded</span>
      </Card>

      <Card>
        {rows.length === 0 ? (
          <EmptyState title="Nothing recorded" description="Generate a key or run a validation to see events here." />
        ) : (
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
        )}
      </Card>
    </div>
  );
}

function sqlCount(value: number) {
  return new Intl.NumberFormat("en-US").format(value);
}
