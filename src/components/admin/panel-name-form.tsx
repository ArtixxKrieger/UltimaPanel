"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-shared";
import { savePanelNameAction } from "@/actions/settings-actions";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";

const initial: ActionResult = { ok: false };

export function PanelNameForm({ panelName }: { panelName: string }) {
  const router = useRouter();
  const [state, formAction] = useActionState(savePanelNameAction, initial);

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
      <Input name="panelName" defaultValue={panelName} minLength={2} maxLength={60} required className="sm:max-w-sm" />
      <SubmitButton pendingText="Saving…">Save panel name</SubmitButton>
    </form>
  );
}
