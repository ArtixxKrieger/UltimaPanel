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
        <h1 className="text-xl font-semibold tracking-[-0.025em] text-fg sm:text-2xl">{title}</h1>
        {description ? <p className="mt-1.5 max-w-2xl text-[13px] leading-relaxed text-muted/85">{description}</p> : null}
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
    <div className={cn("glass-card min-w-0 rounded-2xl p-3.5 transition-[border-color,box-shadow,transform] duration-150 hover:-translate-y-0.5 hover:border-white/[0.14] motion-reduce:transform-none motion-reduce:transition-none sm:p-4", className)}>
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 text-[10px] font-semibold uppercase leading-tight tracking-[0.14em] text-muted/75">{label}</span>
        <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg border border-white/[0.07] bg-white/[0.04] text-muted/80", accent && "border-accent/20 bg-accent/10 text-accent")}>{icon}</span>
      </div>
      <div className={cn("mono mt-2.5 truncate text-[1.35rem] font-semibold tracking-[-0.03em] sm:text-2xl", accent ? "text-accent" : "text-fg")}>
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
