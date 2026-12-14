"use client";

import { Ban, CalendarPlus, KeyRound, Loader2, MoreHorizontal, RotateCcw, ShieldCheck, Trash2, Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { adminRevealKeyAction, licenseCommand, type LicenseIntent } from "@/actions/admin";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";

type Props = {
  licenseId: string;
  preview: string;
  status: "active" | "disabled" | "revoked";
};

export function LicenseActions({ licenseId, preview, status }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);

  function run(intent: LicenseIntent, confirmText?: string, days?: number) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(intent);
    startTransition(async () => {
      const result = await licenseCommand({ licenseId, intent, days });
      setBusy(null);
      if (result.ok) {
        toast.success(result.message);
        router.refresh();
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

  function changeDuration() {
    const raw = window.prompt("Set license duration in days (0 = lifetime):", "30");
    if (raw === null) return;
    const days = Number(raw);
    if (!Number.isInteger(days) || days < 0 || days > 36_500) {
      toast.error("Enter a whole number between 0 and 36,500.");
      return;
    }
    run("change_duration", undefined, days);
  }

  const isDisabled = status === "disabled";
  const isRevoked = status === "revoked";

  return (
    <>
      <Button variant="ghost" size="icon" onClick={() => setOpen(true)} aria-label={`Actions for ${preview}`}>
        <MoreHorizontal className="size-4" />
      </Button>

      <Modal open={open} onClose={() => setOpen(false)} title="License actions" description={preview}>
        <div className="space-y-4">
          <div className="rounded-lg border border-line bg-ink-2 px-3 py-2">
            <p className="text-[10px] uppercase tracking-wider text-muted">Key</p>
            <code className="mono mt-1 block break-all text-[12px] text-fg">{revealed ?? "••••••••••••••••••"}</code>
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

          <div className="grid gap-2 sm:grid-cols-2">
            {isDisabled || isRevoked ? (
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
              Reset device
            </Button>
            <Button variant="secondary" onClick={() => run("extend", undefined, 30)} disabled={pending}>
              <CalendarPlus className="size-4" />
              Extend 30 days
            </Button>
            <Button variant="secondary" onClick={changeDuration} disabled={pending}>
              <Pencil className="size-4" />
              Change duration
            </Button>
            <Button
              variant="danger"
              onClick={() => run("revoke", "Revoke this license permanently? Existing clients will fail validation.")}
              disabled={pending}
            >
              <Ban className="size-4" />
              Revoke
            </Button>
          </div>

          <div className="border-t border-line-soft pt-3">
            <Button
              variant="ghost"
              className="w-full text-danger hover:bg-danger/10 hover:text-danger"
              onClick={() => run("delete", "Delete this license and its activation history?")}
              disabled={pending}
            >
              {pending && busy === "delete" ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
              Delete license
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
