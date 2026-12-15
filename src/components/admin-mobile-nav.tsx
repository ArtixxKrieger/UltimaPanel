"use client";

import { Menu, X } from "lucide-react";
import { useEffect, useState } from "react";
import { AdminNav } from "@/components/admin-nav";
import type { PanelRole } from "@/lib/admin";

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
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open navigation"
        aria-expanded={open}
        className="grid size-10 shrink-0 place-items-center rounded-lg border border-line bg-panel-2 text-muted transition-colors hover:text-fg lg:hidden"
      >
        <Menu className="size-5" />
      </button>
      {open ? (
        <div className="fixed inset-0 z-[70] lg:hidden">
          <button
            type="button"
            aria-label="Close navigation"
            className="absolute inset-0 bg-black/70"
            onClick={() => setOpen(false)}
          />
          <div className="mobile-drawer-enter relative flex h-full w-72 max-w-[85vw] flex-col border-r border-line-soft bg-panel p-4 shadow-2xl shadow-black/60">
            <div className="flex items-center justify-between gap-3">
              <p className="truncate text-xs font-semibold uppercase tracking-[0.14em] text-fg">
                {panelName}
              </p>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close navigation"
                className="grid size-10 shrink-0 place-items-center rounded-lg border border-line bg-panel-2 text-muted"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="mt-4 flex-1 overflow-y-auto">
              <AdminNav role={role} onNavigate={() => setOpen(false)} />
            </div>
            <div className="border-t border-line-soft pt-3">
              <p className="truncate text-[11px] text-muted">{email}</p>
              <span className="mt-2 inline-block rounded border border-accent/25 bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-accent">
                {role}
              </span>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
