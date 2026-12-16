"use client";

import { Ban, CalendarPlus, KeyRound, Loader2, MoreHorizontal, Pencil, RotateCcw, ShieldCheck, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { toast } from "sonner";
import {
  adminRevealKeyAction,
  licenseCommand,
  licenseDevicesAction,
  type LicenseDeviceRecord,
  type LicenseIntent,
} from "@/actions/license-actions";
import { CopyButton } from "@/components/copy-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { formatDate } from "@/lib/utils";
import { maxDurationValue } from "@/lib/duration";

const DEVICES_PER_PAGE = 50;

type Props = {
  licenseId: string;
  preview: string;
  status: "active" | "disabled" | "revoked";
  durationDays: number;
  role: "owner" | "admin" | "reseller";
  deviceLimit: number;
  activeDevices: number;
  canManageDuration: boolean;
};

type ConfirmableIntent = "revoke" | "delete" | "extend" | "change_duration";

export function LicenseActions({
  licenseId,
  preview,
  status,
  durationDays,
  role,
  deviceLimit,
  activeDevices,
  canManageDuration,
}: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{
    intent: ConfirmableIntent;
    days?: number;
    amount?: number;
    unit?: "hours" | "days";
  } | null>(null);
  const [durationEditorOpen, setDurationEditorOpen] = useState(false);
  const [extendEditorOpen, setExtendEditorOpen] = useState(false);
  const [days, setDays] = useState(String(durationDays));
  const [extendAmount, setExtendAmount] = useState("30");
  const [extendUnit, setExtendUnit] = useState<"hours" | "days">("days");
  const [devices, setDevices] = useState<LicenseDeviceRecord[] | null>(null);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [devicesError, setDevicesError] = useState<string | null>(null);
  const [activeDeviceCount, setActiveDeviceCount] = useState(activeDevices);
  const [totalDevices, setTotalDevices] = useState(0);
  const [devicePage, setDevicePage] = useState(0);

  async function loadDevices(targetPage: number) {
    setDevicesError(null);
    setDevicesLoading(true);
    setDevicePage(targetPage);
    try {
      const result = await licenseDevicesAction(licenseId, targetPage);
      if (result.ok) {
        setDevices(result.devices ?? []);
        setActiveDeviceCount(result.activeDevices ?? activeDevices);
        setTotalDevices(result.totalDevices ?? 0);
        setDevicePage(result.page ?? targetPage);
      } else {
        setDevicesError(result.message ?? "Could not load devices.");
      }
    } catch {
      setDevicesError("Could not load devices.");
    } finally {
      setDevicesLoading(false);
    }
  }

  async function openActions() {
    setOpen(true);
    setRevealed(null);
    setConfirmation(null);
    setDurationEditorOpen(false);
    setExtendEditorOpen(false);
    setDevices(null);
    setDevicesError(null);
    void loadDevices(0);
  }

  function run(
    intent: LicenseIntent,
    actionDays?: number,
    extend?: { amount: number; unit: "hours" | "days" },
  ) {
    setBusy(intent);
    startTransition(async () => {
      const result = await licenseCommand({
        licenseId,
        intent,
        days: actionDays,
        amount: extend?.amount,
        unit: extend?.unit,
      });
      setBusy(null);
      if (result.ok) {
        toast.success(result.message);
        router.refresh();
        setConfirmation(null);
        setDurationEditorOpen(false);
        setExtendEditorOpen(false);
        if (intent !== "extend") setOpen(false);
      } else {
        toast.error(result.message ?? "Action failed.");
      }
    });
  }

  function reveal() {
    setBusy("reveal");
    startTransition(async () => {
      const result = await adminRevealKeyAction(licenseId);
      setBusy(null);
      if (result.ok && result.key) setRevealed(result.key);
      else toast.error(result.message ?? "Could not reveal key.");
    });
  }

  function requestDurationChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsedDays = Number(days);
    if (!Number.isInteger(parsedDays) || parsedDays < 0 || parsedDays > 36_500) {
      toast.error("Enter a whole number between 0 and 36,500.");
      return;
    }
    if (parsedDays === 0 && role !== "owner") {
      toast.error("Only the owner can change a license to lifetime.");
      return;
    }
    setDurationEditorOpen(false);
    setConfirmation({ intent: "change_duration", days: parsedDays });
  }

  function requestExtend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = Number(extendAmount);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > maxDurationValue(extendUnit)) {
      toast.error(`Enter a whole number between 1 and ${maxDurationValue(extendUnit)}.`);
      return;
    }
    setExtendEditorOpen(false);
    setConfirmation({ intent: "extend", amount: parsed, unit: extendUnit });
  }

  const isDisabled = status === "disabled";
  const devicePageCount = Math.max(1, Math.ceil(totalDevices / DEVICES_PER_PAGE));
  const visibleDevices = devices ?? [];
  const isRevoked = status === "revoked";
  const extendDescription = confirmation?.intent === "extend"
    ? `Add ${confirmation.amount} ${confirmation.unit === "days" ? "day" : "hour"}${confirmation.amount === 1 ? "" : "s"} to this license.`
    : "";
  const durationChangeDescription =
    confirmation?.intent === "change_duration"
      ? `Change this license to ${confirmation.days === 0 ? "lifetime" : `${confirmation.days} days`}.`
      : "";
  const confirmationDescription =
    confirmation?.intent === "revoke"
      ? "Revoke this license permanently? Existing clients will fail validation."
      : confirmation?.intent === "delete"
        ? "Delete this license and its activation history? This cannot be undone."
        : confirmation?.intent === "extend"
          ? extendDescription
          : durationChangeDescription;

  return (
    <>
      <Button variant="ghost" size="icon" onClick={() => { void openActions(); }} aria-label={`Actions for ${preview}`}>
        <MoreHorizontal className="size-4" />
      </Button>

      <Modal open={open} onClose={() => setOpen(false)} title="License actions" description={preview} wide>
        {confirmation ? (
          <div className="space-y-4">
            <p className="text-sm leading-relaxed text-muted">{confirmationDescription}</p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setConfirmation(null)} disabled={pending}>
                Cancel
              </Button>
              <Button
                variant={confirmation.intent === "revoke" || confirmation.intent === "delete" ? "danger" : "primary"}
                onClick={() =>
                  run(
                    confirmation.intent,
                    confirmation.days,
                    confirmation.intent === "extend" && confirmation.unit
                      ? { amount: confirmation.amount ?? 30, unit: confirmation.unit }
                      : undefined,
                  )
                }
                disabled={pending}
              >
                {pending ? <Loader2 className="size-4 animate-spin" /> : null}
                {confirmation.intent === "delete"
                  ? "Delete license"
                  : confirmation.intent === "revoke"
                    ? "Revoke license"
                    : confirmation.intent === "extend"
                      ? "Extend license"
                      : "Change duration"}
              </Button>
            </div>
          </div>
        ) : extendEditorOpen ? (
          <form className="space-y-4" onSubmit={requestExtend}>
            <Field label="Extension amount" hint="Lifetime licenses are unchanged.">
              <div className="flex gap-2">
                <Input
                  type="number"
                  min={1}
                  max={maxDurationValue(extendUnit)}
                  value={extendAmount}
                  onChange={(event) => setExtendAmount(event.target.value)}
                  required
                />
                <Select
                  aria-label="Extension unit"
                  className="w-28 shrink-0"
                  value={extendUnit}
                  onChange={(event) => setExtendUnit(event.target.value as "hours" | "days")}
                >
                  <option value="hours">Hours</option>
                  <option value="days">Days</option>
                </Select>
              </div>
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setExtendEditorOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                Continue
              </Button>
            </div>
          </form>
        ) : durationEditorOpen ? (
          <form className="space-y-4" onSubmit={requestDurationChange}>
            <Field
              label="New duration"
              hint={role === "owner" ? "Enter days, or 0 for a lifetime license." : "Enter days. Lifetime licenses are owner-only."}
            >
              <Input
                type="number"
                min={role === "owner" ? 0 : 1}
                max={36_500}
                value={days}
                onChange={(event) => setDays(event.target.value)}
                required
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setDurationEditorOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                Continue
              </Button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="rounded-lg border border-line bg-ink-2 px-3 py-2">
              <p className="text-[10px] uppercase tracking-wider text-muted">Key</p>
              <code className="mono mt-1 block break-all text-[12px] text-fg">
                {revealed ?? "••••••••••••••••••"}
              </code>
              <div className="mt-2 flex gap-2">
                <Button variant="secondary" size="sm" onClick={reveal} disabled={pending && busy === "reveal"}>
                  {pending && busy === "reveal" ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <KeyRound className="size-3.5" />
                  )}
                  Reveal
                </Button>
                {revealed ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      void navigator.clipboard.writeText(revealed);
                      toast.success("Key copied.");
                    }}
                  >
                    Copy
                  </Button>
                ) : null}
              </div>
              <p className="mt-2 text-[10px] text-muted">Revealing a key is written to the audit log.</p>
            </div>

            <div className="rounded-lg border border-line-soft bg-ink-2 p-3">
              <div className="flex items-center justify-between gap-3">
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted">Devices</p>
                <span className="mono text-[11px] text-fg">
                  {activeDeviceCount} / {deviceLimit} active
                </span>
              </div>
              {devicesLoading ? (
                <p className="mt-3 flex items-center gap-2 text-[11px] text-muted">
                  <Loader2 className="size-3.5 animate-spin" />
                  Loading device history…
                </p>
              ) : devicesError ? (
                <p className="mt-3 text-[11px] text-danger">{devicesError}</p>
              ) : !devices || devices.length === 0 ? (
                <p className="mt-3 text-[11px] text-muted">No device activations recorded yet.</p>
              ) : (
                <div className="mt-2 max-h-80 space-y-2 overflow-y-auto pr-1">
                  {visibleDevices.map((device) => (
                    <div
                      key={device.id}
                      className="rounded-md border border-line-soft bg-panel px-2.5 py-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone={device.isActive ? "success" : "neutral"} className="text-[10px]">
                              {device.isActive ? "active" : "inactive"}
                            </Badge>
                            <span className="text-[11px] text-muted">
                              First seen {formatDate(device.firstSeenAt)}
                            </span>
                          </div>
                          <p className="mt-2 text-[11px] text-muted">HWID</p>
                          <code className="mt-1 block break-all text-xs text-fg">{device.hwid}</code>
                        </div>
                        <CopyButton value={device.hwid} label="Copy HWID" className="shrink-0" />
                      </div>
                      {role !== "reseller" ? (
                        <div className="mt-2 flex items-start justify-between gap-2 border-t border-line-soft pt-2">
                          <div className="min-w-0">
                            <p className="text-[11px] text-muted">IP address</p>
                            <code className="mt-1 block break-all text-xs text-fg">
                              {device.ip ?? "Not recorded"}
                            </code>
                          </div>
                          {device.ip ? <CopyButton value={device.ip} label="Copy IP" className="shrink-0" /> : null}
                        </div>
                      ) : null}
                      <p className="mt-1.5 text-[11px] text-muted">
                        Last seen {formatDate(device.lastSeenAt)}
                        {!device.isActive && device.deactivatedAt
                          ? ` · deactivated ${formatDate(device.deactivatedAt)}`
                          : ""}
                      </p>
                    </div>
                  ))}
                  {totalDevices > DEVICES_PER_PAGE ? (
                    <div className="flex items-center justify-between gap-2 border-t border-line-soft pt-2 text-[10px] text-muted">
                      <span>
                        {devicePage * DEVICES_PER_PAGE + 1}–
                        {Math.min((devicePage + 1) * DEVICES_PER_PAGE, totalDevices)} of {totalDevices}
                      </span>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          className="rounded border border-line px-2 py-1 hover:bg-panel-2 disabled:opacity-40"
                          onClick={() => void loadDevices(Math.max(0, devicePage - 1))}
                          disabled={devicesLoading || devicePage === 0}
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          className="rounded border border-line px-2 py-1 hover:bg-panel-2 disabled:opacity-40"
                          onClick={() => void loadDevices(Math.min(devicePageCount - 1, devicePage + 1))}
                          disabled={devicesLoading || devicePage >= devicePageCount - 1}
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              )}
            </div>

            {!canManageDuration ? (
              <p className="text-[11px] leading-relaxed text-muted">
                Duration changes for paid keys are owner-only. Generate a new key for the desired duration.
              </p>
            ) : null}
            <div className="grid gap-2 sm:grid-cols-2">
              {isRevoked ? (
                <Button variant="secondary" disabled>
                  <Ban className="size-4" />
                  Revoked
                </Button>
              ) : isDisabled ? (
                <Button variant="secondary" onClick={() => run("enable")} disabled={pending}>
                  <ShieldCheck className="size-4" />
                  Enable
                </Button>
              ) : (
                <Button variant="secondary" onClick={() => run("disable")} disabled={pending}>
                  <Ban className="size-4" />
                  Disable
                </Button>
              )}
              <Button variant="secondary" onClick={() => run("reset_hwid")} disabled={pending}>
                <RotateCcw className="size-4" />
                Reset devices
              </Button>
              {canManageDuration ? (
                <>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setExtendAmount("30");
                      setExtendUnit("days");
                      setExtendEditorOpen(true);
                    }}
                    disabled={pending}
                  >
                    <CalendarPlus className="size-4" />
                    Extend
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setDays(String(durationDays === 0 && role !== "owner" ? 30 : durationDays));
                      setDurationEditorOpen(true);
                    }}
                    disabled={pending}
                  >
                    <Pencil className="size-4" />
                    Change duration
                  </Button>
                </>
              ) : null}
              <Button variant="danger" onClick={() => setConfirmation({ intent: "revoke" })} disabled={pending}>
                <Ban className="size-4" />
                Revoke
              </Button>
            </div>

            <div className="border-t border-line-soft pt-3">
              <Button
                variant="ghost"
                className="w-full text-danger hover:bg-danger/10 hover:text-danger"
                onClick={() => setConfirmation({ intent: "delete" })}
                disabled={pending}
              >
                {pending && busy === "delete" ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Trash2 className="size-4" />
                )}
                Delete license
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
