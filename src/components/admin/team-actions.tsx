"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-shared";
import {
  adjustAdminCreditsAction,
  createAdminAction,
  removePanelUserAction,
} from "@/actions/team-actions";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field, Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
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
      <Input
        name="credits"
        type="number"
        min={0}
        max={1_000_000}
        defaultValue={0}
        aria-label="Starting credits"
        title="Starting credits"
        className="sm:max-w-40"
      />
      <SubmitButton pendingText="Adding…">Add admin</SubmitButton>
    </form>
  );
}

export function AdminCreditsDialog({ id, name, balance }: { id: string; name: string; balance: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, formAction] = useActionState(adjustAdminCreditsAction, initial);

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
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        {balance} credits
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Adjust admin credits"
        description={`Set a credit adjustment for ${name}. Positive values add credits; negative values remove them.`}
      >
        <form action={formAction} className="space-y-4">
          <input type="hidden" name="adminId" value={id} />
          <Field label="Adjustment" hint="Whole number from -100,000 to 100,000, except zero.">
            <Input name="amount" type="number" min={-100_000} max={100_000} required />
          </Field>
          <Field label="Reason">
            <Input name="reason" maxLength={200} placeholder="Manual credit adjustment" />
          </Field>
          <div className="flex justify-end gap-2 border-t border-line-soft pt-4">
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <SubmitButton pendingText="Saving…">Update balance</SubmitButton>
          </div>
        </form>
      </Modal>
    </>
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
        title={kind === "admin" ? "Remove admin access?" : "Disable reseller access?"}
        description={
          kind === "admin"
            ? `Remove panel access for ${label}?`
            : `Disable ${label} and remove their panel access? Keys they issued remain attributed to them.`
        }
        confirmLabel="Remove access"
        pendingLabel="Removing…"
        pending={pending}
        danger
      />
    </>
  );
}
