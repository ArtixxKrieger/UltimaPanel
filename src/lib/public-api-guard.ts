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

type WorkspaceBreaker = { windowStartedAt: number; count: number };

const workspaceBreakers = new Map<string, WorkspaceBreaker>();
const MAX_WORKSPACE_BREAKERS = 2_048;
const BREAKER_WINDOW_MS = 10_000;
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

function workspaceBreakerLimit(): number {
  const configured = Number(process.env.PUBLIC_API_WORKSPACE_BREAKER_PER_10S ?? 0);
  if (Number.isFinite(configured) && configured > 0) return Math.floor(configured);
  return Math.max(50, Math.floor(breakerLimit() / 4));
}

function pruneWorkspaceBreakers(now: number) {
  if (workspaceBreakers.size <= MAX_WORKSPACE_BREAKERS) return;
  for (const [workspaceId, entry] of workspaceBreakers) {
    if (now - entry.windowStartedAt >= BREAKER_WINDOW_MS) workspaceBreakers.delete(workspaceId);
    if (workspaceBreakers.size <= MAX_WORKSPACE_BREAKERS / 2) break;
  }
  while (workspaceBreakers.size > MAX_WORKSPACE_BREAKERS) {
    const oldest = workspaceBreakers.keys().next().value;
    if (oldest === undefined) break;
    workspaceBreakers.delete(oldest);
  }
}

/**
 * Cheap load-shedding check for public API handlers. It runs before database
 * work: an optional env override or the cached owner switch pauses the API,
 * each workspace has its own burst budget, and a higher per-instance ceiling
 * bounds total traffic across workspaces.
 */
export async function publicApiShouldShed(workspaceId: string): Promise<boolean> {
  if (publicApiEnvShed()) {
    logShed("env", workspaceId);
    return true;
  }

  const now = Date.now();
  let workspaceBreaker = workspaceBreakers.get(workspaceId);
  if (!workspaceBreaker || now - workspaceBreaker.windowStartedAt >= BREAKER_WINDOW_MS) {
    workspaceBreaker = { windowStartedAt: now, count: 0 };
    workspaceBreakers.set(workspaceId, workspaceBreaker);
    pruneWorkspaceBreakers(now);
  }
  workspaceBreaker.count += 1;
  if (workspaceBreaker.count > workspaceBreakerLimit()) {
    logShed("workspace-breaker", workspaceId);
    return true;
  }

  if (now - breakerWindowStartedAt >= BREAKER_WINDOW_MS) {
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
