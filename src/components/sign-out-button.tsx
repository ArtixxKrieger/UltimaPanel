"use client";

import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth/client";
import { cn } from "@/lib/utils";

export function SignOutButton({ className }: { className?: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function signOut() {
    setPending(true);
    try {
      const result = await authClient.signOut();
      if (result.error) {
        toast.error(result.error.message ?? "Could not sign out.");
        return;
      }
      router.replace("/");
    } catch {
      toast.error("Could not sign out. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <button
      type="button"
      onClick={signOut}
      disabled={pending}
      className={cn(
        "inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-medium text-muted transition-[color,background-color,transform] duration-150 ease-out hover:bg-panel-2 hover:text-fg active:scale-[0.98] disabled:opacity-50 motion-reduce:transform-none motion-reduce:transition-none sm:h-auto sm:rounded-md sm:px-2 sm:py-1 sm:hover:-translate-y-0.5 sm:active:translate-y-0",
        className,
      )}
    >
      <LogOut className="size-3.5" />
      {pending ? "Signing out…" : "Sign out"}
    </button>
  );
}
