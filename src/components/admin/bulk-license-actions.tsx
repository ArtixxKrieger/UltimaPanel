"use client";

import { CalendarPlus, RotateCcw, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { bulkLicenseCommand } from "@/actions/admin";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { maxDurationValue } from "@/lib/duration";

export function BulkLicenseActions() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [amount, setAmount] = useState("30");
  const [unit, setUnit] = useState<"hours" | "days">("days");
  const [intent, setIntent] = useState<"reset_hwid" | "extend" | "delete" | null>(null);
  const numericAmount = Number(amount);
  const validDuration = Number.isInteger(numericAmount) && numericAmount >= 1 && numericAmount <= maxDurationValue(unit);

  function run() {
    if (!intent) return;
    startTransition(async () => {
      const result = await bulkLicenseCommand(
        intent === "extend" ? { intent, amount: numericAmount, unit } : { intent },
      );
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
          aria-label="Extension amount"
          className="h-9 w-20 rounded-lg border border-line bg-ink-2 px-2 text-xs text-fg"
          type="number"
          min={1}
          max={maxDurationValue(unit)}
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
        <select
          aria-label="Extension unit"
          className="h-9 rounded-lg border border-line bg-ink-2 px-2 text-xs text-fg"
          value={unit}
          onChange={(event) => setUnit(event.target.value as "hours" | "days")}
        >
          <option value="hours">Hours</option>
          <option value="days">Days</option>
        </select>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setIntent("extend")}
          disabled={pending || !validDuration}
        >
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
              ? `Extend every active, finite license by ${amount} ${unit === "days" ? "day" : "hour"}${numericAmount === 1 ? "" : "s"}? Lifetime keys will be unchanged. Unactivated keys receive the extension when first validated.`
              : "Clear all active device bindings from every license? Each key can bind up to its device limit again on future validations. Activation history is kept."
        }
        confirmLabel={intent === "delete" ? "Delete all keys" : intent === "extend" ? "Extend all" : "Reset all devices"}
        pending={pending}
        pendingLabel="Applying…"
        danger={intent === "delete"}
      />
    </>
  );
}
