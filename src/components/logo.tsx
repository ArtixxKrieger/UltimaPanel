import { cn } from "@/lib/utils";

export function Logo({
  className,
  compact = false,
  name = "ULTIMA",
}: {
  className?: string;
  compact?: boolean;
  name?: string;
}) {
  return (
    <span className={cn("flex items-center gap-2.5", className)}>
      <span className="relative grid size-8 place-items-center rounded-lg border border-accent/30 bg-accent/10">
        <svg viewBox="0 0 24 24" className="size-4 text-accent" fill="none" aria-hidden="true">
          <path d="M5 5v8.5A5.5 5.5 0 0 0 10.5 19h1" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M19 19v-8.5A5.5 5.5 0 0 0 13.5 5h-1" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      </span>
      {!compact ? (
        <span className="text-sm font-semibold tracking-[0.14em] text-fg">
          {name.toUpperCase()}<span className="text-accent">.</span>
        </span>
      ) : null}
    </span>
  );
}
