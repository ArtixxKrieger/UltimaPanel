"use client";

import { Menu, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AdminAccountCard } from "@/components/admin-account-card";
import { AdminNav } from "@/components/admin-nav";
import { Logo } from "@/components/logo";
import type { PanelRole } from "@/lib/admin";
import { cn } from "@/lib/utils";

const emptySubscribe = () => () => {};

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
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const asideRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const previousBody = document.body.style.overflow;
    const previousHtml = document.documentElement.style.overflow;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    closeButtonRef.current?.focus();

    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        return;
      }
      if (event.key !== "Tab" || !asideRef.current) return;
      const focusable = Array.from(
        asideRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousBody;
      document.documentElement.style.overflow = previousHtml;
      document.removeEventListener("keydown", onKey);
      previousFocus?.focus();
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
        className="btn-glass grid size-10 shrink-0 place-items-center rounded-xl text-muted transition-[color,border-color,background-color,transform] duration-150 hover:text-fg active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 lg:hidden"
      >
        <Menu className="size-5" />
      </button>

      {mounted
        ? createPortal(
            <div
              className={cn(
                "fixed inset-0 z-[70] lg:hidden",
                open ? "pointer-events-auto" : "pointer-events-none",
              )}
              aria-hidden={!open}
              inert={!open}
            >
              <button
                type="button"
                aria-label="Close navigation"
                onClick={() => setOpen(false)}
                className={cn(
                  "absolute inset-0 bg-black/55 backdrop-blur-md transition-opacity duration-200 ease-out",
                  open ? "opacity-100" : "opacity-0",
                )}
              />
              <aside
                ref={asideRef}
                id="admin-mobile-drawer"
                role="dialog"
                aria-modal="true"
                aria-label="Panel navigation"
                className={cn(
                  "glass-drawer relative flex h-dvh w-[min(19rem,90vw)] flex-col overflow-hidden rounded-r-[1.75rem] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform",
                  open ? "translate-x-0" : "-translate-x-full",
                )}
              >
                <div className="flex items-center justify-between gap-3 border-b border-white/[0.07] px-4 pb-4 pt-[max(0.9rem,env(safe-area-inset-top))]">
                  <Link href="/admin" onClick={() => setOpen(false)} className="min-w-0">
                    <Logo name={panelName} className="[&>img]:size-9 [&>span]:text-[13px]" />
                  </Link>
                  <button
                    ref={closeButtonRef}
                    type="button"
                    onClick={() => setOpen(false)}
                    aria-label="Close navigation"
                    className="glass-pill grid size-10 shrink-0 place-items-center rounded-full text-muted transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 active:scale-95"
                  >
                    <X className="size-4" />
                  </button>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4">
                  <AdminNav role={role} onNavigate={() => setOpen(false)} />
                </div>

                <div className="border-t border-white/[0.07] px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
                  <AdminAccountCard email={email} role={role} />
                </div>
              </aside>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
