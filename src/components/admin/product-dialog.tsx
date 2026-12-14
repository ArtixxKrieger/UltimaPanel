"use client";

import { Boxes, Loader2, Pencil, Plus } from "lucide-react";
import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { toggleProductAction, upsertProductAction, type ActionResult } from "@/actions/admin";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { SubmitButton } from "@/components/ui/submit-button";

const initial: ActionResult = { ok: false };

export type ProductRecord = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  defaultDurationDays: number;
  keyPriceCredits: number;
  hwidLock: boolean;
  active: boolean;
};

export function ProductDialog({ product }: { product?: ProductRecord }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, formAction] = useActionState(upsertProductAction, initial);
  const editing = Boolean(product);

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
      {editing ? (
        <Button variant="ghost" size="icon" onClick={() => setOpen(true)} aria-label={`Edit ${product?.name}`}>
          <Pencil className="size-4" />
        </Button>
      ) : (
        <Button onClick={() => setOpen(true)}>
          <Plus className="size-4" />
          New product
        </Button>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? "Edit product" : "New product"}
        description="Products group keys and define the default HWID policy."
      >
        <form action={formAction} className="space-y-4">
          {product ? <input type="hidden" name="id" value={product.id} /> : null}

          <Field label="Name">
            <Input name="name" defaultValue={product?.name} placeholder="Pro Suite" required minLength={2} />
          </Field>

          <Field label="Slug" hint="Used in API responses. Auto-generated from the name if empty.">
            <Input name="slug" defaultValue={product?.slug} placeholder="pro-suite" className="mono" />
          </Field>

          <Field label="Description">
            <Textarea name="description" defaultValue={product?.description ?? ""} rows={2} placeholder="Optional" />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Default duration (days)" hint="0 = lifetime.">
              <Input
                name="defaultDurationDays"
                type="number"
                min={0}
                max={36500}
                defaultValue={product?.defaultDurationDays ?? 30}
                required
              />
            </Field>
            <Field label="Price (credits)" hint="Reseller cost for each generated key.">
              <Input
                name="keyPriceCredits"
                type="number"
                min={0}
                max={1_000_000}
                defaultValue={product?.keyPriceCredits ?? 0}
                required
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2 pt-6">
              <label className="flex items-center gap-2 text-xs text-fg">
                <input
                  type="checkbox"
                  name="hwidLock"
                  defaultChecked={product?.hwidLock ?? true}
                  className="size-3.5 accent-[#c8f75a]"
                />
                Lock keys to a device
              </label>
              <label className="flex items-center gap-2 text-xs text-fg">
                <input
                  type="checkbox"
                  name="active"
                  defaultChecked={product?.active ?? true}
                  className="size-3.5 accent-[#c8f75a]"
                />
                Active
              </label>
            </div>
          </div>

          {state.ok ? (
            <p className="rounded-lg border border-accent/25 bg-accent/10 px-3 py-2 text-xs text-accent">
              {state.message}
            </p>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-line-soft pt-4">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {state.ok ? "Close" : "Cancel"}
            </Button>
            <SubmitButton pendingText="Saving…">
              <Boxes className="size-4" />
              {editing ? "Save product" : "Create product"}
            </SubmitButton>
          </div>
        </form>
      </Modal>
    </>
  );
}

export function ProductStateToggle({ id, active }: { id: string; active: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function toggle() {
    setPending(true);
    const result = await toggleProductAction(id, !active);
    setPending(false);
    if (result.ok) {
      toast.success(result.message);
      router.refresh();
    } else {
      toast.error(result.message ?? "Could not update product.");
    }
  }

  return (
    <Button variant="secondary" size="sm" onClick={toggle} disabled={pending}>
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}
      {active ? "Disable" : "Enable"}
    </Button>
  );
}
