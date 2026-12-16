import { desc, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { AdminCreditsDialog, AdminInviteForm, RemovePanelUserButton } from "@/components/admin/team-actions";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requirePanelAccessPage } from "@/lib/admin";
import { dbRead } from "@/lib/db";
import { admins, resellers } from "@/lib/db/schema";
import { formatDay } from "@/lib/utils";

export const metadata = { title: "Team" };

export default async function TeamPage() {
  const { role, workspaceId } = await requirePanelAccessPage();
  if (role === "reseller") redirect("/admin");

  const [adminRows, resellerRows] = await Promise.all([
    dbRead.select().from(admins).where(eq(admins.workspaceId, workspaceId)).orderBy(desc(admins.createdAt)),
    dbRead.select().from(resellers).where(eq(resellers.workspaceId, workspaceId)).orderBy(desc(resellers.createdAt)),
  ]);
  const envOwnerEmails = (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  const ownerEmails = new Set([
    ...envOwnerEmails,
    ...adminRows.filter((row) => row.role === "owner").map((row) => row.email.toLowerCase()),
  ]);
  const adminEmails = new Set(
    adminRows.filter((row) => row.role === "admin" && row.active).map((row) => row.email.toLowerCase()),
  );
  const referrals = [...adminRows, ...resellerRows];
  const ownerReferrals = referrals.filter(
    (row) => row.referrerEmail && ownerEmails.has(row.referrerEmail.toLowerCase()),
  ).length;
  const adminReferrals = referrals.filter(
    (row) => row.referrerEmail && adminEmails.has(row.referrerEmail.toLowerCase()),
  ).length;
  const visibleAdminRows = adminRows.filter((row) => row.active);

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
            <CardDescription>Admins manage applications, keys, and reseller accounts. Credits are charged at key generation; only the owner manages admin accounts, balances, and reseller credit adjustments.</CardDescription>
          </div>
        </CardHeader>
        {visibleAdminRows.length === 0 ? (
          <EmptyState title="No team members" description="Claim owner access to start managing the panel." />
        ) : (
          <>
          <div className="hidden md:block">
          <Table>
            <THead>
              <TR>
                <TH>Name</TH>
                <TH>Role</TH>
                <TH>Referred by</TH>
                <TH>Credits</TH>
                <TH>Added</TH>
                {role === "owner" ? <TH className="text-right">Access</TH> : null}
              </TR>
            </THead>
            <TBody>
              {visibleAdminRows.map((row) => (
                <TR key={row.id}>
                  <TD className="text-xs text-fg">{row.name ?? row.email}</TD>
                  <TD>
                    <Badge tone={row.role === "owner" ? "success" : "neutral"}>{row.role}</Badge>
                  </TD>
                  <TD className="text-xs text-muted">{row.referrerEmail ?? "—"}</TD>
                  <TD>
                    {row.role === "owner"
                      ? <Badge tone="neutral">Unlimited</Badge>
                      : role === "owner"
                        ? <AdminCreditsDialog id={row.id} name={row.name ?? row.email} balance={row.creditBalance} />
                        : <span className="mono text-xs">{row.creditBalance}</span>}
                  </TD>
                  <TD className="text-xs text-muted">{formatDay(row.createdAt)}</TD>
                  {role === "owner" ? (
                    <TD className="text-right">
                      {row.role === "owner" ? "—" : <RemovePanelUserButton id={row.id} kind="admin" label={row.name ?? row.email} />}
                    </TD>
                  ) : null}
                </TR>
              ))}
            </TBody>
          </Table>
          </div>
          <div className="space-y-2 p-3 md:hidden">
            {visibleAdminRows.map((row) => (
              <div key={row.id} className="rounded-lg border border-line-soft bg-ink-2 p-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 break-all text-xs text-fg">{row.name ?? row.email}</p>
                  <Badge tone={row.role === "owner" ? "success" : "neutral"} className="shrink-0">{row.role}</Badge>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                  <div>
                    <p className="text-muted">Credits</p>
                    <div className="mt-0.5">
                      {row.role === "owner"
                        ? <Badge tone="neutral">Unlimited</Badge>
                        : role === "owner"
                          ? <AdminCreditsDialog id={row.id} name={row.name ?? row.email} balance={row.creditBalance} />
                          : <span className="mono text-fg">{row.creditBalance}</span>}
                    </div>
                  </div>
                  <div>
                    <p className="text-muted">Added</p>
                    <p className="text-fg">{formatDay(row.createdAt)}</p>
                  </div>
                  <div className="col-span-2 min-w-0">
                    <p className="text-muted">Referred by</p>
                    <p className="break-all text-fg">{row.referrerEmail ?? "—"}</p>
                  </div>
                </div>
                {role === "owner" && row.role !== "owner" ? (
                  <div className="mt-3 flex justify-end border-t border-line-soft pt-3">
                    <RemovePanelUserButton id={row.id} kind="admin" label={row.name ?? row.email} />
                  </div>
                ) : null}
              </div>
            ))}
          </div>
          </>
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
          <>
          <div className="hidden md:block">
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
                  <TD><Badge tone={row.active ? "success" : "danger"}>{row.active ? "Active" : "Disabled"}</Badge></TD>
                  <TD className="text-xs text-muted">{row.referrerEmail ?? "—"}</TD>
                  <TD className="mono text-xs">{row.creditBalance}</TD>
                  <TD className="text-xs text-muted">{formatDay(row.createdAt)}</TD>
                  <TD className="text-right">
                    {row.active ? <RemovePanelUserButton id={row.id} kind="reseller" label={row.name} /> : "—"}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          </div>
          <div className="space-y-2 p-3 md:hidden">
            {resellerRows.map((row) => (
              <div key={row.id} className="rounded-lg border border-line-soft bg-ink-2 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs text-fg">{row.name}</p>
                    <p className="break-all text-[11px] text-muted">{row.email}</p>
                  </div>
                  <Badge tone={row.active ? "success" : "danger"} className="shrink-0">
                    {row.active ? "Active" : "Disabled"}
                  </Badge>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                  <div>
                    <p className="text-muted">Credits</p>
                    <p className="mono text-fg">{row.creditBalance}</p>
                  </div>
                  <div>
                    <p className="text-muted">Added</p>
                    <p className="text-fg">{formatDay(row.createdAt)}</p>
                  </div>
                  <div className="col-span-2 min-w-0">
                    <p className="text-muted">Referred by</p>
                    <p className="break-all text-fg">{row.referrerEmail ?? "—"}</p>
                  </div>
                </div>
                {row.active ? (
                  <div className="mt-3 flex justify-end border-t border-line-soft pt-3">
                    <RemovePanelUserButton id={row.id} kind="reseller" label={row.name} />
                  </div>
                ) : null}
              </div>
            ))}
          </div>
          </>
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
