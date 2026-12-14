import { NextResponse } from "next/server";
import { z } from "zod";
import { validateLicense } from "@/lib/license";
import { rateLimit } from "@/lib/rate-limit";
import { ipFromHeaders } from "@/lib/utils";

const bodySchema = z.object({
  key: z.string().min(4).max(200),
  hwid: z.string().max(200).optional().nullable(),
});

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

export async function GET() {
  return NextResponse.json(
    {
      endpoint: "/api/v1/validate",
      method: "POST",
      body: { key: "ULTA-XXXXX-XXXXX-XXXXX-XXXXX", hwid: "optional device fingerprint" },
      response: {
        valid: "boolean",
        code: "valid | invalid_key | expired | disabled | revoked | product_disabled | hwid_required | hwid_mismatch",
        message: "human readable",
        license: "{ preview, product, planDays, expiresAt, hwidLocked }",
      },
    },
    { headers: CORS },
  );
}

export async function POST(request: Request) {
  const ip = ipFromHeaders(request.headers) ?? "unknown";

  const ipLimit = await rateLimit(`validate:ip:${ip}`, 60, 60);
  if (!ipLimit.allowed) {
    return NextResponse.json(
      { valid: false, code: "rate_limited", message: "Too many requests. Slow down." },
      { status: 429, headers: { ...CORS, "retry-after": "60" } },
    );
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json(
      { valid: false, code: "bad_request", message: "Expected a JSON body." },
      { status: 400, headers: CORS },
    );
  }

  const parsed = bodySchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { valid: false, code: "bad_request", message: parsed.error.issues[0]?.message ?? "Invalid body." },
      { status: 400, headers: CORS },
    );
  }

  const keyLimit = await rateLimit(`validate:key:${parsed.data.key.slice(0, 12)}`, 20, 60);
  if (!keyLimit.allowed) {
    return NextResponse.json(
      { valid: false, code: "rate_limited", message: "Too many attempts for this key." },
      { status: 429, headers: { ...CORS, "retry-after": "60" } },
    );
  }

  const result = await validateLicense({
    key: parsed.data.key,
    hwid: parsed.data.hwid,
    ip,
    userAgent: request.headers.get("user-agent"),
  });

  return NextResponse.json(result, {
    status: 200,
    headers: { ...CORS, "cache-control": "no-store" },
  });
}
