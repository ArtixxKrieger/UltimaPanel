import { desc, eq, sql } from "drizzle-orm";
import { Copy, Store, Wallet } from "lucide-react";
import { NewResellerDialog, ResellerRowActions } from "@/components/admin/reseller-actions";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader, StatCard } from "@/components/ui/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { db } from "@/lib/db";
import { licenses, resellers } from "@/lib/db/schema";
import { requireAdminPage } from "@/lib/admin";
import { formatNumber } from "@/lib/utils";

export const metadata = { title: "Resellers" };

export default async function ResellersPage() {
  await requireAdminPage();
  const rows = await db
    .select({
      id: resellers.id,
      name: resellers.name,
      email: resellers.email,
      apiKeyPreview: resellers.apiKeyPreview,
      creditBalance: resellers.creditBalance,
      active: resellers.active,
      createdAt: resellers.createdAt,
      licenseCount: sql<number>`count(${licenses.id})::int`,
    })
    .from(resellers)
    .leftJoin(licenses, eq(licenses.resellerId, resellers.id))
    .groupBy(resellers.id)
    .orderBy(desc(resellers.createdAt));

  const totalCredits = rows.reduce((total, row) => total + row.creditBalance, 0);
  const totalIssued = rows.reduce((total, row) => total + row.licenseCount, 0);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Resellers"
        description="Give partners an API key and a credit balance. They mint keys without console access."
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
            description="Create a reseller, hand them the one-time API key, and they can generate keys with credits you control."
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Reseller</TH>
                <TH>API key</TH>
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
                  <TD>
                    <span className="mono text-[11px] text-muted">{row.apiKeyPreview}</span>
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

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Reseller API</CardTitle>
            <CardDescription>Bearer-authenticated, charged at the selected product price.</CardDescription>
          </div>
          <Copy className="size-4 text-muted" />
        </CardHeader>
        <CardContent>
          <pre className="mono overflow-x-auto rounded-lg border border-line bg-ink-2 p-3 text-[11px] leading-relaxed text-fg/80">
{`POST /api/v1/reseller/keys
authorization: Bearer rk_xxxxxxxx

{ "quantity": 10, "durationDays": 30, "productId": null }

→ 201 { "ok": true, "creditBalance": 90, "keys": [...] }

GET /api/v1/reseller/keys   # balance + recent keys`}
          </pre>
        </CardContent>
      </Card>
    </div>
  );
}
