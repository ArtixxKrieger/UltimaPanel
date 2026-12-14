"use client";

import { Copy, KeyRound, Loader2, Plus, Store, Wallet } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  createResellerAction,
  rotateResellerKeyAction,
  toggleResellerAction,
  topupResellerAction,
  type ActionResult,
} from "@/actions/admin";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { SubmitButton } from "@/components/ui/submit-button";

const initial: ActionResult = { ok: false };

export function NewResellerDialog() {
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
      <NewResellerSession key={session} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function NewResellerSession({ open, onClose }: { open: boolean; onClose: () => void }) {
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
      title={state.ok && state.secret ? "Reseller created" : "New reseller"}
      description="Resellers buy credits and mint keys through the API."
    >
      {state.ok && state.secret ? (
        <div className="space-y-4">
          <p className="text-xs text-muted">Copy this API key now. It will not be shown again.</p>
          <div className="flex items-center gap-2 rounded-lg border border-line bg-ink-2 px-3 py-2">
            <code className="mono flex-1 break-all text-[12px] text-fg">{state.secret}</code>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                void navigator.clipboard.writeText(state.secret ?? "");
                toast.success("API key copied.");
              }}
            >
              <Copy className="size-3.5" />
              Copy
            </Button>
          </div>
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
          <Field label="Starting credits" hint="Keys are charged using the selected product's price.">
            <Input name="credits" type="number" min={0} max={1000000} defaultValue={0} />
          </Field>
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
}: {
  id: string;
  name: string;
  active: boolean;
  credits: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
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

  async function rotate() {
    if (!window.confirm(`Rotate the API key for ${name}? The old key stops working immediately.`)) return;
    setBusy("rotate");
    const result = await rotateResellerKeyAction(id);
    setBusy(null);
    if (result.ok) setSecret(result.secret ?? null);
    else toast.error(result.message ?? "Could not rotate key.");
  }

  async function toggle() {
    setBusy("toggle");
    const result = await toggleResellerAction(id, !active);
    setBusy(null);
    if (result.ok) {
      toast.success(result.message);
      router.refresh();
    } else {
      toast.error(result.message ?? "Could not update reseller.");
    }
  }

  function close() {
    setOpen(false);
    setSecret(null);
  }

  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        Manage
      </Button>
      <Modal open={open} onClose={close} title={name} description={`Balance: ${credits} credits`}>
        <div className="space-y-5">
          <form action={formAction} className="space-y-3">
            <input type="hidden" name="resellerId" value={id} />
            <div className="grid grid-cols-2 gap-3">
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

          {secret ? (
            <div className="rounded-lg border border-accent/30 bg-accent/5 p-3">
              <p className="text-[11px] text-accent">New API key — copy it now</p>
              <div className="mt-2 flex items-center gap-2">
                <code className="mono flex-1 break-all text-[11px] text-fg">{secret}</code>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard.writeText(secret);
                    toast.success("Copied.");
                  }}
                >
                  <Copy className="size-3.5" />
                </Button>
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2 border-t border-line-soft pt-4">
            <Button variant="secondary" size="sm" onClick={rotate} disabled={Boolean(busy)}>
              {busy === "rotate" ? <Loader2 className="size-3.5 animate-spin" /> : <KeyRound className="size-3.5" />}
              Rotate API key
            </Button>
            <Button variant="secondary" size="sm" onClick={toggle} disabled={Boolean(busy)}>
              {busy === "toggle" ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {active ? "Disable reseller" : "Enable reseller"}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
