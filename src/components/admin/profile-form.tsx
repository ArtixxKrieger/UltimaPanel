"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth/client";

export function ProfileForm({ name, email }: { name: string; email: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function save(formData: FormData) {
    const name = String(formData.get("name") ?? "")
      .replace(/[\u0000-\u001F\u007F]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
    if (name.length < 2) {
      toast.error("Username must be at least 2 characters.");
      return;
    }
    setPending(true);
    try {
      const result = await authClient.updateUser({ name });
      if (result.error) {
        toast.error(result.error.message ?? "Could not update your username.");
        return;
      }
      toast.success("Profile updated.");
      router.refresh();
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
