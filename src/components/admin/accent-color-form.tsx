"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-shared";
import { saveAccentColorAction } from "@/actions/settings-actions";
import { ACCENT_PRESETS, accentTokens } from "@/lib/accent";
import { SubmitButton } from "@/components/ui/submit-button";

const initial: ActionResult = { ok: false };

export function AccentColorForm({ accentColor }: { accentColor: string }) {
  const router = useRouter();
  const [state, formAction] = useActionState(saveAccentColorAction, initial);
  const [color, setColor] = useState(accentColor);
  const tokens = accentTokens(color);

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
    <form action={formAction} className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="color"
          name="accentColor"
          value={color}
          onChange={(event) => setColor(event.target.value)}
          className="h-10 w-14 cursor-pointer rounded-lg border border-line bg-ink-2 p-1"
          aria-label="Accent color"
        />
        <span className="mono text-xs text-muted">{color.toLowerCase()}</span>
        <SubmitButton pendingText="Saving…">Save accent color</SubmitButton>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {ACCENT_PRESETS.map((preset) => (
          <button
            key={preset.value}
            type="button"
            onClick={() => setColor(preset.value)}
            aria-label={`Use ${preset.name}`}
            title={preset.name}
            className={`size-7 rounded-full border-2 transition-transform hover:scale-110 ${
              color.toLowerCase() === preset.value ? "border-fg" : "border-transparent"
            }`}
            style={{ backgroundColor: preset.value }}
          />
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line-soft bg-ink-2 p-3">
        <span
          className="rounded-lg px-3 py-2 text-xs font-semibold"
          style={{ backgroundColor: tokens.accent, color: tokens.accentInk }}
        >
          Accent preview
        </span>
        <span
          className="rounded-full px-3 py-1 text-xs font-medium"
          style={{ backgroundColor: `${tokens.accent}22`, color: tokens.accent }}
        >
          Active badge
        </span>
        <span className="size-2 rounded-full" style={{ backgroundColor: tokens.accent }} />
        <span className="text-[11px] text-muted">
          Used on buttons, active navigation, charts, focus rings, and highlights.
        </span>
      </div>
    </form>
  );
}
