"use client";

import {
  BarChart3,
  Boxes,
  Code2,
  Gauge,
  KeyRound,
  CircleUserRound,
  Loader2,
  ScrollText,
  Shield,
  Settings,
  Store,
} from "lucide-react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import type { PanelRole } from "@/lib/admin";

export function AdminNav({ variant = "sidebar", role }: { variant?: "sidebar" | "bar"; role: PanelRole }) {
  const pathname = usePathname();
  const bar = variant === "bar";
  const links = [
    { href: "/admin", label: "Overview", icon: Gauge, exact: true },
    { href: "/admin/analytics", label: "Analytics", icon: BarChart3 },
    { href: "/admin/licenses", label: "Licenses", icon: KeyRound },
    ...(role === "reseller"
      ? []
      : [
          { href: "/admin/products", label: "Applications", icon: Boxes },
          { href: "/admin/sdk", label: "SDK & API", icon: Code2 },
          { href: "/admin/resellers", label: "Resellers", icon: Store },
          { href: "/admin/team", label: "Team", icon: CircleUserRound },
          { href: "/admin/security", label: "Security", icon: Shield },
          ...(role === "owner"
            ? [
                { href: "/admin/audit", label: "Audit log", icon: ScrollText },
                { href: "/admin/settings", label: "Settings", icon: Settings },
              ]
            : []),
        ]),
    { href: "/admin/profile", label: "Profile", icon: CircleUserRound },
  ];

  return (
    <nav className={bar ? "flex items-center gap-1 overflow-x-auto" : "flex flex-col gap-1"}>
      {links.map(({ href, label, icon: Icon, exact }) => {
        const active = exact ? pathname === href : pathname.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            className={cn(
              "group flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium transition-[color,background-color,transform] duration-150 ease-out hover:-translate-y-px active:translate-y-0 active:scale-[0.99] motion-reduce:transform-none motion-reduce:transition-none",
              active ? "bg-accent/10 text-accent" : "text-muted hover:bg-panel-2 hover:text-fg",
            )}
          >
            <Icon className={cn("size-4", active ? "text-accent" : "text-muted group-hover:text-fg")} />
            {label}
            <NavPendingIndicator />
          </Link>
        );
      })}
      {bar ? <div className="mx-2 h-5 w-px shrink-0 bg-line-soft" /> : <div className="my-3 h-px bg-line-soft" />}
    </nav>
  );
}

function NavPendingIndicator() {
  const { pending } = useLinkStatus();
  return (
    <span className="ml-auto grid size-3.5 shrink-0 place-items-center" aria-hidden="true">
      <Loader2
        className={cn(
          "size-3.5 animate-spin transition-opacity duration-150",
          pending ? "opacity-100" : "opacity-0",
        )}
      />
    </span>
  );
}
