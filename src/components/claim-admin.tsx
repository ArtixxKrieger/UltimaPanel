"use client";

import { Loader2, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { claimAdminAction } from "@/actions/account-actions";
import { Button } from "@/components/ui/button";

export function ClaimAdmin() {
  const [pending, setPending] = useState(false);

  async function claim() {
    setPending(true);
    try {
      const result = await claimAdminAction();
      if (result.ok) {
        toast.success(result.message ?? "Owner access claimed.");
        window.location.reload();
      } else {
        toast.error(result.message ?? "Could not claim access.");
      }
    } catch {
      toast.error("Could not reach the server. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Button onClick={claim} disabled={pending} size="lg">
      {pending ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
      {pending ? "Creating…" : "Create owner workspace"}
    </Button>
  );
}
