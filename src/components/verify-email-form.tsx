"use client";

import { Loader2, MailCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { bindPanelSessionAction } from "@/actions/account-actions";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth/client";

export function VerifyEmailForm({ email }: { email: string }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState<"send" | "verify" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function sendCode() {
    setPending("send");
    setError(null);
    try {
      const result = await authClient.emailOtp.sendVerificationOtp({
        email,
        type: "email-verification",
      });
      if (result.error) {
        setError(result.error.message || "Could not send the verification code.");
        return;
      }
      setSent(true);
      toast.success("Verification code sent.");
    } catch {
      setError("Could not reach the auth service. Try again.");
    } finally {
      setPending(null);
    }
  }

  async function verify(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (code.length !== 6) {
      setError("Enter the 6-digit code from your email.");
      return;
    }
    setPending("verify");
    setError(null);
    try {
      const result = await authClient.emailOtp.verifyEmail({ email, otp: code });
      if (result.error) {
        setError(result.error.message || "Invalid or expired verification code.");
        return;
      }
      const access = await bindPanelSessionAction();
      if (!access.ok) {
        if (access.requiresEmailVerification) {
          setError(access.message ?? "Email verification is still required.");
          return;
        }
        await authClient.signOut();
        setError(access.message ?? "This account does not have panel access.");
        return;
      }
      router.replace(access.requiresTwoFactor ? "/auth/two-factor" : "/admin");
      router.refresh();
    } catch {
      setError("Could not verify the email. Try again.");
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="auth-form-enter w-full max-w-sm">
      <span className="mx-auto grid size-11 place-items-center rounded-full border border-accent/25 bg-accent/10 text-accent">
        <MailCheck className="size-5" />
      </span>
      <h1 className="mt-4 text-center text-xl font-semibold tracking-tight text-fg">Verify your email</h1>
      <p className="mt-1.5 text-center text-[13px] leading-relaxed text-muted">
        We need to confirm <span className="text-fg">{email}</span> before granting panel access.
      </p>

      <div className="mt-6 space-y-4">
        <Button
          type="button"
          variant="secondary"
          className="w-full"
          onClick={() => void sendCode()}
          disabled={pending !== null}
        >
          {pending === "send" ? <Loader2 className="size-4 animate-spin" /> : <MailCheck className="size-4" />}
          {sent ? "Resend verification code" : "Send verification code"}
        </Button>

        <form onSubmit={verify} className="space-y-4">
          <Field label="6-digit verification code" hint="Enter the code sent to your email.">
            <Input
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="123456"
              className="mono text-center text-lg tracking-[0.35em]"
            />
          </Field>
          {error ? (
            <p className="rounded-lg border border-danger/25 bg-danger/10 px-3 py-2 text-xs text-danger" role="alert">
              {error}
            </p>
          ) : null}
          <Button type="submit" disabled={pending !== null || code.length !== 6} className="w-full" size="lg">
            {pending === "verify" ? <Loader2 className="size-4 animate-spin" /> : null}
            {pending === "verify" ? "Verifying…" : "Verify email"}
          </Button>
        </form>
      </div>
    </div>
  );
}
