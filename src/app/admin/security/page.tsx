import { and, desc, eq, like, or, sql } from "drizzle-orm";
import { Shield, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { BlacklistManager } from "@/components/admin/blacklist-manager";
import type { BlacklistEntryView } from "@/components/admin/blacklist-manager";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requireAdminPage } from "@/lib/admin";
import { dbRead } from "@/lib/db";
import { admins, auditLogs, blacklistEntries } from "@/lib/db/schema";
import { formatDate } from "@/lib/utils";

export const metadata = { title: "Security" };

const BLACKLIST_PAGE_SIZE = 50;

export default async function SecurityPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const { workspaceId, email } = await requireAdminPage();
  const { page: pageParam } = await searchParams;
  const requestedPage = Math.trunc(Number(pageParam ?? 1));
  const page = Math.min(Math.max(1, Number.isFinite(requestedPage) ? requestedPage : 1), 10_000);
  const ownerEmail = process.env.ADMIN_EMAILS
    ?.split(",")
    .map((value) => value.trim().toLowerCase())
    .includes(email.toLowerCase());
  const [ownerRow, entries, [entryCountRow], recentEvents] = await Promise.all([
    ownerEmail
      ? Promise.resolve(null)
      : dbRead.query.admins.findFirst({
          where: and(eq(admins.workspaceId, workspaceId), eq(admins.email, email.toLowerCase()), eq(admins.role, "owner")),
          columns: { id: true },
        }),
    dbRead
      .select({
        id: blacklistEntries.id,
        type: blacklistEntries.type,
        targetValue: blacklistEntries.targetValue,
        reason: blacklistEntries.reason,
        createdBy: blacklistEntries.createdBy,
        expiresAt: blacklistEntries.expiresAt,
        expired: sql<boolean>`${blacklistEntries.expiresAt} IS NOT NULL AND ${blacklistEntries.expiresAt} <= NOW()`,
      })
      .from(blacklistEntries)
      .where(eq(blacklistEntries.workspaceId, workspaceId))
      .orderBy(desc(blacklistEntries.createdAt))
      .limit(BLACKLIST_PAGE_SIZE)
      .offset((page - 1) * BLACKLIST_PAGE_SIZE),
    dbRead
      .select({ count: sql<number>`count(*)::int` })
      .from(blacklistEntries)
      .where(eq(blacklistEntries.workspaceId, workspaceId)),
    dbRead
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        actorLabel: auditLogs.actorLabel,
        metadata: auditLogs.metadata,
        ip: auditLogs.ip,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.workspaceId, workspaceId),
          or(like(auditLogs.action, "license.validate.%"), like(auditLogs.action, "blacklist.%")),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(30),
  ]);
  const owner = Boolean(ownerEmail) || Boolean(ownerRow);
  const entryTotal = entryCountRow?.count ?? 0;
  const entryPages = Math.max(1, Math.ceil(entryTotal / BLACKLIST_PAGE_SIZE));
  const entryViews: BlacklistEntryView[] = entries.map((entry) => ({
    id: entry.id,
    type: entry.type,
    targetValue: entry.targetValue,
    reason: entry.reason,
    createdBy: entry.createdBy,
    expiresAtLabel: entry.expiresAt ? formatDate(entry.expiresAt) : null,
    expired: entry.expired,
  }));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Security & blacklist"
        description="Block a device identifier or IP address from validating keys in this workspace."
      />

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Shield className="size-4 text-accent" />
            <CardTitle>Blacklist (IP & HWID)</CardTitle>
          </div>
          <CardDescription>
            Blocks apply to all products in this workspace. Device identifiers can be changed by a modified client;
            IP blocks may affect users sharing a network.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <BlacklistManager entries={entryViews} />
          {entryPages > 1 ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span>
                Page {page} of {entryPages} · {entryTotal} entries
              </span>
              <div className="flex gap-2">
                {page > 1 ? (
                  <Link href={`/admin/security?page=${page - 1}`} className="rounded-md border border-line px-2.5 py-1 hover:bg-panel-2">
                    Previous
                  </Link>
                ) : null}
                {page < entryPages ? (
                  <Link href={`/admin/security?page=${page + 1}`} className="rounded-md border border-line px-2.5 py-1 hover:bg-panel-2">
                    Next
                  </Link>
                ) : null}
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Recent security activity</CardTitle>
            <CardDescription>Rejected license validations and blacklist changes, newest first.</CardDescription>
          </div>
          {owner ? (
            <Link href="/admin/audit" className="text-xs text-muted hover:text-fg">
              Full audit log
            </Link>
          ) : null}
        </CardHeader>
        <CardContent>
          {recentEvents.length === 0 ? (
            <div className="flex items-center gap-2 py-2 text-xs text-muted">
              <ShieldAlert className="size-4" />
              No security events recorded yet.
            </div>
          ) : (
            <>
            <div className="hidden md:block">
            <Table className="min-w-[700px]">
              <THead>
                <TR>
                  <TH>Time</TH>
                  <TH>Event</TH>
                  <TH>Actor</TH>
                  <TH>IP</TH>
                  <TH>Device HWID</TH>
                </TR>
              </THead>
              <TBody>
                {recentEvents.map((event) => (
                  <TR key={event.id}>
                    <TD className="text-[11px] text-muted">{formatDate(event.createdAt)}</TD>
                    <TD>
                      <Badge tone={event.action.includes(".blocked_") ? "danger" : "neutral"}>
                        {event.action}
                      </Badge>
                    </TD>
                    <TD className="max-w-40 truncate text-[11px] text-muted">{event.actorLabel}</TD>
                    <TD className="mono text-[11px] text-muted">{event.ip ?? "—"}</TD>
                    <TD className="max-w-48 truncate mono text-[11px] text-muted">
                      {typeof event.metadata?.hwid === "string" ? event.metadata.hwid : "—"}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            </div>
            <div className="space-y-2 md:hidden">
              {recentEvents.map((event) => (
                <div key={event.id} className="rounded-lg border border-line-soft bg-ink-2 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <Badge tone={event.action.includes(".blocked_") ? "danger" : "neutral"} className="min-w-0 break-all">
                      {event.action}
                    </Badge>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                    <div className="col-span-2">
                      <p className="text-muted">Time</p>
                      <p className="text-fg">{formatDate(event.createdAt)}</p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-muted">Actor</p>
                      <p className="break-all text-fg">{event.actorLabel}</p>
                    </div>
                    <div>
                      <p className="text-muted">IP</p>
                      <p className="mono break-all text-fg">{event.ip ?? "—"}</p>
                    </div>
                    <div className="col-span-2 min-w-0">
                      <p className="text-muted">Device HWID</p>
                      <p className="mono break-all text-fg">
                        {typeof event.metadata?.hwid === "string" ? event.metadata.hwid : "—"}
                      </p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
