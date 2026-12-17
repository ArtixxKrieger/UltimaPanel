"use client";

import { Check, Copy, Loader2, ShieldCheck, X } from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import {
  beginTwoFactorSetupAction,
  cancelTwoFactorSetupAction,
  disableTwoFactorAction,
  enableTwoFactorAction,
} from "@/actions/account-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";

function otpValue(value: string) {
  return value.replace(/\D/g, "").slice(0, 6);
}

function secondFactorValue(value: string) {
  return value.replace(/[^A-Za-z0-9-]/g, "").toUpperCase().slice(0, 40);
}

type PendingSetup = { secret: string; uri: string; qr: string };

export function TwoFactorSetup({
  enabled,
  pending: initialPending,
}: {
  enabled: boolean;
  pending?: PendingSetup | null;
}) {
  const router = useRouter();
  const [isEnabled, setIsEnabled] = useState(enabled);
  const [secret, setSecret] = useState<string | null>(initialPending?.secret ?? null);
  const [uri, setUri] = useState<string | null>(initialPending?.uri ?? null);
  const [qr, setQr] = useState<string | null>(initialPending?.qr ?? null);
  const [scanned, setScanned] = useState(false);
  const [code, setCode] = useState("");
  const [disableMode, setDisableMode] = useState(false);
  const [disableCode, setDisableCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [pending, setPending] = useState<"setup" | "enable" | "disable" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function startSetup() {
    setPending("setup");
    setError(null);
    try {
      const result = await beginTwoFactorSetupAction();
      if (!result.ok) {
        setError(result.message ?? "Could not start 2FA setup.");
        return;
      }
      setSecret(result.twoFactorSecret ?? null);
      setUri(result.twoFactorUri ?? null);
      setQr(result.twoFactorQr ?? null);
      setScanned(false);
      setCode("");
      setCopied(false);
      toast.success(result.message ?? "Secret generated.");
    } catch {
      setError("Could not start 2FA setup.");
    } finally {
      setPending(null);
    }
  }

  async function enable() {
    setPending("enable");
    setError(null);
    try {
      const result = await enableTwoFactorAction({ code });
      if (!result.ok) {
        setError(result.message ?? "Could not enable 2FA.");
        return;
      }
      setIsEnabled(true);
      setSecret(null);
      setUri(null);
      setQr(null);
      setScanned(false);
      setCode("");
      setRecoveryCodes(result.recoveryCodes ?? []);
      toast.success(result.message ?? "Two-factor authentication enabled.");
      router.refresh();
    } catch {
      setError("Could not enable 2FA.");
    } finally {
      setPending(null);
    }
  }

  async function cancelSetup() {
    try {
      const result = await cancelTwoFactorSetupAction();
      if (!result.ok) {
        toast.error(result.message ?? "Could not cancel 2FA setup.");
        return;
      }
      setSecret(null);
      setUri(null);
      setQr(null);
      setScanned(false);
      setCode("");
      setError(null);
      toast.success(result.message ?? "Two-factor setup cancelled.");
    } catch {
      toast.error("Could not cancel 2FA setup.");
    }
  }

  async function disable() {
    setPending("disable");
    setError(null);
    try {
      const result = await disableTwoFactorAction({ code: disableCode });
      if (!result.ok) {
        setError(result.message ?? "Could not disable 2FA.");
        return;
      }
      setIsEnabled(false);
      setDisableMode(false);
      setDisableCode("");
      setRecoveryCodes([]);
      toast.success(result.message ?? "Two-factor authentication disabled.");
      router.refresh();
    } catch {
      setError("Could not disable 2FA.");
    } finally {
      setPending(null);
    }
  }

  function confirmScanned() {
    setScanned(true);
    window.setTimeout(() => document.getElementById("two-factor-code")?.focus(), 50);
  }

  async function copySecret() {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      toast.success("Secret copied.");
    } catch {
      toast.error("Clipboard unavailable.");
    }
  }

  async function copyRecoveryCodes() {
    if (!recoveryCodes.length) return;
    try {
      await navigator.clipboard.writeText(recoveryCodes.join("\n"));
      toast.success("Recovery codes copied.");
    } catch {
      toast.error("Clipboard unavailable.");
    }
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-accent" />
            <CardTitle>Two-Factor Authentication (2FA)</CardTitle>
          </div>
          <CardDescription>
            Protect your account login with Google Authenticator or Aegis one-time codes.
          </CardDescription>
        </div>
        <Badge tone={isEnabled ? "success" : "warning"} dot>
          {isEnabled ? "ON" : "OFF"}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        {isEnabled ? (
          <>
            <p className="text-xs leading-relaxed text-muted">
              Two-factor authentication is active. You will need a 6-digit code from your authenticator app when
              signing in.
            </p>
            {recoveryCodes.length ? (
              <div className="rounded-lg border border-warning/30 bg-warning/10 p-3">
                <p className="text-xs font-medium text-warning">Save these recovery codes now</p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted">
                  Each code can be used once if you lose access to your authenticator app. They are shown only once.
                </p>
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {recoveryCodes.map((recoveryCode) => (
                    <code key={recoveryCode} className="mono rounded bg-ink-2 px-2 py-1 text-[11px] text-fg">
                      {recoveryCode}
                    </code>
                  ))}
                </div>
                <Button variant="secondary" size="sm" className="mt-2" onClick={() => void copyRecoveryCodes()}>
                  <Copy className="size-3.5" />
                  Copy recovery codes
                </Button>
              </div>
            ) : null}
            {!disableMode ? (
              <Button variant="secondary" size="sm" onClick={() => setDisableMode(true)} disabled={pending !== null}>
                Disable 2FA
              </Button>
            ) : (
              <div className="space-y-3 rounded-lg border border-line-soft bg-ink-2 p-3">
                <Field label="Verification or recovery code" hint="Enter a current code, or a recovery code, to turn off 2FA.">
                  <Input
                    value={disableCode}
                    onChange={(event) => setDisableCode(secondFactorValue(event.target.value))}
                    autoComplete="one-time-code"
                    maxLength={40}
                    placeholder="123456 or ABCD-EFGH-JKLM-NPQR"
                    className="mono max-w-64"
                  />
                </Field>
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setDisableMode(false);
                      setDisableCode("");
                      setError(null);
                    }}
                    disabled={pending === "disable"}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => void disable()}
                    disabled={
                      pending === "disable" ||
                      !(/^\d{6}$/.test(disableCode) || disableCode.replace(/[^A-Z0-9]/g, "").length === 8)
                    }
                  >
                    {pending === "disable" ? <Loader2 className="size-3.5 animate-spin" /> : <X className="size-3.5" />}
                    Disable 2FA
                  </Button>
                </div>
              </div>
            )}
          </>
        ) : secret ? (
          <>
            {!scanned && qr ? (
              <div className="space-y-3 rounded-lg border border-line-soft bg-ink-2 p-4">
                <p className="text-[11px] font-medium uppercase tracking-wider text-accent">Step 1 — Scan the QR code</p>
                <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
                  <Image
                    src={qr}
                    alt="Scan this QR code with your authenticator app"
                    width={180}
                    height={180}
                    unoptimized
                    className="rounded-lg bg-white p-2"
                  />
                  <div className="text-xs leading-relaxed text-muted">
                    <p className="font-medium text-fg">Scan with Google Authenticator or Aegis</p>
                    <p className="mt-1">
                      Point your authenticator app at the QR code. The app will add an account and start showing
                      6-digit codes.
                    </p>
                    <p className="mt-2 text-[11px]">
                      Scanning happens inside your authenticator app, so this panel cannot detect the scan by itself.
                      After scanning, continue to Step 2 and enter the code shown in the app.
                    </p>
                    <Button variant="secondary" size="sm" className="mt-3" onClick={confirmScanned}>
                      I&apos;ve scanned the QR code
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/25 bg-accent/10 px-3 py-2 text-xs text-accent">
                <span>
                  {scanned ? "QR scanned — enter the code from your authenticator app." : "QR code ready."}
                </span>
                {qr && scanned ? (
                  <button
                    type="button"
                    className="text-[11px] text-accent underline"
                    onClick={() => setScanned(false)}
                  >
                    Show QR again
                  </button>
                ) : null}
              </div>
            )}
            <p className="text-[11px] font-medium uppercase tracking-wider text-accent">Step 2 — Verify the code</p>
            <Field
              label="Secret Key (enter in your 2FA app)"
              hint="Only needed if your camera cannot scan the QR code."
            >
              <div className="flex gap-2">
                <Input value={secret} readOnly aria-readonly="true" className="mono text-[12px]" />
                <Button variant="secondary" size="sm" onClick={() => void copySecret()} className="shrink-0">
                  {copied ? <Check className="size-3.5 text-accent" /> : <Copy className="size-3.5" />}
                  {copied ? "Copied" : "Copy"}
                </Button>
              </div>
            </Field>
            {uri ? (
              <p className="text-[11px] text-muted">
                Or open the setup link in an authenticator app:{" "}
                <a href={uri} className="text-accent hover:underline">
                  otpauth:// link
                </a>
              </p>
            ) : null}
            <Field label="6-digit Verification Code" hint="The panel confirms 2FA is active when this code verifies successfully.">
              <Input
                id="two-factor-code"
                value={code}
                onChange={(event) => setCode(otpValue(event.target.value))}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="123456"
                className="mono max-w-48"
              />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={() => void enable()}
                disabled={pending === "enable" || code.length !== 6}
              >
                {pending === "enable" ? <Loader2 className="size-4 animate-spin" /> : null}
                Verify & Enable
              </Button>
              <Button
                variant="ghost"
                onClick={() => void cancelSetup()}
                disabled={pending === "enable"}
              >
                Cancel
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-xs leading-relaxed text-muted">
              Start setup to generate a QR code and secret key. After adding the account to your authenticator app,
              enter a 6-digit code to verify and enable 2FA.
            </p>
            <Button onClick={() => void startSetup()} disabled={pending === "setup"}>
              {pending === "setup" ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
              Set Up 2FA
            </Button>
          </>
        )}
        {error ? (
          <p className="rounded-lg border border-danger/25 bg-danger/10 px-3 py-2 text-xs text-danger" role="alert">
            {error}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
