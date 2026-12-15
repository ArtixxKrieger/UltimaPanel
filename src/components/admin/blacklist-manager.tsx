"use client";

import { Ban, Loader2, ShieldOff } from "lucide-react";
import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-shared";
import { addBlacklistEntryAction, removeBlacklistEntryAction } from "@/actions/settings-actions";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { maxDurationValue, type DurationUnit } from "@/lib/duration";

const initial: ActionResult = { ok: false };

export type BlacklistEntryView = {
  id: string;
  type: "ip" | "hwid";
  targetValue: string;
  reason: string;
  createdBy: string;
  expiresAtLabel: string | null;
  expired: boolean;
};

export function BlacklistManager({ entries }: { entries: BlacklistEntryView[] }) {
  const router = useRouter();
  const [type, setType] = useState<"ip" | "hwid">("hwid");
  const [durationUnit, setDurationUnit] = useState<DurationUnit>("minutes");
  const [state, formAction] = useActionState(addBlacklistEntryAction, initial);

  useEffect(() => {
    if (!state.message) return;
    if (state.ok) {
      toast.success(state.message);
      router.refresh();
    } else {
      toast.error(state.message);
    }
  }, [state, router]);

  return (
    <div className="space-y-5">
      <form action={formAction} className="grid gap-3 rounded-lg border border-line-soft bg-ink-2/50 p-4 lg:grid-cols-[150px_minmax(0,1.1fr)_minmax(0,1fr)_250px_auto] lg:items-end">
        <Field label="Block type">
          <Select name="type" value={type} onChange={(event) => setType(event.target.value as "ip" | "hwid")}>
            <option value="hwid">Device HWID</option>
            <option value="ip">IP address</option>
          </Select>
        </Field>
        <Field label="Target value">
          <Input
            name="targetValue"
            placeholder={type === "ip" ? "203.0.113.10 or IPv6" : "Enter device HWID"}
            maxLength={200}
            autoComplete="off"
            required
          />
        </Field>
        <Field label="Reason">
          <Input name="reason" placeholder="Reason for blocking" maxLength={200} required />
        </Field>
        <Field label="Duration" hint="Leave blank for a permanent block.">
          <div className="flex gap-2">
            <Input
              className="min-w-0 flex-1"
              name="durationValue"
              type="number"
              min={1}
              max={maxDurationValue(durationUnit)}
              placeholder="Permanent"
            />
            <Select
              className="w-28 shrink-0"
              name="durationUnit"
              value={durationUnit}
              onChange={(event) => setDurationUnit(event.target.value as DurationUnit)}
            >
              <option value="minutes">Minutes</option>
              <option value="hours">Hours</option>
              <option value="days">Days</option>
            </Select>
          </div>
        </Field>
        <SubmitButton pendingText="Blocking…" className="w-full lg:w-auto">
          <Ban className="size-4" />
          Block
        </SubmitButton>
      </form>

      <div>
        <div className="mb-2 flex items-center justify-between gap-3">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted">Blacklist entries</p>
          <span className="text-[11px] text-muted">{entries.length} shown</span>
        </div>
        {entries.length === 0 ? (
          <EmptyState title="Blacklist is empty" description="Blocked IP addresses and device identifiers will appear here." />
        ) : (
          <>
          <div className="hidden md:block">
            <Table className="min-w-[760px]">
              <THead>
                <TR>
                  <TH>Type</TH>
                  <TH>Target</TH>
                  <TH>Reason</TH>
                  <TH>Added by</TH>
                  <TH>Expires</TH>
                  <TH className="text-right">Action</TH>
                </TR>
              </THead>
              <TBody>
                {entries.map((entry) => (
                  <BlacklistRow key={entry.id} entry={entry} />
                ))}
              </TBody>
            </Table>
          </div>
          <div className="space-y-2 md:hidden">
            {entries.map((entry) => (
              <BlacklistMobileCard key={entry.id} entry={entry} />
            ))}
          </div>
          </>
        )}
      </div>
    </div>
  );
}

function BlacklistRow({ entry }: { entry: BlacklistEntryView }) {
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  function unblock() {
    startTransition(async () => {
      const result = await removeBlacklistEntryAction(entry.id);
      if (result.ok) {
        toast.success(result.message);
        router.refresh();
      } else {
        toast.error(result.message ?? "Could not remove the block.");
      }
    });
  }

  return (
    <TR>
      <TD>
        <Badge tone={entry.type === "ip" ? "info" : "neutral"}>{entry.type === "ip" ? "IP address" : "Device HWID"}</Badge>
      </TD>
      <TD className="max-w-64 whitespace-normal break-all">
        <code className="mono text-[11px]">{entry.targetValue}</code>
      </TD>
      <TD className="max-w-48 truncate text-muted">{entry.reason}</TD>
      <TD className="max-w-40 truncate text-[11px] text-muted">{entry.createdBy}</TD>
      <TD className="text-[11px] text-muted">
        {entry.expired ? (
          <Badge tone="neutral">Expired · {entry.expiresAtLabel}</Badge>
        ) : (
          entry.expiresAtLabel ?? "Permanent"
        )}
      </TD>
      <TD>
        <div className="flex justify-end">
          <Button variant="secondary" size="sm" onClick={unblock} disabled={pending}>
            {pending ? <Loader2 className="size-3.5 animate-spin" /> : <ShieldOff className="size-3.5" />}
            Unblock
          </Button>
        </div>
      </TD>
    </TR>
  );
}


function BlacklistMobileCard({ entry }: { entry: BlacklistEntryView }) {
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  function unblock() {
    startTransition(async () => {
      const result = await removeBlacklistEntryAction(entry.id);
      if (result.ok) {
        toast.success(result.message);
        router.refresh();
      } else {
        toast.error(result.message ?? "Could not remove the block.");
      }
    });
  }

  return (
    <div className="rounded-lg border border-line-soft bg-ink-2 p-3">
      <div className="flex items-start justify-between gap-2">
        <Badge tone={entry.type === "ip" ? "info" : "neutral"}>{entry.type === "ip" ? "IP address" : "Device HWID"}</Badge>
        <Button variant="secondary" size="sm" onClick={unblock} disabled={pending} className="shrink-0">
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : <ShieldOff className="size-3.5" />}
          Unblock
        </Button>
      </div>
      <code className="mono mt-2 block break-all text-[11px] text-fg">{entry.targetValue}</code>
      <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
        <div className="col-span-2">
          <p className="text-muted">Reason</p>
          <p className="break-all text-fg">{entry.reason}</p>
        </div>
        <div className="min-w-0">
          <p className="text-muted">Added by</p>
          <p className="break-all text-fg">{entry.createdBy}</p>
        </div>
        <div>
          <p className="text-muted">Expires</p>
          <p className="text-fg">
            {entry.expired ? `Expired · ${entry.expiresAtLabel}` : entry.expiresAtLabel ?? "Permanent"}
          </p>
        </div>
      </div>
    </div>
  );
}
