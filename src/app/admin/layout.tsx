import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { CSSProperties } from "react";
import { AccentTheme } from "@/components/accent-theme";
import { AdminAccountCard } from "@/components/admin-account-card";
import { AdminMobileNav } from "@/components/admin-mobile-nav";
import { AdminNav } from "@/components/admin-nav";
import { ClaimAdmin } from "@/components/claim-admin";
import { Logo } from "@/components/logo";
import { NavigationProgress } from "@/components/navigation-progress";
import { PwaInstallButton } from "@/components/pwa-install-button";
import { SignOutButton } from "@/components/sign-out-button";
import { accentTokens } from "@/lib/accent";
import { AuthError, getPanelAccessState } from "@/lib/admin";
import { getWorkspaceAppearance } from "@/lib/workspace-settings";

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
  const appearance = await getWorkspaceAppearance(workspaceId);
  const accent = accentTokens(appearance.accentColor);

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
      <NavigationProgress />
      <aside className="glass-chrome fixed inset-y-3 left-3 z-40 hidden w-[15.5rem] flex-col overflow-hidden rounded-2xl px-3.5 py-3 lg:flex">
        <Link href="/admin" className="px-1.5 py-1">
          <Logo name={appearance.panelName} className="[&>img]:size-10 [&>span]:text-[12px]" />
        </Link>
        <div className="mt-4 flex-1 overflow-y-auto px-0.5 pb-2">
          <AdminNav role={role} />
        </div>
        <AdminAccountCard email={user.email} role={role} />
      </aside>

      <div className="min-w-0 lg:pl-[17rem]">
        <header className="admin-topbar sticky top-0 z-30 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-5 lg:px-8">
          <div className="glass-chrome flex h-14 w-full max-w-[1616px] min-w-0 items-center justify-between gap-2 rounded-2xl px-4 sm:gap-3 sm:px-5">
            <div className="flex min-w-0 items-center gap-2 lg:hidden">
              <AdminMobileNav role={role} panelName={appearance.panelName} email={user.email} />
              <Link href="/admin" className="min-w-0">
                <Logo
                  name={appearance.panelName}
                  className="[&>img]:size-8 sm:[&>img]:size-9 [&>span]:text-[13px] sm:[&>span]:text-sm"
                />
              </Link>
            </div>
            <div className="hidden items-center gap-2 lg:flex">
              <span className="glass-pill inline-flex items-center gap-2 rounded-full px-3 py-1 text-[11px] font-medium tracking-[0.08em] text-muted">
                <span className="accent-dot size-1.5 rounded-full bg-accent" />
                Console
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <PwaInstallButton />
            </div>
          </div>
        </header>

        <main className="w-full min-w-0 max-w-[1680px] px-4 pb-[calc(3rem+env(safe-area-inset-bottom))] pt-5 sm:px-5 sm:pb-[calc(2rem+env(safe-area-inset-bottom))] sm:pt-7 lg:px-8 lg:pb-[calc(2rem+env(safe-area-inset-bottom))] lg:pt-8">
          {children}
        </main>
      </div>
    </div>
  );
}
