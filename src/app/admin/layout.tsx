import { ShieldAlert, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AdminNav } from "@/components/admin-nav";
import { ClaimAdmin } from "@/components/claim-admin";
import { Logo } from "@/components/logo";
import { SignOutButton } from "@/components/sign-out-button";
import { adminExists, getPanelRole, requirePanelAccess } from "@/lib/admin";
import { getSessionUser } from "@/lib/auth/server";
import { db } from "@/lib/db";
import { appSettings } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const user = await getSessionUser();
  if (!user) redirect("/auth/sign-in");

  const role = await getPanelRole(user);
  if (!role) {
    const hasOwner = (await adminExists()) || Boolean(process.env.ADMIN_EMAILS?.trim());
    return (
      <div className="grid min-h-dvh place-items-center px-6">
        <div className="w-full max-w-md rounded-xl border border-line bg-panel p-6 text-center">
          {hasOwner ? (
            <>
              <span className="mx-auto grid size-11 place-items-center rounded-full border border-danger/25 bg-danger/10 text-danger">
                <ShieldAlert className="size-5" />
              </span>
              <h1 className="mt-4 text-base font-semibold text-fg">Admin access required</h1>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
                You are signed in as <span className="text-fg">{user.email}</span>, which is not an owner. Ask an
                existing owner to add you, or set <code className="mono text-[11px] text-accent">ADMIN_EMAILS</code>.
              </p>
            </>
          ) : (
            <>
              <span className="mx-auto grid size-11 place-items-center rounded-full border border-accent/25 bg-accent/10 text-accent">
                <ShieldCheck className="size-5" />
              </span>
              <h1 className="mt-4 text-base font-semibold text-fg">Set up the owner account</h1>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
                No owner exists yet. Claim access for <span className="text-fg">{user.email}</span> to open the admin
                console. This can only be done once.
              </p>
              <div className="mt-5 flex justify-center">
                <ClaimAdmin />
              </div>
            </>
          )}
          <div className="mt-6 flex items-center justify-center gap-3 border-t border-line-soft pt-4">
            <SignOutButton />
          </div>
        </div>
      </div>
    );
  }

  await requirePanelAccess();
  const nameSetting = await db.query.appSettings.findFirst({ where: eq(appSettings.key, "panel_name") });
  const panelName = typeof nameSetting?.value === "string" ? nameSetting.value : "Ultima";

  return (
    <div className="min-h-dvh">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 flex-col border-r border-line-soft bg-ink-2/70 px-4 py-5 lg:flex">
        <Link href="/admin" className="px-2">
          <Logo name={panelName} />
        </Link>
        <div className="mt-6 flex-1">
          <AdminNav role={role} />
        </div>
        <div className="rounded-lg border border-line-soft bg-panel/60 p-3">
          <p className="text-[11px] uppercase tracking-wider text-muted">Signed in</p>
          <p className="mt-0.5 truncate text-xs text-fg">{user.email}</p>
          <div className="mt-2 flex items-center justify-between">
            <span className="rounded border border-accent/25 bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-accent">
              {role}
            </span>
            <SignOutButton />
          </div>
        </div>
      </aside>

      <div className="lg:pl-60">
        <header className="sticky top-0 z-30 border-b border-line-soft bg-ink/85 backdrop-blur">
          <div className="flex h-14 items-center justify-between gap-4 px-4 lg:px-8">
            <div className="flex items-center gap-3 lg:hidden">
              <Link href="/admin">
                <Logo name={panelName} />
              </Link>
            </div>
            <div className="hidden items-center gap-2 text-[13px] text-muted lg:flex">
              <span className="inline-flex size-1.5 rounded-full bg-accent" />
              Console
            </div>
            <div className="flex items-center gap-3">
              <SignOutButton className="hidden sm:inline-flex" />
            </div>
          </div>
          <div className="border-t border-line-soft px-2 py-1.5 lg:hidden">
            <AdminNav variant="bar" role={role} />
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl px-4 py-6 lg:px-8 lg:py-8">{children}</main>
      </div>
    </div>
  );
}
