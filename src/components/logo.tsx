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
    <span className={cn("flex items-center gap-2.5", className)}>
      <Image
        src="/dragon-logo.png"
        alt=""
        width={48}
        height={48}
        className="size-12 shrink-0 object-contain drop-shadow-[0_0_5px_rgba(200,247,90,0.16)]"
      />
      {!compact ? (
        <span className="text-sm font-semibold tracking-[0.14em] text-fg">
          {name.toUpperCase()}<span className="text-accent">.</span>
        </span>
      ) : null}
    </span>
  );
}
