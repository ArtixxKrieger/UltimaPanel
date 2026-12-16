"use client";

import { Loader2, Plus, Store, Wallet } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-shared";
import {
  createResellerAction,
  toggleResellerAction,
  topupResellerAction,
} from "@/actions/team-actions";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { SubmitButton } from "@/components/ui/submit-button";

const initial: ActionResult = { ok: false };

export function NewResellerDialog({ canAssignCredits }: { canAssignCredits: boolean }) {
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);

  return (
    <>
      <Button
        onClick={() => {
          setSession((value) => value + 1);
          setOpen(true);
        }}
      >
        <Plus className="size-4" />
        New reseller
      </Button>
      <NewResellerSession
        key={session}
        open={open}
        onClose={() => setOpen(false)}
        canAssignCredits={canAssignCredits}
      />
    </>
  );
}

function NewResellerSession({
  open,
  onClose,
  canAssignCredits,
}: {
  open: boolean;
  onClose: () => void;
  canAssignCredits: boolean;
}) {
  const router = useRouter();
  const [state, formAction] = useActionState(createResellerAction, initial);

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
    <Modal
      open={open}
      onClose={onClose}
      title={state.ok ? "Reseller created" : "New reseller"}
      description="They sign in with this email and manage their own keys in the panel."
    >
      {state.ok ? (
        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-muted">
            Share the panel sign-in link and this email address with the reseller. They do not need an API key.
          </p>
          <div className="flex justify-end">
            <Button onClick={onClose}>Done</Button>
          </div>
        </div>
      ) : (
        <form action={formAction} className="space-y-4">
          <Field label="Business name">
            <Input name="name" placeholder="Acme Keys" required minLength={2} />
          </Field>
          <Field label="Contact email">
            <Input name="email" type="email" placeholder="sales@acme.test" required />
          </Field>
          {canAssignCredits ? (
            <Field label="Starting credits" hint="Credits are charged when this reseller generates keys.">
              <Input name="credits" type="number" min={0} max={1000000} defaultValue={0} />
            </Field>
          ) : (
            <p className="rounded-lg border border-line-soft bg-ink-2 px-3 py-2 text-xs text-muted">
              The reseller starts with 0 credits. Only the owner can assign or adjust reseller credits.
            </p>
          )}
          <div className="flex justify-end gap-2 border-t border-line-soft pt-4">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <SubmitButton pendingText="Creating…">
              <Store className="size-4" />
              Create reseller
            </SubmitButton>
          </div>
        </form>
      )}
    </Modal>
  );
}

export function ResellerRowActions({
  id,
  name,
  active,
  credits,
  canManageCredits,
}: {
  id: string;
  name: string;
  active: boolean;
  credits: number;
  canManageCredits: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [state, formAction] = useActionState(topupResellerAction, initial);

  useEffect(() => {
    if (!state.message) return;
    if (state.ok) {
      toast.success(state.message);
      router.refresh();
    } else {
      toast.error(state.message);
    }
  }, [state, router]);

  async function toggle() {
    setBusy(true);
    const result = await toggleResellerAction(id, !active);
    setBusy(false);
    if (result.ok) {
      toast.success(result.message);
      router.refresh();
    } else {
      toast.error(result.message ?? "Could not update reseller.");
    }
  }

  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        Manage
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={name} description={`Balance: ${credits} credits`}>
        <div className="space-y-5">
          {canManageCredits ? (
            <form action={formAction} className="space-y-3">
              <input type="hidden" name="resellerId" value={id} />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Adjust credits" hint="Negative removes credits.">
                  <Input name="amount" type="number" defaultValue={50} required />
                </Field>
                <Field label="Reason">
                  <Input name="reason" placeholder="Bank transfer" />
                </Field>
              </div>
              <SubmitButton variant="secondary" pendingText="Updating…">
                <Wallet className="size-4" />
                Apply adjustment
              </SubmitButton>
            </form>
          ) : (
            <p className="rounded-lg border border-line-soft bg-ink-2 px-3 py-2 text-xs text-muted">
              Only the owner can adjust reseller credits.
            </p>
          )}

          <div className="border-t border-line-soft pt-4">
            <Button variant={active ? "danger" : "success"} size="sm" onClick={toggle} disabled={busy}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {active ? "Disable reseller" : "Enable reseller"}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
