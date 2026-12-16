"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { unstable_isUnrecognizedActionError, useRouter } from "next/navigation";
import { useState } from "react";
import { bindPanelSessionAction } from "@/actions/account-actions";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { isAuthApiError } from "@neon/auth/next";
import { authClient } from "@/lib/auth/client";

export function AuthForm({ mode }: { mode: "sign-in" | "sign-up" }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [transitioning, setTransitioning] = useState(false);
  const isSignUp = mode === "sign-up";

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim().slice(0, 320);
    const password = String(form.get("password") ?? "");
    const name = String(form.get("name") ?? "")
      .replace(/[\u0000-\u001F\u007F]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);

    try {
      const result = isSignUp
        ? await authClient.signUp.email({ email, password, name: name || email.split("@")[0] })
        : await authClient.signIn.email({ email, password });

      if (result.error) {
        setError(result.error.message || "Invalid email or password.");
        return;
      }
      const access = await bindPanelSessionAction();
      if (!access.ok) {
        if (access.requiresEmailVerification) {
          router.replace("/auth/verify-email");
          return;
        }
        await authClient.signOut();
        setError(access.message ?? "This account does not have panel access.");
        return;
      }
      setTransitioning(true);
      router.replace(access.requiresTwoFactor ? "/auth/two-factor" : "/admin");
    } catch (error) {
      if (unstable_isUnrecognizedActionError(error)) {
        // The tab was opened from a previous deployment; reload to get matching server actions.
        window.location.reload();
        return;
      }
      if (isAuthApiError(error)) {
        setError(error.message || "Invalid email or password.");
        return;
      }
      setError("Unable to reach the auth service. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <div className="auth-form-enter w-full max-w-sm">
        <div className="mb-7">
          <h1 className="text-xl font-semibold tracking-tight text-fg">
            {isSignUp ? "Create your account" : "Welcome back"}
          </h1>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
            {isSignUp
              ? "Create your own owner workspace, or use an invited email to join an existing workspace."
              : "Sign in to manage applications, keys, and reseller accounts."}
          </p>
        </div>

        <form onSubmit={onSubmit} className="space-y-4">
          {isSignUp ? (
            <div>
              <Label htmlFor="name">Name</Label>
              <Input id="name" name="name" autoComplete="name" placeholder="Ada Lovelace" />
            </div>
          ) : null}
          <div>
            <Label htmlFor="email">Email</Label>
            <Input id="email" name="email" type="email" autoComplete="email" required placeholder="you@example.com" />
          </div>
          <div>
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete={isSignUp ? "new-password" : "current-password"}
              required
              minLength={8}
              placeholder="At least 8 characters"
            />
          </div>

          {error ? (
            <p className="rounded-lg border border-danger/25 bg-danger/10 px-3 py-2 text-xs text-danger" role="alert">
              {error}
            </p>
          ) : null}

          <Button type="submit" disabled={pending} className="w-full" size="lg">
            {pending ? <Loader2 className="size-4 animate-spin" /> : null}
            {pending ? "Please wait…" : isSignUp ? "Create account" : "Sign in"}
          </Button>
        </form>

        {!isSignUp ? (
          <p className="mt-4 text-center text-xs">
            <Link href="/auth/forgot-password" className="text-muted hover:text-fg hover:underline">
              Forgot password?
            </Link>
          </p>
        ) : null}
        <p className="mt-5 text-center text-xs text-muted">
          {isSignUp ? "Already have an account? " : "New here? "}
          <Link
            href={isSignUp ? "/auth/sign-in" : "/auth/sign-up"}
            className="font-medium text-accent hover:underline"
          >
            {isSignUp ? "Sign in" : "Create an account"}
          </Link>
        </p>
        <p className="mt-2 text-center text-xs text-muted">
          <Link href="/" className="hover:text-fg">
            ← Back to home
          </Link>
        </p>
      </div>
      {transitioning ? (
        <div className="auth-splash fixed inset-0 z-[100] grid place-items-center px-6" role="status" aria-live="polite">
          <div className="auth-splash-grid absolute inset-0" aria-hidden="true" />
          <div className="auth-splash-content relative flex flex-col items-center text-center">
            <div className="auth-splash-mark grid size-16 place-items-center rounded-2xl border border-accent/30 bg-accent/10">
              <Logo compact />
            </div>
            <p className="mt-7 text-[11px] font-semibold uppercase tracking-[0.2em] text-accent">Ultima Panel</p>
            <p className="mt-2 text-xl font-semibold tracking-tight text-fg">
              {isSignUp ? "Setting up your workspace" : "Welcome back"}
            </p>
            <p className="mt-1 text-sm text-muted">Opening your console…</p>
            <div className="auth-splash-progress mt-7 h-1 w-40 overflow-hidden rounded-full bg-panel-2">
              <span className="block h-full w-full origin-left rounded-full bg-accent" />
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
