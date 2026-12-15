"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type PendingNavigation = { from: string; target: string };

export function NavigationProgress() {
  const pathname = usePathname();
  const [pending, setPending] = useState<PendingNavigation | null>(null);
  const timeoutRef = useRef<number | null>(null);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const target = event.target instanceof Element ? event.target.closest("a") : null;
      if (!target) return;
      const href = target.getAttribute("href");
      if (!href || !href.startsWith("/admin") || href === pathname) return;
      if (target.getAttribute("target") === "_blank") return;
      setPending({ from: pathname, target: href });
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
      timeoutRef.current = window.setTimeout(() => setPending(null), 8000);
    }

    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    };
  }, [pathname]);

  const active = pending !== null && pending.from === pathname && pending.target !== pathname;
  if (!active) return null;
  return <div className="nav-progress" aria-hidden="true" />;
}
