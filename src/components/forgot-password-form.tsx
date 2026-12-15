"use client";

import { KeyRound, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth/client";

export function ForgotPasswordForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState<"send" | "reset" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function sendCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!email.trim()) return;
    setPending("send");
    setError(null);
    try {
      const result = await authClient.emailOtp.sendVerificationOtp({
        email: email.trim().toLowerCase(),
        type: "forget-password",
      });
      if (result.error) {
        setError(result.error.message || "Could not send a reset code.");
        return;
      }
      setSent(true);
      toast.success("Reset code sent. Check your email.");
    } catch {
      setError("Could not reach the auth service. Try again.");
    } finally {
      setPending(null);
    }
  }

  async function resetPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (code.length < 4) {
      setError("Enter the verification code from your email.");
      return;
    }
    if (password.length < 8) {
      setError("New password must be at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setError("New passwords do not match.");
      return;
    }
    setPending("reset");
    setError(null);
    try {
      const result = await authClient.emailOtp.resetPassword({
        email: email.trim().toLowerCase(),
        otp: code,
        password,
      });
      if (result.error) {
        setError(result.error.message || "Could not reset the password.");
        return;
      }
      toast.success("Password reset. Sign in with your new password.");
      router.replace("/auth/sign-in");
    } catch {
      setError("Could not reset the password. Try again.");
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="auth-form-enter w-full max-w-sm">
      <span className="mx-auto grid size-11 place-items-center rounded-full border border-accent/25 bg-accent/10 text-accent">
        <KeyRound className="size-5" />
      </span>
      <h1 className="mt-4 text-center text-xl font-semibold tracking-tight text-fg">Reset password</h1>
      <p className="mt-1.5 text-center text-[13px] leading-relaxed text-muted">
        We will email a verification code to confirm your identity.
      </p>

      {!sent ? (
        <form onSubmit={sendCode} className="mt-6 space-y-4">
          <Field label="Email">
            <Input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              placeholder="you@example.com"
            />
          </Field>
          {error ? (
            <p className="rounded-lg border border-danger/25 bg-danger/10 px-3 py-2 text-xs text-danger" role="alert">
              {error}
            </p>
          ) : null}
          <Button type="submit" className="w-full" size="lg" disabled={pending !== null}>
            {pending === "send" ? <Loader2 className="size-4 animate-spin" /> : null}
            {pending === "send" ? "Sending…" : "Send reset code"}
          </Button>
        </form>
      ) : (
        <form onSubmit={resetPassword} className="mt-6 space-y-4">
          <Field label="Email">
            <Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
          </Field>
          <Field label="Verification code" hint="Enter the code sent to your email.">
            <Input
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 10))}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={10}
              placeholder="Enter code"
              className="mono text-center text-lg tracking-[0.35em]"
              required
            />
          </Field>
          <Field label="New password" hint="At least 8 characters.">
            <Input
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              minLength={8}
              required
            />
          </Field>
          <Field label="Confirm new password">
            <Input
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              minLength={8}
              required
            />
          </Field>
          {error ? (
            <p className="rounded-lg border border-danger/25 bg-danger/10 px-3 py-2 text-xs text-danger" role="alert">
              {error}
            </p>
          ) : null}
          <Button type="submit" className="w-full" size="lg" disabled={pending !== null}>
            {pending === "reset" ? <Loader2 className="size-4 animate-spin" /> : null}
            {pending === "reset" ? "Resetting…" : "Reset password"}
          </Button>
        </form>
      )}

      <p className="mt-5 text-center text-xs text-muted">
        <Link href="/auth/sign-in" className="text-accent hover:underline">
          ← Back to sign in
        </Link>
      </p>
    </div>
  );
}
