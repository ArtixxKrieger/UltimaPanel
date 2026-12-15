import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { isAdminEmail } from "@/lib/admin";
import { logAudit } from "@/lib/audit";
import { hashAutomationToken, isAutomationTokenFormat } from "@/lib/automation-token";
import { db, dbRead } from "@/lib/db";
import { admins, automationTokens, DEFAULT_WORKSPACE_ID, products, resellers } from "@/lib/db/schema";
import { normalizeIpAddress } from "@/lib/ip";
import { issueLicenses } from "@/lib/license";
import { keyPriceForDuration, MAX_KEY_COST_CREDITS } from "@/lib/pricing";
import { rateLimit } from "@/lib/rate-limit";
import { readTextLimited } from "@/lib/read-body";
import { cleanText } from "@/lib/sanitize";
import { ipFromHeaders } from "@/lib/utils";

const MAX_BODY_BYTES = 65_536;

const issueSchema = z.object({
  product: z.string().trim().min(1).max(100).optional(),
  productId: z.string().uuid().optional(),
  quantity: z.coerce.number().int().min(1).max(500).default(1),
  durationDays: z.coerce.number().int().min(0).max(36_500).optional(),
  deviceLimit: z.coerce.number().int().min(1).max(10_000).default(1),
  note: z.string().max(200).optional(),
  prefix: z.string().max(8).optional(),
  customKeys: z.union([
    z.array(z.string().min(1).max(200)).max(500),
    z.string().max(50_000),
  ]).optional(),
});

type AutomationActor = {
  userId: string;
  email: string;
  role: "owner" | "admin" | "reseller";
  workspaceId: string;
  wallet: { type: "admin" | "reseller"; id: string } | null;
};

function jsonResponse(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type, authorization",
    },
  });
}

function errorResponse(message: string, code: string, status = 400) {
  return jsonResponse({ ok: false, code, message }, status);
}

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type, authorization",
      "cache-control": "no-store",
    },
  });
}

async function resolveActor(userId: string, email: string): Promise<AutomationActor | null> {
  if (isAdminEmail(email)) {
    return { userId, email, role: "owner", workspaceId: DEFAULT_WORKSPACE_ID, wallet: null };
  }

  const [admin, reseller] = await Promise.all([
    dbRead.query.admins.findFirst({
      where: and(eq(admins.userId, userId), eq(admins.active, true)),
      columns: { id: true, role: true, workspaceId: true },
    }),
    dbRead.query.resellers.findFirst({
      where: and(eq(resellers.userId, userId), eq(resellers.active, true)),
      columns: { id: true, workspaceId: true },
    }),
  ]);

  if (admin) {
    if (admin.role === "owner") {
      return { userId, email, role: "owner", workspaceId: admin.workspaceId, wallet: null };
    }
    return {
      userId,
      email,
      role: "admin",
      workspaceId: admin.workspaceId,
      wallet: { type: "admin", id: admin.id },
    };
  }
  if (reseller) {
    return {
      userId,
      email,
      role: "reseller",
      workspaceId: reseller.workspaceId,
      wallet: { type: "reseller", id: reseller.id },
    };
  }
  return null;
}

export async function POST(request: Request) {
  const ip = normalizeIpAddress(ipFromHeaders(request.headers)) ?? "unknown";
  const authorization = request.headers.get("authorization") ?? "";
  const bearer = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  const rawToken = bearer?.[1]?.toLowerCase() ?? "";
  if (!rawToken || !isAutomationTokenFormat(rawToken)) {
    return errorResponse("A valid automation token is required.", "unauthorized", 401);
  }

  const tokenHash = hashAutomationToken(rawToken);
  const [ipLimit, tokenLimit] = await Promise.all([
    rateLimit(`automation:ip:${ip}`, 120, 60),
    rateLimit(`automation:token:${tokenHash.slice(0, 24)}`, 60, 60),
  ]);
  if (!ipLimit.allowed || !tokenLimit.allowed) {
    return errorResponse("Too many requests. Slow down.", "rate_limited", 429);
  }

  const tokenRecord = await dbRead.query.automationTokens.findFirst({
    where: eq(automationTokens.tokenHash, tokenHash),
    columns: { userId: true, email: true },
  });
  if (!tokenRecord) {
    return errorResponse("Invalid automation token.", "unauthorized", 401);
  }

  const actor = await resolveActor(tokenRecord.userId, tokenRecord.email);
  if (!actor) {
    return errorResponse("This token's panel account no longer has access.", "forbidden", 403);
  }

  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    return errorResponse("Expected application/json.", "unsupported_media_type", 415);
  }
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return errorResponse("Request body is too large.", "request_too_large", 413);
  }
  const bodyResult = await readTextLimited(request, MAX_BODY_BYTES);
  if (!bodyResult.ok) {
    return errorResponse("Request body is too large.", "request_too_large", 413);
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(bodyResult.text);
  } catch {
    return errorResponse("Expected a JSON body.", "bad_request", 400);
  }
  const parsed = issueSchema.safeParse(parsedBody);
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message ?? "Invalid request body.", "bad_request", 400);
  }

  const rawCustomKeys = parsed.data.customKeys;
  const customKeys = Array.isArray(rawCustomKeys)
    ? rawCustomKeys.map((key) => key.trim()).filter(Boolean)
    : typeof rawCustomKeys === "string"
      ? rawCustomKeys.split(/\r?\n/).map((key) => key.trim()).filter(Boolean)
      : undefined;
  if (customKeys && customKeys.length > 500) {
    return errorResponse("A custom key batch is limited to 500 keys.", "bad_request", 400);
  }
  const quantity = customKeys?.length ? customKeys.length : parsed.data.quantity;

  let product: typeof products.$inferSelect | undefined;
  if (parsed.data.productId) {
    product = await dbRead.query.products.findFirst({
      where: and(eq(products.id, parsed.data.productId), eq(products.workspaceId, actor.workspaceId)),
    });
    if (!product) return errorResponse("Application not found.", "invalid_application", 404);
  } else if (parsed.data.product) {
    product = await dbRead.query.products.findFirst({
      where: and(eq(products.slug, parsed.data.product), eq(products.workspaceId, actor.workspaceId)),
    });
    if (!product) return errorResponse("Application not found.", "invalid_application", 404);
  } else {
    const existingProduct = await dbRead.query.products.findFirst({
      where: eq(products.workspaceId, actor.workspaceId),
      columns: { id: true },
    });
    if (existingProduct) {
      return errorResponse("Send the product slug or productId.", "product_required", 400);
    }
  }
  if (product && !product.active) {
    return errorResponse("Application is disabled.", "application_disabled", 403);
  }

  const durationDays = parsed.data.durationDays ?? product?.defaultDurationDays ?? 30;
  if (durationDays === 0 && actor.role !== "owner" && product && product.priceCredits > 0) {
    return errorResponse(
      "Lifetime keys are not available for paid applications. Choose a duration in days.",
      "lifetime_not_allowed",
      400,
    );
  }

  const salePriceCredits = product
    ? keyPriceForDuration(product.priceCredits, product.priceUnit, durationDays)
    : 1;
  if (salePriceCredits > MAX_KEY_COST_CREDITS) {
    return errorResponse("Key duration exceeds the maximum allowed credit cost.", "cost_too_high", 400);
  }
  const totalCost = salePriceCredits * quantity;
  if (totalCost > MAX_KEY_COST_CREDITS) {
    return errorResponse("Batch exceeds the maximum allowed credit cost.", "cost_too_high", 400);
  }

  const wallet = actor.wallet
    ? { type: actor.wallet.type, id: actor.wallet.id, cost: totalCost }
    : null;
  const note = parsed.data.note ? cleanText(parsed.data.note, 200) : undefined;
  const prefix = parsed.data.prefix ? cleanText(parsed.data.prefix, 8) : undefined;

  let issued;
  try {
    issued = await issueLicenses({
      workspaceId: actor.workspaceId,
      productId: product?.id ?? null,
      quantity,
      customKeys,
      durationDays,
      deviceLimit: parsed.data.deviceLimit,
      salePriceCredits,
      resellerId: actor.role === "reseller" && actor.wallet ? actor.wallet.id : null,
      note,
      createdBy: actor.email,
      ownerUserId: actor.userId,
      prefix,
      wallet,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Key issuance failed.";
    if (/Insufficient credits/i.test(message)) {
      return errorResponse(message, "insufficient_credits", 402);
    }
    if (/custom keys|A key batch|already exist/i.test(message)) {
      return errorResponse(message, "bad_request", 400);
    }
    if (/could not be charged/i.test(message)) {
      return errorResponse(message, "invalid_wallet", 403);
    }
    console.error("[automation-api] issuance failed", error);
    return errorResponse("Could not issue keys.", "issuance_failed", 500);
  }

  try {
    await db
      .update(automationTokens)
      .set({ lastUsedAt: new Date() })
      .where(eq(automationTokens.userId, actor.userId));
  } catch (error) {
    console.error("[automation-api] failed to update lastUsedAt", error);
  }

  await logAudit({
    workspaceId: actor.workspaceId,
    actorType: actor.role === "reseller" ? "reseller" : "admin",
    actorId: actor.userId,
    actorLabel: `${actor.email} (automation token)`,
    action: "licenses.generated.automation",
    targetType: "license_batch",
    metadata: {
      count: issued.keys.length,
      durationDays,
      deviceLimit: parsed.data.deviceLimit,
      productId: product?.id ?? null,
      resellerId: actor.role === "reseller" ? actor.wallet?.id ?? null : null,
      costPerKey: salePriceCredits,
      totalCost: wallet ? totalCost : 0,
    },
    ip,
  });

  return jsonResponse({
    ok: true,
    keys: issued.keys.map((key) => ({ key: key.key, preview: key.preview })),
    count: issued.keys.length,
    durationDays,
    deviceLimit: parsed.data.deviceLimit,
    product: product?.slug ?? null,
    creditsCharged: wallet ? totalCost : 0,
    balanceAfter: issued.balanceAfter,
  });
}
