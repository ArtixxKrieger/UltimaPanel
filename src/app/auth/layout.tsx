import Link from "next/link";
import { Logo } from "@/components/logo";

export const dynamic = "force-dynamic";

export default function AuthLayout({ children }: LayoutProps<"/auth">) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden flex-col justify-between overflow-hidden border-r border-white/[0.07] bg-white/[0.02] p-10 backdrop-blur-2xl lg:flex">
        <div className="grid-fade absolute inset-0 -z-10" />
        <Link href="/">
          <Logo />
        </Link>

        <div className="max-w-md">
          <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-accent">Ultima Panel</p>
          <h2 className="mt-3 text-3xl font-semibold leading-tight tracking-tight text-fg">
            One place for every key you&apos;ve ever issued.
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Owners and admins manage products, keys, staff, and resellers. Resellers sign in to generate and manage
            keys using their assigned credits.
          </p>
          <div className="mt-8 space-y-3 text-xs text-muted">
            {[
              "SHA-256 lookup, AES-256-GCM at rest",
              "Per-key device limits from 1 to 10,000 devices",
              "Expiry starts on first activation",
            ].map((line) => (
              <div key={line} className="flex items-center gap-2">
                <span className="size-1.5 rounded-full bg-accent" />
                {line}
              </div>
            ))}
          </div>
        </div>

        <p className="text-[11px] text-muted">© {new Date().getFullYear()} Ultima Panel</p>
      </div>

      <div className="flex min-w-0 flex-col items-center justify-center px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-8 sm:px-6 sm:py-12">
        <div className="mb-8 lg:hidden">
          <Link href="/">
            <Logo />
          </Link>
        </div>
        {children}
      </div>
    </div>
  );
}
