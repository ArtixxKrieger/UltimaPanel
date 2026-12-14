import { and, desc, eq, sql } from "drizzle-orm";
import { Store, Wallet } from "lucide-react";
import { NewResellerDialog, ResellerRowActions } from "@/components/admin/reseller-actions";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader, StatCard } from "@/components/ui/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { db } from "@/lib/db";
import { licenses, resellers } from "@/lib/db/schema";
import { requireAdminPage } from "@/lib/admin";
import { formatNumber } from "@/lib/utils";

export const metadata = { title: "Resellers" };

export default async function ResellersPage() {
  const { workspaceId } = await requireAdminPage();
  const rows = await db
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
    .orderBy(desc(resellers.createdAt));

  const totalCredits = rows.reduce((total, row) => total + row.creditBalance, 0);
  const totalIssued = rows.reduce((total, row) => total + row.licenseCount, 0);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Resellers"
        description="Invite partners to the panel, set their credit balance, and manage their access."
        actions={<NewResellerDialog />}
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatCard label="Resellers" value={formatNumber(rows.length)} sub={`${rows.filter((r) => r.active).length} active`} icon={<Store className="size-4" />} accent />
        <StatCard label="Credits held" value={formatNumber(totalCredits)} sub="Unspent across accounts" icon={<Wallet className="size-4" />} />
        <StatCard label="Keys issued" value={formatNumber(totalIssued)} sub="By resellers" />
      </div>

      <Card>
        {rows.length === 0 ? (
          <EmptyState
            title="No resellers yet"
            description="Create a reseller account and share the sign-in link with the invited email."
          />
        ) : (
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
                    <ResellerRowActions id={row.id} name={row.name} active={row.active} credits={row.creditBalance} />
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
