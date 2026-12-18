"use client";

import { AppWindow, Check, Loader2, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useActionState, useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-shared";
import {
  deleteProductAction,
  rotateProductSecretsAction,
  toggleProductAction,
  upsertProductAction,
} from "@/actions/product-actions";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { SubmitButton } from "@/components/ui/submit-button";
import { formatLicenseDuration, type LicenseOption } from "@/lib/license-options";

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
  requireEncryption: boolean;
  apiQuotaPerMinute: number;
  allowLegacyConnect: boolean;
  sdkStringEncryption: boolean;
  remoteConfig: Record<string, unknown>;
  licenseOptions: LicenseOption[];
  active: boolean;
};

type LicenseOptionDraft = { days: string; priceCredits: string };

function initialLicenseOptions(product: ProductRecord | undefined, allowFreeOptions: boolean): LicenseOptionDraft[] {
  const options = product?.licenseOptions?.filter((option) => option.days >= 1 && option.priceCredits >= 0) ?? [];
  if (options.length === 0) return [{ days: "30", priceCredits: allowFreeOptions ? "0" : "1" }];
  return options.map((option) => ({ days: String(option.days), priceCredits: String(option.priceCredits) }));
}

export function ProductDialog({
  product,
  allowFreeOptions = true,
  trigger = "icon",
}: {
  product?: ProductRecord;
  allowFreeOptions?: boolean;
  trigger?: "icon" | "button";
}) {
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);
  const editing = Boolean(product);
  const close = useCallback(() => setOpen(false), []);

  return (
    <>
      {editing ? (
        trigger === "button" ? (
          <Button
            size="sm"
            onClick={() => {
              setSession((value) => value + 1);
              setOpen(true);
            }}
            aria-label={`Edit ${product?.name}`}
          >
            <Pencil className="size-3.5" />
            Settings &amp; Remote Config
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => {
              setSession((value) => value + 1);
              setOpen(true);
            }}
            aria-label={`Edit ${product?.name}`}
          >
            <Pencil className="size-4" />
          </Button>
        )
      ) : (
        <Button
          onClick={() => {
            setSession((value) => value + 1);
            setOpen(true);
          }}
        >
          <Plus className="size-4" />
          New application
        </Button>
      )}

      <ProductDialogSession
        key={session}
        product={product}
        allowFreeOptions={allowFreeOptions}
        open={open}
        onClose={close}
      />
    </>
  );
}

function ProductDialogSession({
  product,
  allowFreeOptions,
  open,
  onClose,
}: {
  product?: ProductRecord;
  allowFreeOptions: boolean;
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [state, formAction] = useActionState(upsertProductAction, initial);
  const [licenseOptions, setLicenseOptions] = useState<LicenseOptionDraft[]>(() =>
    initialLicenseOptions(product, allowFreeOptions),
  );
  const editing = Boolean(product);
  const serializedLicenseOptions: LicenseOption[] = licenseOptions.map((option) => ({
    days: Number(option.days),
    priceCredits: Number(option.priceCredits),
  }));

  function updateOption(index: number, patch: Partial<LicenseOptionDraft>) {
    setLicenseOptions((current) =>
      current.map((option, optionIndex) => (optionIndex === index ? { ...option, ...patch } : option)),
    );
  }

  function addOption() {
    setLicenseOptions((current) => {
      if (current.length >= 20) return current;
      const usedDays = new Set(current.map((option) => Number(option.days) || 0));
      const maxDays = Math.max(...usedDays, 0);
      let nextDays = Math.min(36_500, maxDays + 1);
      while (usedDays.has(nextDays) && nextDays < 36_500) nextDays += 1;
      if (usedDays.has(nextDays)) {
        nextDays = 1;
        while (usedDays.has(nextDays) && nextDays < 36_500) nextDays += 1;
      }
      return [...current, { days: String(nextDays), priceCredits: allowFreeOptions ? "0" : "1" }];
    });
  }

  function removeOption(index: number) {
    setLicenseOptions((current) => (current.length <= 1 ? current : current.filter((_, optionIndex) => optionIndex !== index)));
  }

  useEffect(() => {
    if (!state.message) return;
    if (state.ok) {
      toast.success(state.message);
      router.refresh();
      onClose();
    } else {
      toast.error(state.message);
    }
  }, [state, router, onClose]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? "Application settings" : "New application"}
      description="Configure the app API, service state, heartbeat, license options, and security."
      wide
    >
      <form action={formAction} className="space-y-4">
        {product ? <input type="hidden" name="id" value={product.id} /> : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Application name">
            <Input name="name" defaultValue={product?.name} placeholder="Desktop Client" required minLength={2} />
          </Field>

          <Field label="Application slug (API ID)" hint="Auto-generated from the name if empty.">
            <Input name="slug" defaultValue={product?.slug} placeholder="desktop-client" className="mono" />
          </Field>
        </div>

        <Field label="Description" hint="Optional.">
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
          <Field label="Heartbeat interval (seconds)" hint="15–3,600 seconds.">
            <Input name="heartbeatIntervalSeconds" type="number" min={15} max={3600} defaultValue={product?.heartbeatIntervalSeconds ?? 60} required />
          </Field>
        </div>

        <div className="rounded-xl border border-line-soft bg-ink-2 p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-fg">License options</p>
              <p className="mt-1 text-[11px] leading-relaxed text-muted">
                Duration in days and credits charged per key. Use 0 credits for a free tier.
              </p>
            </div>
            <span className="shrink-0 rounded-full border border-line-soft bg-white/[0.04] px-2 py-0.5 text-[10px] font-semibold text-muted">
              {licenseOptions.length}/20
            </span>
          </div>
          <input type="hidden" name="licenseOptions" value={JSON.stringify(serializedLicenseOptions)} />
          <div className="mt-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.25rem] gap-2 px-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted/80">
            <span>Days</span>
            <span>Credits</span>
            <span aria-hidden="true" />
          </div>
          <div className="mt-1.5 max-h-64 space-y-1.5 overflow-y-auto overscroll-contain pr-1">
            {licenseOptions.map((option, index) => (
              <div
                key={index}
                className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.25rem] items-center gap-2"
              >
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={36500}
                  value={option.days}
                  onChange={(event) => updateOption(index, { days: event.target.value })}
                  aria-label={`Duration in days for option ${index + 1}`}
                  title="Duration (days)"
                  required
                  className="px-3"
                />
                <Input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={1_000_000_000}
                  value={option.priceCredits}
                  onChange={(event) => updateOption(index, { priceCredits: event.target.value })}
                  aria-label={`Credits per key for option ${index + 1}`}
                  title="Credits per key"
                  required
                  className="px-3"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => removeOption(index)}
                  disabled={licenseOptions.length <= 1}
                  aria-label={`Remove ${option.days ? formatLicenseDuration(Number(option.days)) : "duration"} option`}
                  title="Remove option"
                  className="size-9 text-muted hover:bg-danger/10 hover:text-danger sm:size-8"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-3">
            <p className="text-[10px] leading-relaxed text-muted">
              {licenseOptions.length >= 20 ? "Maximum of 20 options reached." : "Add up to 20 duration tiers."}
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={addOption}
              disabled={licenseOptions.length >= 20}
            >
              <Plus className="size-3.5" />
              Add duration option
            </Button>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Current version">
            <Input name="currentVersion" defaultValue={product?.currentVersion ?? "1.0.0"} placeholder="1.0.0" required pattern="\d{1,8}\.\d{1,8}\.\d{1,8}" />
          </Field>
          <Field label="Minimum version" hint="Older clients must update.">
            <Input name="minimumVersion" defaultValue={product?.minimumVersion ?? "1.0.0"} placeholder="1.0.0" required pattern="\d{1,8}\.\d{1,8}\.\d{1,8}" />
          </Field>
        </div>

        <Field label="Force-update URL" hint="Optional. Returned when below minimum version.">
          <Input name="forceUpdateUrl" type="url" defaultValue={product?.forceUpdateUrl ?? ""} placeholder="https://example.com/download" />
        </Field>

        <Field label="Maintenance message">
          <Textarea name="maintenanceMessage" defaultValue={product?.maintenanceMessage ?? "Server is under maintenance. Please try again later."} rows={2} maxLength={500} required />
        </Field>

        <div className="rounded-xl border border-line-soft bg-ink-2 p-4">
          <p className="text-xs font-medium text-fg">API protection</p>
          <div className="mt-3 space-y-2.5">
            <div className="flex items-start gap-2 text-xs text-fg">
              <Check className="mt-0.5 size-3.5 shrink-0 text-accent" />
              <span>HMAC-SHA256 signatures are required on all API v1 requests</span>
            </div>
            <label className="flex items-start gap-2 text-xs text-fg">
              <input type="checkbox" name="requireEncryption" defaultChecked={product?.requireEncryption ?? false} className="mt-0.5 size-3.5 accent-[var(--color-accent)]" />
              <span>
                Require AES-256-GCM request and response encryption
                <span className="mt-1 block text-[11px] leading-relaxed text-warning">Requires clients that support AES-256-GCM.</span>
              </span>
            </label>
            <label className="flex items-start gap-2 text-xs text-fg">
              <input type="checkbox" name="allowLegacyConnect" defaultChecked={product?.allowLegacyConnect ?? false} className="mt-0.5 size-3.5 accent-[var(--color-accent)]" />
              <span>
                Allow the legacy MD5 <code className="mono">/connect</code> endpoint
                <span className="mt-1 block text-[11px] leading-relaxed text-warning">Legacy and unsigned.</span>
              </span>
            </label>
            <label className="flex items-start gap-2 text-xs text-fg">
              <input type="checkbox" name="sdkStringEncryption" defaultChecked={product?.sdkStringEncryption ?? true} className="mt-0.5 size-3.5 accent-[var(--color-accent)]" />
              <span>
                Encrypt SDK endpoints and signing paths (string obfuscation)
                <span className="mt-1 block text-[11px] leading-relaxed text-muted">
                  Generated C++/Java SDKs decrypt them at runtime with AES-256-GCM using a unique
                  per-application protection profile (key shares, mask, rotation, KDF, decoder shape)
                  so hex/string inspection cannot read or trivially swap the panel URL across apps.
                  Regenerate SDKs after rotating secrets or changing this option.
                </span>
              </span>
            </label>
          </div>
        </div>

        <Field label="API quota (requests per minute)" hint="Per-app limit. Excess requests are rejected.">
          <Input
            name="apiQuotaPerMinute"
            type="number"
            min={60}
            max={100000}
            defaultValue={product?.apiQuotaPerMinute ?? 1200}
            required
          />
        </Field>

        <Field label="Remote config (JSON)" hint="Sent after license validation. JSON object.">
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
          <Button variant="secondary" onClick={onClose}>
            {state.ok ? "Close" : "Cancel"}
          </Button>
          <SubmitButton pendingText="Saving…">
            <AppWindow className="size-4" />
            {editing ? "Save application" : "Create application"}
          </SubmitButton>
        </div>
      </form>
    </Modal>
  );
}

export function ProductDeleteButton({
  id,
  name,
  withLabel = false,
}: {
  id: string;
  name: string;
  withLabel?: boolean;
}) {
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
      {withLabel ? (
        <Button
          variant="danger"
          size="sm"
          onClick={() => setConfirmOpen(true)}
          disabled={pending}
          aria-label={`Remove ${name}`}
        >
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
          Delete
        </Button>
      ) : (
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
      )}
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

export function ProductRotateSecretsButton({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirmOpen, setConfirmOpen] = useState(false);

  function rotate() {
    startTransition(async () => {
      const result = await rotateProductSecretsAction(id);
      if (result.ok) {
        setConfirmOpen(false);
        toast.success(result.message);
        router.refresh();
      } else {
        toast.error(result.message ?? "Could not rotate application secrets.");
      }
    });
  }

  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setConfirmOpen(true)} disabled={pending}>
        {pending ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
        Rotate Secrets
      </Button>
      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={rotate}
        title="Rotate application secrets?"
        description={`Rotate the HMAC, AES-256-GCM, response-signing, and legacy Kuro secrets for ${name}? Existing generated SDK clients for this application will stop validating until they are regenerated with the new keys.`}
        confirmLabel="Rotate secrets"
        pendingLabel="Rotating…"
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
      variant={active ? "success" : "danger"}
      size="sm"
      onClick={toggle}
      disabled={pending}
      aria-label={`${active ? "Disable" : "Enable"} ${name}`}
      title={`Click to ${active ? "disable" : "enable"} ${name}`}
    >
      {pending ? (
        <Loader2 className="size-3.5 animate-spin" />
      ) : (
        <span className="size-1.5 rounded-full bg-current" />
      )}
      {active ? "Active" : "Disabled"}
    </Button>
  );
}
