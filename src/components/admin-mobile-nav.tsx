"use client";

import { Menu, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AdminNav } from "@/components/admin-nav";
import { Logo } from "@/components/logo";
import { SignOutButton } from "@/components/sign-out-button";
import type { PanelRole } from "@/lib/admin";
import { cn } from "@/lib/utils";

export function AdminMobileNav({
  role,
  panelName,
  email,
}: {
  role: PanelRole;
  panelName: string;
  email: string;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const previousBody = document.body.style.overflow;
    const previousHtml = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousBody;
      document.documentElement.style.overflow = previousHtml;
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open navigation"
        aria-controls="admin-mobile-drawer"
        aria-expanded={open}
        className="grid size-10 shrink-0 place-items-center rounded-lg border border-line bg-panel-2 text-muted transition-colors hover:border-[#3a4048] hover:text-fg active:scale-95 lg:hidden"
      >
        <Menu className="size-5" />
      </button>

      <div
        className={cn("fixed inset-0 z-[70] lg:hidden", open ? "pointer-events-auto" : "pointer-events-none")}
        aria-hidden={!open}
        inert={!open}
      >
        <button
          type="button"
          aria-label="Close navigation"
          onClick={() => setOpen(false)}
          className={cn(
            "absolute inset-0 bg-black/75 transition-opacity duration-200 ease-out",
            open ? "opacity-100" : "opacity-0",
          )}
        />
        <aside
          id="admin-mobile-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Panel navigation"
          className={cn(
            "relative flex h-full w-[min(18rem,86vw)] flex-col border-r border-line-soft bg-panel shadow-2xl shadow-black/60 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform",
            open ? "translate-x-0" : "-translate-x-full",
          )}
        >
          <div className="flex items-center justify-between gap-3 border-b border-line-soft px-4 pb-4 pt-[max(1rem,env(safe-area-inset-top))]">
            <Link href="/admin" onClick={() => setOpen(false)} className="min-w-0">
              <Logo name={panelName} className="[&>img]:size-9 [&>span]:text-[13px]" />
            </Link>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close navigation"
              className="grid size-10 shrink-0 place-items-center rounded-lg border border-line bg-panel-2 text-muted transition-colors hover:text-fg active:scale-95"
            >
              <X className="size-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-4">
            <p className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted">
              Navigation
            </p>
            <AdminNav role={role} onNavigate={() => setOpen(false)} />
          </div>

          <div className="border-t border-line-soft px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4">
            <div className="rounded-xl border border-line-soft bg-ink-2 p-3">
              <p className="text-[10px] uppercase tracking-wider text-muted">Signed in</p>
              <p className="mt-0.5 truncate text-xs text-fg">{email}</p>
              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="rounded border border-accent/25 bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-accent">
                  {role}
                </span>
                <SignOutButton className="h-9 rounded-lg border border-line bg-panel-2 px-2.5" />
              </div>
            </div>
          </div>
        </aside>
      </div>
    </>
  );
}
