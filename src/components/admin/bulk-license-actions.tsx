"use client";

import { CalendarPlus, RotateCcw, SlidersHorizontal, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { bulkLicenseCommand } from "@/actions/license-actions";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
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
  const [open, setOpen] = useState(false);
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
        setOpen(false);
        toast.success(result.message);
        router.refresh();
      } else {
        toast.error(result.message ?? "Bulk action failed.");
      }
    });
  }

  function close() {
    if (pending) return;
    setOpen(false);
    setIntent(null);
  }

  const titles = {
    delete: "Delete all licenses?",
    extend: "Extend all licenses?",
    reset_hwid: "Reset all devices?",
  } as const;

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <SlidersHorizontal className="size-4" />
        Bulk actions
      </Button>
      <Modal
        open={open}
        onClose={close}
        title={intent ? titles[intent] : "Bulk license actions"}
        description={
          intent
            ? intent === "delete"
              ? "Permanently delete every license and activation record? This cannot be undone."
              : intent === "extend"
                ? `Extend every active, finite license by ${amount} ${unit === "days" ? "day" : "hour"}${numericAmount === 1 ? "" : "s"}? Lifetime keys will be unchanged. Unactivated keys receive the extension when first validated.`
                : "Clear all active device bindings from every license? Each key can bind up to its device limit again on future validations. Activation history is kept."
            : "Apply an action to every license in this workspace."
        }
      >
        {intent ? (
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setIntent(null)} disabled={pending}>
              Back
            </Button>
            <Button variant={intent === "delete" ? "danger" : "primary"} onClick={run} disabled={pending}>
              {pending
                ? "Applying…"
                : intent === "delete"
                  ? "Delete all keys"
                  : intent === "extend"
                    ? "Extend all"
                    : "Reset all devices"}
            </Button>
          </div>
        ) : (
          <div className="space-y-5">
            {!twoFactorEnabled ? (
              <p className="rounded-lg border border-warning/25 bg-warning/10 px-3 py-2 text-[11px] leading-relaxed text-warning">
                Delete all keys, reset all devices, and extending all keys beyond {TWO_FACTOR_EXTENSION_LIMIT_MINUTES / 1440} days
                require two-factor authentication.{" "}
                <Link href="/admin/profile" className="underline">
                  Set up 2FA in Profile
                </Link>
                .
              </p>
            ) : null}

            <div className="space-y-3 rounded-xl border border-line-soft bg-ink-2 p-3">
              <p className="text-xs font-medium text-fg">Extend every license</p>
              <div className="flex gap-2">
                <Input
                  aria-label="Extension amount"
                  type="number"
                  min={1}
                  max={maxDurationValue(unit)}
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  className="min-w-0 flex-1"
                />
                <Select
                  aria-label="Extension unit"
                  className="w-28 shrink-0"
                  value={unit}
                  onChange={(event) => setUnit(event.target.value as "hours" | "days")}
                >
                  <option value="hours">Hours</option>
                  <option value="days">Days</option>
                </Select>
              </div>
              <Button
                variant="secondary"
                onClick={() => setIntent("extend")}
                disabled={pending || !validDuration || extendBlocked}
                className="w-full"
              >
                <CalendarPlus className="size-4" />
                Extend all keys
              </Button>
            </div>

            <div className="space-y-2">
              <Button
                variant="secondary"
                onClick={() => setIntent("reset_hwid")}
                disabled={pending || bulkBlocked}
                className="w-full"
              >
                <RotateCcw className="size-4" />
                Reset all devices
              </Button>
              <Button
                variant="danger"
                onClick={() => setIntent("delete")}
                disabled={pending || bulkBlocked}
                className="w-full"
              >
                <Trash2 className="size-4" />
                Delete all keys
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
