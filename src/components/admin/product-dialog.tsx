"use client";

import { AlertTriangle, AppWindow, Check, Loader2, Pencil, Plus, Trash2, Wallet } from "lucide-react";
import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-shared";
import {
  deleteProductAction,
  setProductPricingAction,
  toggleProductAction,
  upsertProductAction,
} from "@/actions/product-actions";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { SubmitButton } from "@/components/ui/submit-button";
import { formatNumber } from "@/lib/utils";
import { keyPriceForDuration, priceUnitLabel, type PriceUnit } from "@/lib/pricing";

const initial: ActionResult = { ok: false };

export type ProductRecord = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  serviceStatus: "online" | "maintenance" | "offline";
  currentVersion: string;
  minimumVersion: string;
  heartbeatIntervalSeconds: number;
  forceUpdateUrl: string | null;
  maintenanceMessage: string;
  requireHmac: boolean;
  requireEncryption: boolean;
  apiQuotaPerMinute: number;
  allowLegacyConnect: boolean;
  remoteConfig: Record<string, unknown>;
  defaultDurationDays: number;
  priceCredits: number;
  priceUnit: PriceUnit;
  active: boolean;
};

export function ProductDialog({ product, canSetLifetime = true }: { product?: ProductRecord; canSetLifetime?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, formAction] = useActionState(upsertProductAction, initial);
  const editing = Boolean(product);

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
    <>
      {editing ? (
        <Button variant="ghost" size="icon" onClick={() => setOpen(true)} aria-label={`Edit ${product?.name}`}>
          <Pencil className="size-4" />
        </Button>
      ) : (
        <Button onClick={() => setOpen(true)}>
          <Plus className="size-4" />
          New application
        </Button>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? "Application settings" : "New application"}
        description="Configure the app API, service state, updates, heartbeat, license duration, and pricing."
        wide
      >
        <form action={formAction} className="space-y-4">
          {product ? <input type="hidden" name="id" value={product.id} /> : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Application name">
              <Input name="name" defaultValue={product?.name} placeholder="Desktop Client" required minLength={2} />
            </Field>

            <Field label="Application slug (API ID)" hint="Used in the endpoint. Auto-generated from the name if empty.">
              <Input name="slug" defaultValue={product?.slug} placeholder="desktop-client" className="mono" />
            </Field>
          </div>

          <Field label="Description" hint="Optional note shown in the application list.">
            <Textarea name="description" defaultValue={product?.description ?? ""} rows={2} maxLength={400} />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Service status">
              <Select name="serviceStatus" defaultValue={product?.serviceStatus ?? "online"}>
                <option value="online">Online</option>
                <option value="maintenance">Maintenance</option>
                <option value="offline">Offline</option>
              </Select>
            </Field>
            <Field label="Heartbeat interval (seconds)" hint="Clients should check again at this interval. 15–3,600 seconds.">
              <Input name="heartbeatIntervalSeconds" type="number" min={15} max={3600} defaultValue={product?.heartbeatIntervalSeconds ?? 60} required />
            </Field>
          </div>

          <div className="rounded-xl border border-line-soft bg-ink-2 p-4">
            <p className="text-xs font-medium text-fg">License defaults</p>
            <p className="mt-1 text-[11px] text-muted">
              Every key generated for this application receives this fixed duration and credit price.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <Field
                label="License duration (days)"
                hint={canSetLifetime
                  ? "Fixed days each key receives. 0 = lifetime (owner only)."
                  : "Fixed days each key receives. Lifetime requires the owner."}
              >
                <Input
                  name="defaultDurationDays"
                  type="number"
                  min={0}
                  max={36500}
                  defaultValue={product?.defaultDurationDays ?? 30}
                  required
                />
              </Field>
              <Field label="Credits per unit" hint="Credits charged per day or hour.">
                <Input
                  name="priceCredits"
                  type="number"
                  min={0}
                  max={1_000_000}
                  defaultValue={product?.priceCredits ?? 0}
                  required
                />
              </Field>
              <Field label="Billing unit">
                <Select name="priceUnit" defaultValue={product?.priceUnit ?? "day"}>
                  <option value="day">Per day</option>
                  <option value="hour">Per hour</option>
                </Select>
              </Field>
            </div>
            <label className="mt-3 flex items-center gap-2 text-xs text-fg">
              <input
                type="checkbox"
                name="active"
                defaultChecked={product?.active ?? true}
                className="size-3.5 accent-[var(--color-accent)]"
              />
              Application enabled
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Current version">
              <Input name="currentVersion" defaultValue={product?.currentVersion ?? "1.0.0"} placeholder="1.0.0" required pattern="\d{1,8}\.\d{1,8}\.\d{1,8}" />
            </Field>
            <Field label="Minimum version" hint="Older clients receive an update-required response.">
              <Input name="minimumVersion" defaultValue={product?.minimumVersion ?? "1.0.0"} placeholder="1.0.0" required pattern="\d{1,8}\.\d{1,8}\.\d{1,8}" />
            </Field>
          </div>

          <Field label="Force-update URL" hint="Optional link returned when a client is below the minimum version.">
            <Input name="forceUpdateUrl" type="url" defaultValue={product?.forceUpdateUrl ?? ""} placeholder="https://example.com/download" />
          </Field>

          <Field label="Maintenance message">
            <Textarea name="maintenanceMessage" defaultValue={product?.maintenanceMessage ?? "Server is under maintenance. Please try again later."} rows={2} maxLength={500} required />
          </Field>

          <div className="rounded-xl border border-line-soft bg-ink-2 p-4">
            <p className="text-xs font-medium text-fg">API protection</p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted">
              Keys embedded in client apps can be extracted. HMAC and encryption add friction; they do not replace server-side authorization or HTTPS.
            </p>
            <div className="mt-3 space-y-2.5">
              <div className="flex items-start gap-2 text-xs text-fg">
                <Check className="mt-0.5 size-3.5 shrink-0 text-accent" />
                <span>
                  HMAC-SHA256 signatures are required on all API v1 requests
                  <span className="mt-1 block text-[11px] leading-relaxed text-muted">
                    Unsigned requests are rejected before license validation. Use the SDK generator for signed clients.
                  </span>
                </span>
              </div>
              <label className="flex items-start gap-2 text-xs text-fg">
                <input type="checkbox" name="requireEncryption" defaultChecked={product?.requireEncryption ?? false} className="mt-0.5 size-3.5 accent-[var(--color-accent)]" />
                <span>
                  Require AES-256-GCM request and response encryption
                  <span className="mt-1 block text-[11px] leading-relaxed text-warning">
                    Not supported by GameGuardian Lua scripts. Turning this on disables the Lua (GameGuardian) SDK format for this application.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-xs text-fg">
                <input type="checkbox" name="allowLegacyConnect" defaultChecked={product?.allowLegacyConnect ?? false} className="mt-0.5 size-3.5 accent-[var(--color-accent)]" />
                <span>
                  Allow the legacy MD5 <code className="mono">/connect</code> endpoint
                  <span className="mt-1 block text-[11px] leading-relaxed text-warning">Legacy clients are unsigned and exempt from HMAC; use only for old compatibility.</span>
                </span>
              </label>
            </div>
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-warning/25 bg-warning/10 px-3 py-2 text-[11px] leading-relaxed text-warning">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <p>
                GameGuardian Lua can sign HMAC requests, but it cannot decrypt AES-256-GCM. If you need Lua scripts,
                keep encryption off or use the legacy <code className="mono">/connect</code> mode.
              </p>
            </div>
          </div>

          <Field label="API quota (requests per minute)" hint="Per-application cap across all devices. Excess requests are rejected before license validation.">
            <Input
              name="apiQuotaPerMinute"
              type="number"
              min={60}
              max={100000}
              defaultValue={product?.apiQuotaPerMinute ?? 1200}
              required
            />
          </Field>

          <Field label="Remote config (JSON)" hint="Delivered to a client only after its license validates. Use an object, for example {&quot;feature_a&quot;: true}.">
            <Textarea
              name="remoteConfig"
              defaultValue={JSON.stringify(product?.remoteConfig ?? {}, null, 2)}
              rows={5}
              className="mono"
              maxLength={32768}
              spellCheck={false}
            />
          </Field>

          {state.ok ? (
            <p className="rounded-lg border border-accent/25 bg-accent/10 px-3 py-2 text-xs text-accent">
              {state.message}
            </p>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-line-soft pt-4">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {state.ok ? "Close" : "Cancel"}
            </Button>
            <SubmitButton pendingText="Saving…">
              <AppWindow className="size-4" />
              {editing ? "Save application" : "Create application"}
            </SubmitButton>
          </div>
        </form>
      </Modal>
    </>
  );
}

export function ApplicationPricingDialog({
  id,
  name,
  priceCredits,
  priceUnit,
}: {
  id: string;
  name: string;
  priceCredits: number;
  priceUnit: PriceUnit;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, formAction] = useActionState(setProductPricingAction, initial);
  const exampleCost = keyPriceForDuration(priceCredits, priceUnit, 30);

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
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        <Wallet className="size-3.5" />
        Pricing
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Application pricing"
        description={`Set how many credits each ${name} key costs per hour or per day.`}
      >
        <form action={formAction} className="space-y-4">
          <input type="hidden" name="id" value={id} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Credits per unit" hint="Charged per hour or day of the key duration.">
              <Input name="priceCredits" type="number" min={0} max={1_000_000} defaultValue={priceCredits} required />
            </Field>
            <Field label="Billing unit">
              <Select name="priceUnit" defaultValue={priceUnit}>
                <option value="hour">Per hour</option>
                <option value="day">Per day</option>
              </Select>
            </Field>
          </div>
          <div className="rounded-lg border border-line-soft bg-ink-2 px-3 py-2 text-xs text-muted">
            Current rate:{" "}
            <span className="mono text-fg">
              {formatNumber(priceCredits)} credits per {priceUnitLabel(priceUnit, 1)}
            </span>
            <br />
            Example: a 30-day key costs{" "}
            <span className="mono text-fg">{formatNumber(exampleCost)} credits</span>.
          </div>
          <p className="text-[11px] leading-relaxed text-muted">
            Admins and resellers pay this rate multiplied by the application&apos;s fixed license duration.
            Owners generate unlimited keys; only owners can generate lifetime keys.
          </p>
          <div className="flex justify-end gap-2 border-t border-line-soft pt-4">
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <SubmitButton pendingText="Saving…">Save pricing</SubmitButton>
          </div>
        </form>
      </Modal>
    </>
  );
}

export function ProductDeleteButton({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirmOpen, setConfirmOpen] = useState(false);

  function remove() {
    startTransition(async () => {
      const result = await deleteProductAction(id);
      if (result.ok) {
        setConfirmOpen(false);
        toast.success(result.message);
        router.refresh();
      } else {
        toast.error(result.message ?? "Could not remove application.");
      }
    });
  }

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        onClick={() => setConfirmOpen(true)}
        disabled={pending}
        aria-label={`Remove ${name}`}
        title="Remove application"
        className="text-muted hover:bg-danger/10 hover:text-danger"
      >
        {pending ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
      </Button>
      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={remove}
        title="Remove application?"
        description={`Remove ${name}? Applications with linked keys cannot be removed. Delete those keys first; this action never deletes keys automatically.`}
        confirmLabel="Remove application"
        pendingLabel="Removing…"
        pending={pending}
        danger
      />
    </>
  );
}

export function ProductStateToggle({ id, name, active }: { id: string; name: string; active: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function toggle() {
    setPending(true);
    const result = await toggleProductAction(id, !active);
    setPending(false);
    if (result.ok) {
      toast.success(result.message);
      router.refresh();
    } else {
      toast.error(result.message ?? "Could not update application.");
    }
  }

  return (
    <Button
      variant={active ? "secondary" : "outline"}
      size="sm"
      onClick={toggle}
      disabled={pending}
      aria-label={`${active ? "Disable" : "Enable"} ${name}`}
      title={`Click to ${active ? "disable" : "enable"} ${name}`}
    >
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}
      {active ? "Active" : "Disabled"}
    </Button>
  );
}
