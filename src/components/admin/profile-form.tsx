"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth/client";

export function ProfileForm({ name, email }: { name: string; email: string }) {
  const [pending, setPending] = useState(false);

  async function save(formData: FormData) {
    setPending(true);
    try {
      const result = await authClient.updateUser({ name: String(formData.get("name") ?? "").trim() });
      if (result.error) {
        toast.error(result.error.message ?? "Could not update your username.");
        return;
      }
      toast.success("Profile updated.");
    } catch {
      toast.error("Could not update your username.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form action={save} className="space-y-4">
      <Field label="Username">
        <Input name="name" defaultValue={name} minLength={2} maxLength={80} required />
      </Field>
      <Field label="Email" hint="Email changes are not available from this panel.">
        <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-ink-2/70 px-3 py-2 text-sm text-fg/80">
          <span className="break-all">{email}</span>
          <span className="shrink-0 rounded border border-line px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted">
            Read-only
          </span>
        </div>
      </Field>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save profile"}
        </Button>
      </div>
    </form>
  );
}
