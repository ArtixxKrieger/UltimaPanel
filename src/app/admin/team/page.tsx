import { desc, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { AdminCreditsDialog, AdminInviteForm, RemovePanelUserButton } from "@/components/admin/team-actions";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requirePanelAccessPage } from "@/lib/admin";
import { db } from "@/lib/db";
import { admins, resellers } from "@/lib/db/schema";
import { formatDay } from "@/lib/utils";

export const metadata = { title: "Team" };

export default async function TeamPage() {
  const { role, workspaceId } = await requirePanelAccessPage();
  if (role === "reseller") redirect("/admin");

  const [adminRows, resellerRows] = await Promise.all([
    db.select().from(admins).where(eq(admins.workspaceId, workspaceId)).orderBy(desc(admins.createdAt)),
    db.select().from(resellers).where(eq(resellers.workspaceId, workspaceId)).orderBy(desc(resellers.createdAt)),
  ]);
  const ownerEmail = adminRows.find((row) => row.role === "owner")?.email;
  const adminEmails = new Set(adminRows.filter((row) => row.role === "admin").map((row) => row.email));
  const referrals = [...adminRows, ...resellerRows];
  const ownerReferrals = referrals.filter((row) => row.referrerEmail === ownerEmail).length;
  const adminReferrals = referrals.filter((row) => row.referrerEmail && adminEmails.has(row.referrerEmail)).length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Team"
        description="Manage panel access. Accounts must sign in with the invited email address."
      />

      {role === "owner" ? (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Add an admin</CardTitle>
              <CardDescription>They can manage applications, keys, and resellers. Set starting credits for key generation; audit access stays owner-only.</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <AdminInviteForm />
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Admins</CardTitle>
            <CardDescription>Admins manage applications, keys, and reseller accounts. Credits are charged at key generation; only the owner manages admin accounts and balances.</CardDescription>
          </div>
        </CardHeader>
        {adminRows.length === 0 ? (
          <EmptyState title="No team members" description="Claim owner access to start managing the panel." />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Email</TH>
                <TH>Role</TH>
                <TH>Referred by</TH>
                <TH>Credits</TH>
                <TH>Added</TH>
                {role === "owner" ? <TH className="text-right">Access</TH> : null}
              </TR>
            </THead>
            <TBody>
              {adminRows.map((row) => (
                <TR key={row.id}>
                  <TD className="text-xs text-fg">{row.email}</TD>
                  <TD>
                    <Badge tone={row.role === "owner" ? "success" : "neutral"}>{row.role}</Badge>
                  </TD>
                  <TD className="text-xs text-muted">{row.referrerEmail ?? "—"}</TD>
                  <TD>
                    {row.role === "owner"
                      ? <Badge tone="neutral">Unlimited</Badge>
                      : role === "owner"
                        ? <AdminCreditsDialog id={row.id} email={row.email} balance={row.creditBalance} />
                        : <span className="mono text-xs">{row.creditBalance}</span>}
                  </TD>
                  <TD className="text-xs text-muted">{formatDay(row.createdAt)}</TD>
                  {role === "owner" ? (
                    <TD className="text-right">
                      {row.role === "owner" ? "—" : <RemovePanelUserButton id={row.id} kind="admin" label={row.email} />}
                    </TD>
                  ) : null}
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Resellers</CardTitle>
            <CardDescription>Resellers sign in with their assigned email and manage only the keys they issue.</CardDescription>
          </div>
        </CardHeader>
        {resellerRows.length === 0 ? (
          <EmptyState title="No resellers yet" description="Add a reseller from the Resellers page." />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Account</TH>
                <TH>Status</TH>
                <TH>Referred by</TH>
                <TH>Credits</TH>
                <TH>Added</TH>
                <TH className="text-right">Access</TH>
              </TR>
            </THead>
            <TBody>
              {resellerRows.map((row) => (
                <TR key={row.id}>
                  <TD>
                    <p className="text-xs text-fg">{row.name}</p>
                    <p className="text-[11px] text-muted">{row.email}</p>
                  </TD>
                  <TD><Badge tone={row.active ? "success" : "neutral"}>{row.active ? "Active" : "Disabled"}</Badge></TD>
                  <TD className="text-xs text-muted">{row.referrerEmail ?? "—"}</TD>
                  <TD className="mono text-xs">{row.creditBalance}</TD>
                  <TD className="text-xs text-muted">{formatDay(row.createdAt)}</TD>
                  <TD className="text-right"><RemovePanelUserButton id={row.id} kind="reseller" label={row.name} /></TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Referral activity</CardTitle>
            <CardDescription>Owner and admin invitations are attributed to the person who added the account.</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          <ReferralCount label="Owner referrals" value={ownerReferrals} />
          <ReferralCount label="Admin referrals" value={adminReferrals} />
          <p className="text-[11px] leading-relaxed text-muted sm:col-span-2">
            Referral attribution is tracked here. Reseller rewards are applied as credits from the Resellers page;
            automatic cash payouts are not configured.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

function ReferralCount({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-line-soft bg-ink-2 px-3 py-2.5">
      <p className="text-[10px] uppercase tracking-wider text-muted">{label}</p>
      <p className="mono mt-1 text-lg text-fg">{value}</p>
    </div>
  );
}
