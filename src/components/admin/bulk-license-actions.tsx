"use client";

import { CalendarPlus, RotateCcw, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { bulkLicenseCommand } from "@/actions/admin";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

export function BulkLicenseActions() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [days, setDays] = useState("30");
  const [intent, setIntent] = useState<"reset_hwid" | "extend" | "delete" | null>(null);

  function run() {
    if (!intent) return;
    startTransition(async () => {
      const result = await bulkLicenseCommand({ intent, days: Number(days) });
      if (result.ok) {
        setIntent(null);
        toast.success(result.message);
        router.refresh();
      } else {
        toast.error(result.message ?? "Bulk action failed.");
      }
    });
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <input
          aria-label="Days to extend all active licenses"
          className="h-9 w-20 rounded-lg border border-line bg-ink-2 px-2 text-xs text-fg"
          type="number"
          min={1}
          max={36500}
          value={days}
          onChange={(event) => setDays(event.target.value)}
        />
        <Button variant="secondary" size="sm" onClick={() => setIntent("extend")} disabled={pending}>
          <CalendarPlus className="size-3.5" />
          Extend all
        </Button>
        <Button variant="secondary" size="sm" onClick={() => setIntent("reset_hwid")} disabled={pending}>
          <RotateCcw className="size-3.5" />
          Reset all devices
        </Button>
        <Button variant="danger" size="sm" onClick={() => setIntent("delete")} disabled={pending}>
          <Trash2 className="size-3.5" />
          Delete all keys
        </Button>
      </div>
      <ConfirmDialog
        open={intent !== null}
        onClose={() => setIntent(null)}
        onConfirm={run}
        title={intent === "delete" ? "Delete all licenses?" : intent === "extend" ? "Extend all licenses?" : "Reset all devices?"}
        description={
          intent === "delete"
            ? "Permanently delete every license and activation record? This cannot be undone."
            : intent === "extend"
              ? `Extend every active, expiring license by ${days} days? Lifetime keys will be unchanged.`
              : "Clear the bound device from every license? Each key will bind to the next device that validates it."
        }
        confirmLabel={intent === "delete" ? "Delete all keys" : intent === "extend" ? "Extend all" : "Reset all devices"}
        pending={pending}
        pendingLabel="Applying…"
        danger={intent === "delete"}
      />
    </>
  );
}
