import { and, eq, inArray } from "drizzle-orm";
import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { CSSProperties } from "react";
import { AccentTheme } from "@/components/accent-theme";
import { AdminNav } from "@/components/admin-nav";
import { ClaimAdmin } from "@/components/claim-admin";
import { Logo } from "@/components/logo";
import { SignOutButton } from "@/components/sign-out-button";
import { accentTokens, DEFAULT_ACCENT_COLOR, normalizeAccentColor } from "@/lib/accent";
import { AuthError, getPanelAccessState } from "@/lib/admin";
import { dbRead } from "@/lib/db";
import { appSettings } from "@/lib/db/schema";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  let access: Awaited<ReturnType<typeof getPanelAccessState>>;
  try {
    access = await getPanelAccessState();
  } catch (error) {
    if (error instanceof AuthError) {
      redirect(
        error.code === "two_factor_required"
          ? "/auth/two-factor"
          : error.code === "email_verification_required"
            ? "/auth/verify-email"
            : "/auth/sign-in",
      );
    }
    throw error;
  }
  if (access.kind === "unauthenticated") redirect("/auth/sign-in");
  if (access.kind === "email_verification_required") redirect("/auth/verify-email");

  if (access.kind === "no_membership") {
    return (
      <div className="grid min-h-dvh place-items-center px-6">
        <div className="w-full max-w-md rounded-xl border border-line bg-panel p-6 text-center">
          <span className="mx-auto grid size-11 place-items-center rounded-full border border-accent/25 bg-accent/10 text-accent">
            <ShieldCheck className="size-5" />
          </span>
          <h1 className="mt-4 text-base font-semibold text-fg">Create your owner workspace</h1>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
            This account has no panel access yet. Create a separate workspace, or sign out and use an invited team email.
          </p>
          <div className="mt-5 flex justify-center">
            <ClaimAdmin />
          </div>
          <div className="mt-6 flex items-center justify-center gap-3 border-t border-line-soft pt-4">
            <SignOutButton />
          </div>
        </div>
      </div>
    );
  }

  const { user, role, workspaceId } = access.context;
  const settings = await dbRead.query.appSettings.findMany({
    where: and(eq(appSettings.workspaceId, workspaceId), inArray(appSettings.key, ["panel_name", "accent_color"])),
    columns: { key: true, value: true },
  });
  const panelNameSetting = settings.find((setting) => setting.key === "panel_name");
  const accentSetting = settings.find((setting) => setting.key === "accent_color");
  const panelName = typeof panelNameSetting?.value === "string" ? panelNameSetting.value : "Ultima";
  const accentColor = normalizeAccentColor(accentSetting?.value ?? DEFAULT_ACCENT_COLOR);
  const accent = accentTokens(accentColor);

  return (
    <div
      className="admin-shell-enter min-h-dvh"
      style={
        {
          "--color-accent": accent.accent,
          "--color-accent-dim": accent.accentDim,
          "--color-accent-ink": accent.accentInk,
        } as CSSProperties
      }
    >
      <AccentTheme accent={accent.accent} accentDim={accent.accentDim} accentInk={accent.accentInk} />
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
              <SignOutButton />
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
