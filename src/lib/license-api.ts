import { NextResponse } from "next/server";
import { z } from "zod";
import { dbRead } from "@/lib/db";
import { products, workspaces } from "@/lib/db/schema";
import { validateLicense } from "@/lib/license";
import { rateLimit } from "@/lib/rate-limit";
import { hashKey } from "@/lib/keys";
import { ipFromHeaders } from "@/lib/utils";
import { normalizeIpAddress } from "@/lib/ip";
import { readTextLimited } from "@/lib/read-body";
import { and, eq } from "drizzle-orm";

const bodySchema = z.object({
  key: z.string().min(4).max(200),
  hwid: z.string().max(200).optional().nullable(),
  product: z.string().min(1).max(100).optional(),
  appVersion: z.string().regex(/^\d{1,8}\.\d{1,8}\.\d{1,8}$/).optional(),
});

export const LICENSE_API_CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, x-ultima-timestamp, x-ultima-nonce, x-ultima-signature",
};

export function optionsResponse() {
  return new NextResponse(null, { status: 204, headers: LICENSE_API_CORS });
}

export function docsResponse(endpoint: string, productSlug?: string) {
  return NextResponse.json(
    {
      endpoint,
      method: "POST",
      body: {
        key: "YOUR-GENERATED-LICENSE-KEY",
        hwid: "stable install identifier",
        product: productSlug ?? "optional product slug",
        appVersion: "1.0.0",
      },
      response: {
        valid: "boolean",
        code: "valid | invalid_key | expired | disabled | revoked | product_disabled | product_mismatch | application_offline | application_maintenance | app_version_required | update_required | hwid_required | device_limit_reached | blocked_ip | blocked_hwid",
        message: "human readable",
        license: "{ preview, product, planDays, expiresAt, deviceLimit, activeDevices }",
      },
    },
    { headers: LICENSE_API_CORS },
  );
}

const workspacePublicIdCache = new Map<string, string>();
const WORKSPACE_PUBLIC_ID_CACHE_LIMIT = 1024;

export async function findWorkspaceByPublicId(publicId: string) {
  if (!z.string().uuid().safeParse(publicId).success) return null;
  const cached = workspacePublicIdCache.get(publicId);
  if (cached) return { id: cached };
  const workspace = await dbRead.query.workspaces.findFirst({
    where: eq(workspaces.publicId, publicId),
    columns: { id: true },
  });
  if (workspace) {
    workspacePublicIdCache.set(publicId, workspace.id);
    if (workspacePublicIdCache.size > WORKSPACE_PUBLIC_ID_CACHE_LIMIT) {
      const oldest = workspacePublicIdCache.keys().next().value;
      if (oldest !== undefined) workspacePublicIdCache.delete(oldest);
    }
  }
  return workspace;
}

export async function enforcePublicApiRateLimit(
  request: Request,
  scope: string,
  limit = 120,
  windowSeconds = 60,
): Promise<NextResponse | null> {
  const ip = normalizeIpAddress(ipFromHeaders(request.headers)) ?? "unknown";
  const result = await rateLimit(`public:${scope}:${ip}`, limit, windowSeconds);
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

export async function validateRequest(request: Request, workspaceId: string, scopedProductSlug?: string) {
  const ip = normalizeIpAddress(ipFromHeaders(request.headers)) ?? "unknown";
  const ipLimit = await rateLimit(`validate:ip:${workspaceId}:${ip}`, 60, 60);
  if (!ipLimit.allowed) {
    return NextResponse.json(
      { valid: false, code: "rate_limited", message: "Too many requests. Slow down." },
      { status: 429, headers: { ...LICENSE_API_CORS, "retry-after": "60" } },
    );
  }

  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    return NextResponse.json(
      { valid: false, code: "unsupported_media_type", message: "Expected application/json." },
      { status: 415, headers: LICENSE_API_CORS },
    );
  }
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > 16_384) {
    return NextResponse.json(
      { valid: false, code: "request_too_large", message: "Request body is too large." },
      { status: 413, headers: LICENSE_API_CORS },
    );
  }
  const rawBodyResult = await readTextLimited(request, 16_384);
  if (!rawBodyResult.ok) {
    return NextResponse.json(
      { valid: false, code: "request_too_large", message: "Request body is too large." },
      { status: 413, headers: LICENSE_API_CORS },
    );
  }
  let payload: unknown;
  try {
    payload = JSON.parse(rawBodyResult.text) as unknown;
  } catch {
    return NextResponse.json(
      { valid: false, code: "bad_request", message: "Expected a JSON body." },
      { status: 400, headers: LICENSE_API_CORS },
    );
  }

  const parsed = bodySchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { valid: false, code: "bad_request", message: parsed.error.issues[0]?.message ?? "Invalid body." },
      { status: 400, headers: LICENSE_API_CORS },
    );
  }

  if (
    scopedProductSlug &&
    !(await dbRead.query.products.findFirst({
      where: and(eq(products.workspaceId, workspaceId), eq(products.slug, scopedProductSlug)),
      columns: { id: true },
    }))
  ) {
    return NextResponse.json(
      { valid: false, code: "invalid_product", message: "This product endpoint was not found." },
      { status: 404, headers: { ...LICENSE_API_CORS, "cache-control": "no-store" } },
    );
  }

  if (scopedProductSlug && parsed.data.product && parsed.data.product !== scopedProductSlug) {
    return NextResponse.json(
      { valid: false, code: "product_mismatch", message: "This endpoint is scoped to a different product." },
      { status: 200, headers: { ...LICENSE_API_CORS, "cache-control": "no-store" } },
    );
  }

  const productSlug = scopedProductSlug ?? parsed.data.product;

  const keyLimit = await rateLimit(`validate:key:${workspaceId}:${hashKey(parsed.data.key).slice(0, 24)}`, 20, 60);
  if (!keyLimit.allowed) {
    return NextResponse.json(
      { valid: false, code: "rate_limited", message: "Too many attempts for this key." },
      { status: 429, headers: { ...LICENSE_API_CORS, "retry-after": "60" } },
    );
  }

  const result = await validateLicense({
    workspaceId,
    key: parsed.data.key,
    hwid: parsed.data.hwid,
    productSlug,
    appVersion: parsed.data.appVersion,
    ip,
    userAgent: request.headers.get("user-agent"),
  });

  return NextResponse.json(result, {
    status: 200,
    headers: { ...LICENSE_API_CORS, "cache-control": "no-store" },
  });
}
