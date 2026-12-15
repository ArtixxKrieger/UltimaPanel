"use client";

import { Loader2, Save, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-shared";
import { saveWebhookAction, testWebhookAction } from "@/actions/settings-actions";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";

const initial: ActionResult = { ok: false };

export function WebhookForm({ currentUrl }: { currentUrl: string }) {
  const router = useRouter();
  const [state, formAction] = useActionState(saveWebhookAction, initial);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (!state.message) return;
    if (state.ok) {
      toast.success(state.message);
      router.refresh();
    } else {
      toast.error(state.message);
    }
  }, [state, router]);

  async function test() {
    setTesting(true);
    try {
      const result = await testWebhookAction();
      if (result.ok) toast.success(result.message);
      else toast.error(result.message ?? "Test failed.");
    } catch {
      toast.error("Could not reach the server. Try again.");
    } finally {
      setTesting(false);
    }
  }

  return (
    <form action={formAction} className="space-y-4">
      <Field label="Discord webhook URL" hint="Notifications fire for key generation, activations, and revocations.">
        <Input
          name="webhookUrl"
          defaultValue={currentUrl}
          placeholder="https://discord.com/api/webhooks/…"
          className="mono text-[12px]"
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <SubmitButton pendingText="Saving…">
          <Save className="size-4" />
          Save webhook
        </SubmitButton>
        <Button variant="secondary" onClick={test} disabled={testing || !currentUrl}>
          {testing ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          Send test
        </Button>
      </div>
    </form>
  );
}
