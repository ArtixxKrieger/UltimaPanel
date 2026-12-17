"use client";

import { Check, Copy, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { getProductCredentialsAction } from "@/actions/product-actions";

type CredentialField = "hmacKey" | "encryptionKey" | "legacySecret";

export type ProductSecretPreviews = {
  hmacKey: string;
  encryptionKey: string;
  legacySecret: string;
};

export function ProductSecretList({
  productId,
  previews,
  showLegacy,
}: {
  productId: string;
  previews: ProductSecretPreviews;
  showLegacy: boolean;
}) {
  const [full, setFull] = useState<{
    hmacKey: string;
    encryptionKey: string;
    legacySecret: string;
  } | null>(null);
  const [pending, setPending] = useState<CredentialField | null>(null);
  const [copied, setCopied] = useState<CredentialField | null>(null);

  async function ensureCredentials() {
    if (full) return full;
    const result = await getProductCredentialsAction(productId);
    if (!result.ok || !result.credentials) {
      throw new Error(result.message ?? "Could not load application credentials.");
    }
    const loaded = {
      hmacKey: result.credentials.hmacKey,
      encryptionKey: result.credentials.encryptionKey,
      legacySecret: result.credentials.legacySecret,
    };
    setFull(loaded);
    return loaded;
  }

  async function copy(field: CredentialField, label: string) {
    setPending(field);
    try {
      const credentials = await ensureCredentials();
      await navigator.clipboard.writeText(credentials[field]);
      toast.success(`${label} copied.`);
      setCopied(field);
      window.setTimeout(() => setCopied((current) => (current === field ? null : current)), 1600);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not copy.");
    } finally {
      setPending(null);
    }
  }

  const rows: { field: CredentialField; label: string; preview: string }[] = [
    { field: "hmacKey", label: "HMAC Key", preview: previews.hmacKey },
    { field: "encryptionKey", label: "AES-256 Key", preview: previews.encryptionKey },
  ];
  if (showLegacy) {
    rows.push({ field: "legacySecret", label: "Kuro Secret", preview: previews.legacySecret });
  }

  return (
    <div className="space-y-1.5">
      {rows.map((row) => (
        <div key={row.field} className="flex items-center gap-2 text-[11px]">
          <span className="shrink-0 font-medium text-muted">{row.label}:</span>
          <code className="mono min-w-0 flex-1 truncate text-[11px] text-fg/80">
            {row.preview || "Not configured"}
          </code>
          <button
            type="button"
            onClick={() => void copy(row.field, row.label)}
            disabled={pending !== null}
            aria-label={`Copy ${row.label}`}
            title={`Copy ${row.label}`}
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-panel-2 hover:text-fg disabled:opacity-40"
          >
            {pending === row.field ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : copied === row.field ? (
              <Check className="size-3.5 text-accent" />
            ) : (
              <Copy className="size-3.5" />
            )}
          </button>
        </div>
      ))}
    </div>
  );
}
