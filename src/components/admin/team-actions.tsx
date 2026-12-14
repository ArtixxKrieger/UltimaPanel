"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { createAdminAction, removePanelUserAction, type ActionResult } from "@/actions/admin";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";

const initial: ActionResult = { ok: false };

export function AdminInviteForm() {
  const router = useRouter();
  const [state, formAction] = useActionState(createAdminAction, initial);

  useEffect(() => {
    if (!state.message) return;
    if (state.ok) {
      toast.success(state.message);
      router.refresh();
    } else {
      toast.error(state.message);
    }
  }, [state, router]);

  return (
    <form action={formAction} className="flex flex-col gap-2 sm:flex-row">
      <Input name="email" type="email" placeholder="admin@example.com" required className="sm:max-w-sm" />
      <SubmitButton pendingText="Adding…">Add admin</SubmitButton>
    </form>
  );
}

export function RemovePanelUserButton({
  id,
  kind,
  label,
}: {
  id: string;
  kind: "admin" | "reseller";
  label: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirmOpen, setConfirmOpen] = useState(false);

  function remove() {
    startTransition(async () => {
      const result = await removePanelUserAction({ id, kind });
      if (result.ok) {
        setConfirmOpen(false);
        toast.success(result.message);
        router.refresh();
      } else {
        toast.error(result.message ?? "Could not remove access.");
      }
    });
  }

  return (
    <>
      <Button variant="danger" size="sm" onClick={() => setConfirmOpen(true)} disabled={pending}>
        Remove
      </Button>
      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={remove}
        title={kind === "admin" ? "Remove admin access?" : "Delete reseller?"}
        description={
          kind === "admin"
            ? `Remove panel access for ${label}?`
            : `Delete reseller ${label} and remove its panel access?`
        }
        confirmLabel="Remove access"
        pendingLabel="Removing…"
        pending={pending}
        danger
      />
    </>
  );
}
