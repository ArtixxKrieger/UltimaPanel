import Image from "next/image";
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
    <span className={cn("flex min-w-0 items-center gap-2 sm:gap-2.5", className)}>
      <Image
        src="/dragon-logo.png"
        alt=""
        width={48}
        height={48}
        className="logo-mark size-9 shrink-0 object-contain sm:size-12"
        style={{ filter: "drop-shadow(0 0 5px color-mix(in srgb, var(--color-accent) 20%, transparent))" }}
      />
      {!compact ? (
        <span className="truncate text-[12px] font-semibold tracking-[0.12em] text-fg sm:text-sm sm:tracking-[0.14em]">
          {name.toUpperCase()}<span className="text-accent">.</span>
        </span>
      ) : null}
    </span>
  );
}
