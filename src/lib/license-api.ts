import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { products, workspaces } from "@/lib/db/schema";
import { validateLicense } from "@/lib/license";
import { rateLimit } from "@/lib/rate-limit";
import { hashKey } from "@/lib/keys";
import { ipFromHeaders } from "@/lib/utils";
import { and, eq } from "drizzle-orm";

const bodySchema = z.object({
  key: z.string().min(4).max(200),
  hwid: z.string().max(200).optional().nullable(),
  product: z.string().min(1).max(100).optional(),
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
      },
      response: {
        valid: "boolean",
        code: "valid | invalid_key | expired | disabled | revoked | product_disabled | product_mismatch | hwid_required | device_limit_reached | blocked_ip | blocked_hwid",
        message: "human readable",
        license: "{ preview, product, planDays, expiresAt, deviceLimit, activeDevices }",
      },
    },
    { headers: LICENSE_API_CORS },
  );
}

export async function findWorkspaceByPublicId(publicId: string) {
  if (!z.string().uuid().safeParse(publicId).success) return null;
  return db.query.workspaces.findFirst({
    where: eq(workspaces.publicId, publicId),
    columns: { id: true },
  });
}

export function invalidProjectResponse() {
  return NextResponse.json(
    { valid: false, code: "invalid_project", message: "This license endpoint was not found." },
    { status: 404, headers: LICENSE_API_CORS },
  );
}

export async function validateRequest(request: Request, workspaceId: string, scopedProductSlug?: string) {
  const ip = ipFromHeaders(request.headers) ?? "unknown";
  const ipLimit = await rateLimit(`validate:ip:${workspaceId}:${ip}`, 60, 60);
  if (!ipLimit.allowed) {
    return NextResponse.json(
      { valid: false, code: "rate_limited", message: "Too many requests. Slow down." },
      { status: 429, headers: { ...LICENSE_API_CORS, "retry-after": "60" } },
    );
  }

  let payload: unknown;
  try {
    payload = await request.json();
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

  if (scopedProductSlug && parsed.data.product && parsed.data.product !== scopedProductSlug) {
    return NextResponse.json(
      { valid: false, code: "product_mismatch", message: "This endpoint is scoped to a different product." },
      { status: 200, headers: { ...LICENSE_API_CORS, "cache-control": "no-store" } },
    );
  }

  const productSlug = scopedProductSlug ?? parsed.data.product;
  if (
    scopedProductSlug &&
    !(await db.query.products.findFirst({
      where: and(eq(products.workspaceId, workspaceId), eq(products.slug, scopedProductSlug)),
      columns: { id: true },
    }))
  ) {
    return NextResponse.json(
      { valid: false, code: "invalid_product", message: "This product endpoint was not found." },
      { status: 404, headers: { ...LICENSE_API_CORS, "cache-control": "no-store" } },
    );
  }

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
    ip,
    userAgent: request.headers.get("user-agent"),
  });

  return NextResponse.json(result, {
    status: 200,
    headers: { ...LICENSE_API_CORS, "cache-control": "no-store" },
  });
}
