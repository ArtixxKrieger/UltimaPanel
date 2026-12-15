import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end sm:justify-between", className)}>
      <div>
        <h1 className="text-lg font-semibold tracking-tight text-fg sm:text-xl">{title}</h1>
        {description ? <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted sm:text-[13px]">{description}</p> : null}
      </div>
      {actions ? <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">{actions}</div> : null}
    </div>
  );
}

export function StatCard({
  label,
  value,
  sub,
  icon,
  accent,
  className,
}: {
  label: string;
  value: string;
  sub?: string;
  icon?: ReactNode;
  accent?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0 rounded-xl border border-line-soft bg-panel/70 p-3 sm:p-4", className)}>
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 text-[10px] font-medium uppercase leading-tight tracking-wider text-muted sm:text-[11px]">{label}</span>
        <span className={cn("shrink-0 text-muted/70", accent && "text-accent")}>{icon}</span>
      </div>
      <div className={cn("mono mt-2 truncate text-xl font-semibold tracking-tight sm:text-2xl", accent ? "text-accent" : "text-fg")}>
        {value}
      </div>
      {sub ? <p className="mt-1 text-[10px] leading-snug text-muted sm:text-[11px]">{sub}</p> : null}
    </div>
  );
}

export function EmptyState({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      <p className="text-sm font-medium text-fg">{title}</p>
      {description ? <p className="max-w-sm text-xs leading-relaxed text-muted">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
