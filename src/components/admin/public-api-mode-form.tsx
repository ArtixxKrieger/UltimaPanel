"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-shared";
import { savePublicApiModeAction } from "@/actions/settings-actions";
import { Select } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";

const initial: ActionResult = { ok: false };

export function PublicApiModeForm({
  mode,
  envOverride,
}: {
  mode: "normal" | "shed";
  envOverride: boolean;
}) {
  const router = useRouter();
  const [state, formAction] = useActionState(savePublicApiModeAction, initial);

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
    <form action={formAction} className="space-y-3">
      {envOverride ? (
        <p className="rounded-lg border border-warning/25 bg-warning/10 px-3 py-2 text-xs leading-relaxed text-warning">
          PUBLIC_API_MODE is set in the environment, so the switch below is currently overridden.
        </p>
      ) : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="flex-1 text-xs font-medium text-muted" htmlFor="public-api-mode">
          Public API state
          <Select id="public-api-mode" name="mode" defaultValue={mode} className="mt-1.5">
            <option value="normal">Normal — serve validation requests</option>
            <option value="shed">Load shedding — reject public API requests</option>
          </Select>
        </label>
        <SubmitButton pendingText="Saving…">Save API mode</SubmitButton>
      </div>
      <p className="text-[11px] leading-relaxed text-muted">
        Load shedding returns fast <code className="mono">503 api_load_shedding</code> responses for public API routes,
        protects Neon from write/read floods, and leaves the admin panel and login available.
      </p>
    </form>
  );
}
