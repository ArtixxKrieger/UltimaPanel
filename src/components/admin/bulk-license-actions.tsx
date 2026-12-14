"use client";

import { CalendarPlus, RotateCcw, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { bulkLicenseCommand } from "@/actions/admin";
import { Button } from "@/components/ui/button";

export function BulkLicenseActions() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [days, setDays] = useState("30");

  function run(intent: "reset_hwid" | "extend" | "delete") {
    const prompts = {
      reset_hwid: "Reset the bound device for every license? All keys will bind to the next device that validates them.",
      extend: `Extend every active, expiring license by ${days} days? Lifetime keys will be unchanged.`,
      delete: "Permanently delete ALL licenses and activation history? This cannot be undone.",
    };
    if (!window.confirm(prompts[intent])) return;
    startTransition(async () => {
      const result = await bulkLicenseCommand({ intent, days: Number(days) });
      if (result.ok) {
        toast.success(result.message);
        router.refresh();
      } else {
        toast.error(result.message ?? "Bulk action failed.");
      }
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        aria-label="Days to extend all active licenses"
        className="h-9 w-20 rounded-lg border border-line bg-ink-2 px-2 text-xs text-fg"
        type="number"
        min={1}
        max={36500}
        value={days}
        onChange={(event) => setDays(event.target.value)}
      />
      <Button variant="secondary" size="sm" onClick={() => run("extend")} disabled={pending}>
        <CalendarPlus className="size-3.5" />
        Extend all
      </Button>
      <Button variant="secondary" size="sm" onClick={() => run("reset_hwid")} disabled={pending}>
        <RotateCcw className="size-3.5" />
        Reset all devices
      </Button>
      <Button variant="danger" size="sm" onClick={() => run("delete")} disabled={pending}>
        <Trash2 className="size-3.5" />
        Delete all keys
      </Button>
    </div>
  );
}
