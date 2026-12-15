"use client";

import { CalendarPlus, RotateCcw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { bulkLicenseCommand } from "@/actions/license-actions";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { durationToMinutes, maxDurationValue } from "@/lib/duration";
import {
  requiresTwoFactorForBulkAction,
  TWO_FACTOR_EXTENSION_LIMIT_MINUTES,
} from "@/lib/two-factor-policy";

export function BulkLicenseActions({ twoFactorEnabled }: { twoFactorEnabled: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [amount, setAmount] = useState("30");
  const [unit, setUnit] = useState<"hours" | "days">("days");
  const [intent, setIntent] = useState<"reset_hwid" | "extend" | "delete" | null>(null);
  const numericAmount = Number(amount);
  const validDuration = Number.isInteger(numericAmount) && numericAmount >= 1 && numericAmount <= maxDurationValue(unit);
  const extensionNeedsTwoFactor =
    validDuration && requiresTwoFactorForBulkAction("extend", durationToMinutes(numericAmount, unit));
  const extendBlocked = extensionNeedsTwoFactor && !twoFactorEnabled;
  const bulkBlocked = !twoFactorEnabled;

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
      <div className="space-y-2">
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
          disabled={pending || !validDuration || extendBlocked}
        >
          <CalendarPlus className="size-3.5" />
          Extend all
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setIntent("reset_hwid")}
          disabled={pending || bulkBlocked}
        >
          <RotateCcw className="size-3.5" />
          Reset all devices
        </Button>
        <Button variant="danger" size="sm" onClick={() => setIntent("delete")} disabled={pending || bulkBlocked}>
          <Trash2 className="size-3.5" />
          Delete all keys
        </Button>
      </div>
      {!twoFactorEnabled ? (
        <p className="text-[11px] leading-relaxed text-warning">
          Delete all keys, reset all devices, and extending all keys beyond {TWO_FACTOR_EXTENSION_LIMIT_MINUTES / 1440} days
          require two-factor authentication.{" "}
          <Link href="/admin/profile" className="underline">
            Set up 2FA in Profile
          </Link>
          .
        </p>
      ) : null}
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
