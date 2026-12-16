import { SignOutButton } from "@/components/sign-out-button";
import { cn } from "@/lib/utils";

export function AdminAccountCard({
  name,
  role,
  className,
}: {
  name: string;
  role: string;
  className?: string;
}) {
  const initial = name.trim().slice(0, 1).toUpperCase() || "?";

  return (
    <div className={cn("glass-card rounded-2xl p-3", className)}>
      <div className="flex items-center gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-full border border-accent/25 bg-accent/10 text-[11px] font-semibold text-accent">
          {initial}
        </span>
        <div className="min-w-0">
          <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-muted/65">Signed in</p>
          <p className="truncate text-xs font-medium text-fg">{name}</p>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[9px] font-semibold uppercase tracking-[0.14em] text-fg/75">
          <span className="size-1.5 rounded-full bg-accent" />
          {role}
        </span>
        <SignOutButton className="h-8 rounded-xl border border-white/[0.07] bg-white/[0.04] px-2 text-[11px] hover:border-danger/30 hover:bg-danger/10 hover:text-danger sm:h-8 sm:px-2.5 sm:py-1" />
      </div>
    </div>
  );
}
