"use client";

import {
  BarChart3,
  Boxes,
  Code2,
  Gauge,
  HeartHandshake,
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

type NavSection = "Workspace" | "Developer" | "Account";

export function getAdminNavLinks(role: PanelRole) {
  const links: {
    href: string;
    label: string;
    icon: typeof Gauge;
    exact?: boolean;
    section: NavSection;
  }[] = [
    { href: "/admin", label: "Overview", icon: Gauge, exact: true, section: "Workspace" },
    { href: "/admin/analytics", label: "Analytics", icon: BarChart3, section: "Workspace" },
    { href: "/admin/licenses", label: "Licenses", icon: KeyRound, section: "Workspace" },
  ];

  if (role !== "reseller") {
    links.push(
      { href: "/admin/products", label: "Applications", icon: Boxes, section: "Workspace" },
      { href: "/admin/resellers", label: "Resellers", icon: Store, section: "Workspace" },
      { href: "/admin/team", label: "Team", icon: CircleUserRound, section: "Workspace" },
      { href: "/admin/sdk", label: "SDK & API", icon: Code2, section: "Developer" },
      { href: "/admin/security", label: "Security", icon: Shield, section: "Developer" },
    );
    if (role === "owner") {
      links.push(
        { href: "/admin/audit", label: "Audit log", icon: ScrollText, section: "Developer" },
        { href: "/admin/settings", label: "Settings", icon: Settings, section: "Account" },
      );
    }
  }

  links.push(
    { href: "/admin/contributors", label: "Contributors", icon: HeartHandshake, section: "Account" },
    { href: "/admin/profile", label: "Profile", icon: CircleUserRound, section: "Account" },
  );

  return links;
}

export function AdminNav({
  role,
  onNavigate,
}: {
  role: PanelRole;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const links = getAdminNavLinks(role);
  const sections = Array.from(new Set(links.map((link) => link.section)));

  return (
    <nav className="flex flex-col gap-4">
      {sections.map((section) => (
        <div key={section}>
          <p className="px-3 pb-1.5 text-[9px] font-semibold uppercase tracking-[0.2em] text-muted/60">
            {section}
          </p>
          <div className="flex flex-col gap-0.5">
            {links
              .filter((link) => link.section === section)
              .map(({ href, label, icon: Icon, exact }) => {
                const active = exact ? pathname === href : pathname.startsWith(href);
                return (
                  <Link
                    key={href}
                    href={href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "group relative flex min-h-11 shrink-0 items-center gap-2.5 overflow-hidden rounded-xl px-2.5 py-2 text-[13px] font-medium transition-[color,background-color,box-shadow,transform] duration-150 ease-out hover:-translate-y-px active:translate-y-0 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 motion-reduce:transform-none motion-reduce:transition-none sm:min-h-0",
                      active ? "nav-item-active text-fg" : "text-muted hover:bg-white/[0.045] hover:text-fg",
                    )}
                  >
                    {active ? (
                      <span className="nav-active-bar absolute inset-y-2 left-0 w-0.5 rounded-full bg-accent" />
                    ) : null}
                    <span
                      className={cn(
                        "grid size-7 shrink-0 place-items-center rounded-lg border transition-colors duration-150",
                        active
                          ? "border-accent/25 bg-accent/15 text-accent"
                          : "border-transparent text-muted group-hover:text-fg",
                      )}
                    >
                      <Icon className="size-4 shrink-0" />
                    </span>
                    <span className="truncate">{label}</span>
                    <NavPendingIndicator />
                  </Link>
                );
              })}
          </div>
        </div>
      ))}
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
