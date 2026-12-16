"use client";

import { Check, Download, KeyRound, Sparkles } from "lucide-react";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-shared";
import { generateKeysAction } from "@/actions/license-actions";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { SubmitButton } from "@/components/ui/submit-button";
import { asCsv, formatNumber } from "@/lib/utils";
import { MAX_KEY_COST_CREDITS } from "@/lib/pricing";
import { formatLicenseDuration, type LicenseOption } from "@/lib/license-options";
import Link from "next/link";
import { requiresTwoFactorForKeyBatch, TWO_FACTOR_LARGE_BATCH_THRESHOLD } from "@/lib/two-factor-policy";

const initial: ActionResult = { ok: false };

type ProductOption = {
  id: string;
  name: string;
  licenseOptions: LicenseOption[];
};

function initialDurationFor(product: ProductOption | undefined, role: "owner" | "admin" | "reseller") {
  const first = product?.licenseOptions[0];
  if (first) return String(first.days);
  if (product) return role === "owner" ? "0" : "";
  return "30";
}

export function GenerateKeysDialog({
  products,
  hasApplications = false,
  role,
  availableCredits,
  twoFactorEnabled,
}: {
  products: ProductOption[];
  hasApplications?: boolean;
  role: "owner" | "admin" | "reseller";
  availableCredits: number | null;
  twoFactorEnabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);

  return (
    <>
      <Button
        onClick={() => {
          setSession((value) => value + 1);
          setOpen(true);
        }}
      >
        <Sparkles className="size-4" />
        Generate keys
      </Button>
      <GenerateKeysSession
        key={session}
        open={open}
        onClose={() => setOpen(false)}
        products={products}
        hasApplications={hasApplications}
        role={role}
        availableCredits={availableCredits}
        twoFactorEnabled={twoFactorEnabled}
      />
    </>
  );
}

function GenerateKeysSession({
  open,
  onClose,
  products,
  hasApplications,
  role,
  availableCredits,
  twoFactorEnabled,
}: {
  open: boolean;
  onClose: () => void;
  products: ProductOption[];
  hasApplications: boolean;
  role: "owner" | "admin" | "reseller";
  availableCredits: number | null;
  twoFactorEnabled: boolean;
}) {
  const [state, formAction] = useActionState(generateKeysAction, initial);
  const [copied, setCopied] = useState(false);
  const [productId, setProductId] = useState(products[0]?.id ?? "none");
  const [quantity, setQuantity] = useState(1);
  const [deviceLimit, setDeviceLimit] = useState(1);
  const [durationDays, setDurationDays] = useState(() => initialDurationFor(products[0], role));
  const [customKeysText, setCustomKeysText] = useState("");

  const selected = products.find((product) => product.id === productId);
  const durationChoices: LicenseOption[] = selected
    ? [
        ...selected.licenseOptions,
        ...(role === "owner" ? [{ days: 0, priceCredits: 0 }] : []),
      ]
    : [];
  const selectedOption = selected
    ? durationChoices.find((option) => String(option.days) === durationDays) ?? durationChoices[0]
    : undefined;
  const durationValue = selected
    ? (selectedOption?.days ?? 0)
    : Math.max(0, Math.trunc(Number(durationDays) || 0));
  const noDurationOption = Boolean(selected && durationChoices.length === 0);
  const customKeyCount = customKeysText.split(/\r?\n/).map((value) => value.trim()).filter(Boolean).length;
  const chargeCount = customKeyCount || quantity;
  const noAvailableApplication = products.length === 0 && hasApplications;
  const pricePerKey = selected
    ? (selectedOption?.priceCredits ?? 0)
    : products.length === 0 && !hasApplications
      ? 1
      : 0;
  const estimatedCost = pricePerKey * chargeCount;
  const needsCredits = role !== "owner";
  const insufficientCredits = needsCredits && availableCredits !== null && estimatedCost > availableCredits;
  const costTooHigh = estimatedCost > MAX_KEY_COST_CREDITS;
  const lifetimeBlocked = durationValue === 0 && role !== "owner";
  const needsTwoFactor = requiresTwoFactorForKeyBatch(chargeCount);
  const twoFactorBlocked = needsTwoFactor && !twoFactorEnabled;
  const submitBlocked =
    twoFactorBlocked ||
    noAvailableApplication ||
    noDurationOption ||
    insufficientCredits ||
    costTooHigh ||
    lifetimeBlocked;
  const keys = state.ok ? (state.keys ?? []) : [];

  useEffect(() => {
    if (!state.message) return;
    if (state.ok) toast.success(state.message);
    else toast.error(state.message);
  }, [state]);

  async function copyAll() {
    try {
      await navigator.clipboard.writeText(keys.map((key) => key.key).join("\n"));
      setCopied(true);
      toast.success("Keys copied to clipboard.");
    } catch {
      toast.error("Clipboard unavailable.");
    }
  }

  function download() {
    const csv = asCsv([["license_key"], ...keys.map((key) => [key.key])]);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `ultima-keys-${new Date().toISOString().slice(0, 10)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Generate license keys"
      description="Plaintext keys are returned once. Only a hash and encrypted copy are stored."
      wide={keys.length > 0}
    >
      {keys.length > 0 ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted">
              {keys.length} key{keys.length === 1 ? "" : "s"} created. Store them somewhere safe now.
            </p>
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={copyAll}>
                {copied ? <Check className="size-3.5 text-accent" /> : <KeyRound className="size-3.5" />}
                {copied ? "Copied" : "Copy all"}
              </Button>
              <Button variant="secondary" size="sm" onClick={download}>
                <Download className="size-3.5" />
                CSV
              </Button>
            </div>
          </div>
          <div className="max-h-72 overflow-y-auto rounded-lg border border-line bg-ink-2">
            {keys.map((key) => (
              <div
                key={key.key}
                className="flex items-center justify-between gap-2 border-b border-line-soft px-3 py-2 last:border-0"
              >
                <code className="mono min-w-0 break-all text-[12px] text-fg">{key.key}</code>
                <button
                  type="button"
                  className="text-[11px] text-muted hover:text-fg"
                  onClick={() => {
                    void navigator.clipboard.writeText(key.key);
                    toast.success("Copied.");
                  }}
                >
                  Copy
                </button>
              </div>
            ))}
          </div>
          <div className="flex justify-end">
            <Button onClick={onClose}>Done</Button>
          </div>
        </div>
      ) : (
        <form action={formAction} className="space-y-4">
          <Field label="Application" hint="Keys are bound to this application's validation endpoint and license defaults.">
            {noAvailableApplication ? (
              <p className="rounded-lg border border-warning/25 bg-warning/10 px-3 py-2 text-xs text-warning">
                All applications are disabled. Enable one in Applications before generating keys.
              </p>
            ) : (
              <Select
                name="productId"
                value={productId}
                onChange={(event) => {
                  const nextId = event.target.value;
                  setProductId(nextId);
                  const nextProduct = products.find((product) => product.id === nextId);
                  setDurationDays(initialDurationFor(nextProduct, role));
                }}
              >
                {products.length === 0 ? <option value="none">No application</option> : null}
                {products.map((product) => (
                  <option key={product.id} value={product.id}>
                    {product.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Quantity" hint="1–500 per batch.">
              <Input
                name="quantity"
                type="number"
                min={1}
                max={500}
                value={quantity}
                onChange={(event) => setQuantity(Math.max(1, Number(event.target.value) || 1))}
                required
              />
            </Field>
            <Field
              label="Duration"
              hint={selected ? "Choose a configured duration option." : role === "owner" ? "0 = lifetime." : "Days for the generated keys."}
            >
              {selected ? (
                durationChoices.length > 0 ? (
                  <Select
                    name="durationDays"
                    value={String(selectedOption?.days ?? "")}
                    onChange={(event) => setDurationDays(event.target.value)}
                    required
                  >
                    {durationChoices.map((option) => (
                      <option key={option.days} value={String(option.days)}>
                        {formatLicenseDuration(option.days)}
                        {option.days > 0 ? ` — ${formatNumber(option.priceCredits)} credits` : " (never expires)"}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <p className="rounded-lg border border-warning/25 bg-warning/10 px-3 py-2 text-xs text-warning">
                    No duration options configured for this application.
                  </p>
                )
              ) : (
                <Input
                  name="durationDays"
                  type="number"
                  min={role === "owner" ? 0 : 1}
                  max={36500}
                  value={durationDays}
                  onChange={(event) => setDurationDays(event.target.value)}
                  required
                />
              )}
            </Field>
            <Field label="Devices per key" hint="1–10,000 unique devices per key.">
              <Input
                name="deviceLimit"
                type="number"
                min={1}
                max={10000}
                value={deviceLimit}
                onChange={(event) =>
                  setDeviceLimit(Math.max(1, Math.min(10000, Number(event.target.value) || 1)))
                }
                required
              />
            </Field>
          </div>
          <p className="text-[11px] text-muted">
            Each key can activate on up to <span className="mono text-fg">{deviceLimit}</span> unique device
            {deviceLimit === 1 ? "" : "s"}. A device is identified by its HWID.
          </p>

          <Field label="Key prefix" hint="Optional. Defaults to ULTA.">
            <Input name="prefix" placeholder="ULTA" maxLength={8} className="mono uppercase" />
          </Field>

          <Field label="Custom keys" hint="Optional: enter one key per line. Leave empty to generate random keys.">
            <Textarea
              name="customKeys"
              value={customKeysText}
              onChange={(event) => setCustomKeysText(event.target.value)}
              placeholder={"MY-PREMIUM-KEY-001\nMY-PREMIUM-KEY-002"}
              rows={3}
              className="mono"
            />
          </Field>

          <Field label="Note" hint="Internal only (customer, order id, campaign…).">
            <Textarea name="note" placeholder="Order #1234" rows={2} />
          </Field>

          <div className="rounded-lg border border-line-soft bg-ink-2 px-3 py-3 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <span className="text-muted">Key price</span>
              <span className="mono text-fg">
                {formatNumber(pricePerKey)} credits/key
                {selectedOption ? ` · ${formatLicenseDuration(selectedOption.days)}` : ""}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-start justify-between gap-2">
              <span className="text-muted">Batch total</span>
              <span className="mono text-fg">
                {formatNumber(pricePerKey)} × {chargeCount} = {formatNumber(estimatedCost)} credits
              </span>
            </div>
            {needsCredits ? (
              <div className="mt-1.5 flex flex-wrap items-start justify-between gap-2">
                <span className="text-muted">Your balance</span>
                <span className="mono text-fg">{availableCredits ?? 0} credits</span>
              </div>
            ) : (
              <p className="mt-1.5 text-muted">Owner generation is unlimited.</p>
            )}
            {noDurationOption ? (
              <p className="mt-2 text-warning">
                No license duration options are configured for this application. Ask the owner to add options.
              </p>
            ) : null}
            {lifetimeBlocked ? (
              <p className="mt-2 text-warning">Only the owner can generate lifetime keys.</p>
            ) : null}
            {insufficientCredits ? (
              <p className="mt-2 text-warning">This batch exceeds your balance. Ask the owner to add credits.</p>
            ) : null}
            {costTooHigh ? (
              <p className="mt-2 text-warning">This batch exceeds the maximum allowed credit cost.</p>
            ) : null}
            <p className="mt-2 text-[10px] leading-relaxed text-muted">
              Credits are charged at generation using the selected duration option&apos;s price. Extending or changing an existing key does not use this price.
            </p>
          </div>

          {twoFactorBlocked ? (
            <p className="rounded-lg border border-warning/25 bg-warning/10 px-3 py-2 text-xs text-warning">
              Generating {TWO_FACTOR_LARGE_BATCH_THRESHOLD}+ keys requires two-factor authentication.{" "}
              <Link href="/admin/profile" className="underline">
                Set up 2FA in Profile
              </Link>{" "}
              first.
            </p>
          ) : null}
          <div className="flex justify-end gap-2 border-t border-line-soft pt-4">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <SubmitButton pendingText="Generating…" disabled={submitBlocked}>
              <Sparkles className="size-4" />
              Generate
            </SubmitButton>
          </div>
        </form>
      )}
    </Modal>
  );
}
