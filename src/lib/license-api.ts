import { NextResponse } from "next/server";
import { z } from "zod";
import { dbRead } from "@/lib/db";
import { workspaces } from "@/lib/db/schema";
import { fastRateLimit } from "@/lib/rate-limit";
import { ipFromHeaders } from "@/lib/utils";
import { normalizeIpAddress } from "@/lib/ip";
import { eq } from "drizzle-orm";
import { PUBLIC_API_RETRY_AFTER_SECONDS, publicApiEnvShed } from "@/lib/public-api-guard";

export const LICENSE_API_CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, x-ultima-timestamp, x-ultima-nonce, x-ultima-signature",
};

export function optionsResponse() {
  return new NextResponse(null, { status: 204, headers: LICENSE_API_CORS });
}

type WorkspaceCacheEntry = { id: string | null; expiresAt: number };
const workspacePublicIdCache = new Map<string, WorkspaceCacheEntry>();
const WORKSPACE_PUBLIC_ID_CACHE_LIMIT = 2048;
const WORKSPACE_POSITIVE_TTL_MS = 5 * 60_000;
const WORKSPACE_NEGATIVE_TTL_MS = 30_000;

function setWorkspaceCache(publicId: string, id: string | null) {
  workspacePublicIdCache.set(publicId, {
    id,
    expiresAt: Date.now() + (id ? WORKSPACE_POSITIVE_TTL_MS : WORKSPACE_NEGATIVE_TTL_MS),
  });
  if (workspacePublicIdCache.size > WORKSPACE_PUBLIC_ID_CACHE_LIMIT) {
    const now = Date.now();
    for (const [key, entry] of workspacePublicIdCache) {
      if (entry.expiresAt <= now) workspacePublicIdCache.delete(key);
      if (workspacePublicIdCache.size <= WORKSPACE_PUBLIC_ID_CACHE_LIMIT / 2) break;
    }
    while (workspacePublicIdCache.size > WORKSPACE_PUBLIC_ID_CACHE_LIMIT) {
      const oldest = workspacePublicIdCache.keys().next().value;
      if (oldest === undefined) break;
      workspacePublicIdCache.delete(oldest);
    }
  }
}

export async function findWorkspaceByPublicId(publicId: string) {
  if (!z.string().uuid().safeParse(publicId).success) return null;
  const now = Date.now();
  const cached = workspacePublicIdCache.get(publicId);
  if (cached && cached.expiresAt > now) return cached.id ? { id: cached.id } : null;

  const workspace = await dbRead.query.workspaces.findFirst({
    where: eq(workspaces.publicId, publicId),
    columns: { id: true },
  });
  setWorkspaceCache(publicId, workspace?.id ?? null);
  return workspace ?? null;
}

export async function enforcePublicApiRateLimit(
  request: Request,
  scope: string,
  limit = 120,
  windowSeconds = 60,
): Promise<NextResponse | null> {
  if (publicApiEnvShed()) return apiLoadSheddingResponse();
  const ip = normalizeIpAddress(ipFromHeaders(request.headers)) ?? "unknown";
  const result = await fastRateLimit(`public:${scope}:${ip}`, limit, windowSeconds);
  if (result.allowed) return null;
  return NextResponse.json(
    { valid: false, code: "rate_limited", message: "Too many requests. Slow down." },
    {
      status: 429,
      headers: {
        ...LICENSE_API_CORS,
        "retry-after": String(windowSeconds),
        "cache-control": "no-store",
      },
    },
  );
}

export function invalidProjectResponse() {
  return NextResponse.json(
    { valid: false, code: "invalid_project", message: "This license endpoint was not found." },
    { status: 404, headers: LICENSE_API_CORS },
  );
}

export function apiLoadSheddingResponse() {
  return NextResponse.json(
    {
      valid: false,
      code: "api_load_shedding",
      message: "The license API is temporarily shedding load. Try again shortly.",
    },
    {
      status: 503,
      headers: {
        ...LICENSE_API_CORS,
        "retry-after": String(PUBLIC_API_RETRY_AFTER_SECONDS),
        "cache-control": "no-store",
      },
    },
  );
}

export function legacyValidationRetiredResponse() {
  return NextResponse.json(
    {
      valid: false,
      code: "hmac_required",
      message:
        "Unsigned validation endpoints are retired. Use /api/v1/projects/{projectId}/applications/{applicationSlug}/validate with HMAC-signed requests.",
    },
    {
      status: 410,
      headers: { ...LICENSE_API_CORS, "cache-control": "no-store" },
    },
  );
}
