import { and, eq } from "drizzle-orm";
import { unstable_cache } from "next/cache";
import { dbRead } from "@/lib/db";
import { appSettings } from "@/lib/db/schema";
import { workspaceSettingsTag } from "@/lib/workspace-settings";

export type PublicApiMode = "normal" | "shed";

export const PUBLIC_API_MODE_KEY = "public_api_mode";
export const PUBLIC_API_RETRY_AFTER_SECONDS = 30;

export function publicApiModeTag(workspaceId: string) {
  return `public-api-mode:${workspaceId}`;
}

export function publicApiEnvShed(): boolean {
  const value = process.env.PUBLIC_API_MODE?.trim().toLowerCase();
  return value === "shed" || value === "paused" || value === "maintenance" || value === "off";
}

export async function getPublicApiMode(workspaceId: string): Promise<PublicApiMode> {
  if (publicApiEnvShed()) return "shed";

  const load = unstable_cache(
    async () => {
      const setting = await dbRead.query.appSettings.findFirst({
        where: and(eq(appSettings.workspaceId, workspaceId), eq(appSettings.key, PUBLIC_API_MODE_KEY)),
        columns: { value: true },
      });
      return setting?.value === "shed" ? "shed" : "normal";
    },
    [`public-api-mode:${workspaceId}`],
    {
      revalidate: 15,
      tags: [workspaceSettingsTag(workspaceId), publicApiModeTag(workspaceId)],
    },
  );
  return load();
}

let breakerWindowStartedAt = 0;
let breakerCount = 0;
let lastShedLogAt = 0;

function logShed(reason: string, workspaceId: string) {
  const now = Date.now();
  if (now - lastShedLogAt < 60_000) return;
  lastShedLogAt = now;
  console.warn("[public-api] load shedding active", { reason, workspaceId });
}

function breakerLimit(): number {
  const configured = Number(process.env.PUBLIC_API_BREAKER_PER_10S ?? 800);
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 800;
}

/**
 * Cheap global load-shedding check for public API handlers. It runs before
 * database work: an optional env override or the cached owner switch pauses
 * the API, and a per-instance request-rate breaker sheds bursts automatically.
 */
export async function publicApiShouldShed(workspaceId: string): Promise<boolean> {
  if (publicApiEnvShed()) {
    logShed("env", workspaceId);
    return true;
  }

  const now = Date.now();
  if (now - breakerWindowStartedAt >= 10_000) {
    breakerWindowStartedAt = now;
    breakerCount = 0;
  }
  breakerCount += 1;
  if (breakerCount > breakerLimit()) {
    logShed("breaker", workspaceId);
    return true;
  }

  if ((await getPublicApiMode(workspaceId)) === "shed") {
    logShed("owner-switch", workspaceId);
    return true;
  }
  return false;
}
