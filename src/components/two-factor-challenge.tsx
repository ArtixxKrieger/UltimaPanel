"use client";

import { Loader2, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { verifyTwoFactorLoginAction } from "@/actions/account-actions";
import { SignOutButton } from "@/components/sign-out-button";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";

export function TwoFactorChallenge({ email }: { email: string }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = code.replace(/[^A-Z0-9]/g, "");
    if (!/^\d{6}$/.test(code) && normalized.length !== 8) {
      setError("Enter a 6-digit authenticator code or an 8-character recovery code.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await verifyTwoFactorLoginAction({ code });
      if (!result.ok) {
        setError(result.message ?? "Verification failed.");
        return;
      }
      toast.success(result.message ?? "Verification successful.");
      router.replace("/admin");
      router.refresh();
    } catch {
      setError("Could not verify the code.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="auth-form-enter w-full max-w-sm">
      <span className="mx-auto grid size-11 place-items-center rounded-full border border-accent/25 bg-accent/10 text-accent">
        <ShieldCheck className="size-5" />
      </span>
      <h1 className="mt-4 text-center text-xl font-semibold tracking-tight text-fg">Two-factor authentication</h1>
      <p className="mt-1.5 text-center text-[13px] leading-relaxed text-muted">
        Enter the 6-digit code from your authenticator app for <span className="text-fg">{email}</span>.
      </p>
      <form onSubmit={submit} className="mt-6 space-y-4">
        <Field label="Verification or recovery code" hint="Enter the 6-digit authenticator code, or an 8-character recovery code if you lost your device.">
          <Input
            value={code}
            onChange={(event) =>
              setCode(event.target.value.replace(/[^A-Za-z0-9-]/g, "").toUpperCase().slice(0, 10))
            }
            autoComplete="one-time-code"
            autoFocus
            maxLength={10}
            placeholder="123456 or ABCD-EFGH"
            className="mono text-center text-lg tracking-[0.2em]"
          />
        </Field>
        {error ? (
          <p className="rounded-lg border border-danger/25 bg-danger/10 px-3 py-2 text-xs text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <Button
          type="submit"
          disabled={pending || !(/^\d{6}$/.test(code) || code.replace(/[^A-Z0-9]/g, "").length === 8)}
          className="w-full"
          size="lg"
        >
          {pending ? <Loader2 className="size-4 animate-spin" /> : null}
          {pending ? "Verifying…" : "Verify & continue"}
        </Button>
      </form>
      <div className="mt-5 flex items-center justify-between border-t border-line-soft pt-4 text-xs text-muted">
        <span>Not you?</span>
        <SignOutButton />
      </div>
    </div>
  );
}
