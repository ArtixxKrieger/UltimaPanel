"use client";

import { Check, Copy, Loader2, ShieldCheck, X } from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import {
  beginTwoFactorSetupAction,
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

export function TwoFactorSetup({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [isEnabled, setIsEnabled] = useState(enabled);
  const [secret, setSecret] = useState<string | null>(null);
  const [uri, setUri] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [disableMode, setDisableMode] = useState(false);
  const [disableCode, setDisableCode] = useState("");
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
      setCode("");
      toast.success(result.message ?? "Two-factor authentication enabled.");
      router.refresh();
    } catch {
      setError("Could not enable 2FA.");
    } finally {
      setPending(null);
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
      toast.success(result.message ?? "Two-factor authentication disabled.");
      router.refresh();
    } catch {
      setError("Could not disable 2FA.");
    } finally {
      setPending(null);
    }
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
            {!disableMode ? (
              <Button variant="secondary" size="sm" onClick={() => setDisableMode(true)} disabled={pending !== null}>
                Disable 2FA
              </Button>
            ) : (
              <div className="space-y-3 rounded-lg border border-line-soft bg-ink-2 p-3">
                <Field label="6-digit Verification Code" hint="Enter a current code to turn off 2FA.">
                  <Input
                    value={disableCode}
                    onChange={(event) => setDisableCode(otpValue(event.target.value))}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="123456"
                    className="mono max-w-48"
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
                    disabled={pending === "disable" || disableCode.length !== 6}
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
            {qr ? (
              <div className="flex flex-col items-center gap-2 rounded-lg border border-line-soft bg-ink-2 p-4 sm:flex-row sm:items-start">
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
                    Point your authenticator app at the QR code. If your camera is unavailable, paste the secret
                    key below instead.
                  </p>
                </div>
              </div>
            ) : null}
            <Field
              label="Secret Key (enter in your 2FA app)"
              hint="In Google Authenticator or Aegis, add an account manually and paste this secret."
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
            <Field label="6-digit Verification Code">
              <Input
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
                onClick={() => {
                  setSecret(null);
                  setUri(null);
                  setQr(null);
                  setCode("");
                  setError(null);
                }}
                disabled={pending === "enable"}
              >
                Cancel
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-xs leading-relaxed text-muted">
              Generate a secret key, add it to your authenticator app, then verify a 6-digit code to enable 2FA.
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
