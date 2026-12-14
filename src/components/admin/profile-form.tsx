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
      toast.success("Username updated.");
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
      <Field label="Email" hint="Email changes are managed by Neon Auth and are not available here.">
        <Input value={email} readOnly aria-readonly="true" />
      </Field>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save profile"}
        </Button>
      </div>
    </form>
  );
}
