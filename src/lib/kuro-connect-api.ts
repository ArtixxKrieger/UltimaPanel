import { NextResponse } from "next/server";
import { z } from "zod";
import { deriveLegacyKuroSecret, legacyKuroToken } from "@/lib/kuro-legacy";
import { findWorkspaceByPublicId, LICENSE_API_CORS, optionsResponse } from "@/lib/license-api";
import { validateLicense } from "@/lib/license";
import { hashKey } from "@/lib/keys";
import { fastRateLimit } from "@/lib/rate-limit";
import { getPublicProductConfig } from "@/lib/public-api-config";
import { publicApiEnvShed, publicApiShouldShed, PUBLIC_API_RETRY_AFTER_SECONDS } from "@/lib/public-api-guard";
import { ipFromHeaders } from "@/lib/utils";
import { normalizeIpAddress } from "@/lib/ip";
import { readTextLimited } from "@/lib/read-body";

const formSchema = z.object({
  game: z.string().min(1).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i),
  user_key: z.string().min(4).max(200),
  serial: z.string().min(1).max(200),
});

function connectResponse(
  status: boolean,
  data: { token: string },
  code: string,
  message: string,
  httpStatus = 200,
) {
  return NextResponse.json(
    { status, data, code, message },
    {
      status: httpStatus,
      headers: {
        ...LICENSE_API_CORS,
        "cache-control": "no-store",
        ...(httpStatus === 503 ? { "retry-after": String(PUBLIC_API_RETRY_AFTER_SECONDS) } : {}),
      },
    },
  );
}

export function kuroConnectOptions() {
  return optionsResponse();
}

export async function kuroConnectGet(
  request: Request,
  projectId: string,
  scopedProductSlug?: string,
  routeCollection: "products" | "applications" = "products",
) {
  if (publicApiEnvShed()) {
    return connectResponse(false, { token: "" }, "api_load_shedding", "The license API is temporarily shedding load. Try again shortly.", 503);
  }
  const ip = normalizeIpAddress(ipFromHeaders(request.headers)) ?? "unknown";
  const globalLimit = await fastRateLimit(`kuro-connect:get:ip:${ip}`, 120, 60);
  if (!globalLimit.allowed) {
    return connectResponse(false, { token: "" }, "rate_limited", "Too many requests. Slow down.", 429);
  }
  const workspace = await findWorkspaceByPublicId(projectId);
  if (!workspace) {
    return connectResponse(false, { token: "" }, "invalid_project", "This license endpoint was not found.", 404);
  }
  if (await publicApiShouldShed(workspace.id)) {
    return connectResponse(
      false,
      { token: "" },
      "api_load_shedding",
      "The license API is temporarily shedding load. Try again shortly.",
      503,
    );
  }

  if (scopedProductSlug) {
    const product = await getPublicProductConfig(workspace.id, scopedProductSlug);
    if (!product) {
      return connectResponse(false, { token: "" }, "invalid_application", "This application endpoint was not found.", 404);
    }
    if (!product.allowLegacyConnect) {
      return connectResponse(false, { token: "" }, "legacy_disabled", "Legacy /connect is disabled for this application.", 410);
    }
  }

  const endpointPath = scopedProductSlug
    ? `/api/v1/projects/${projectId}/${routeCollection}/${encodeURIComponent(scopedProductSlug)}/connect`
    : `/api/v1/projects/${projectId}/connect`;
  return NextResponse.json(
    {
      endpoint: new URL(endpointPath, request.url).toString(),
      method: "POST",
      contentType: "application/x-www-form-urlencoded",
      fields: { game: scopedProductSlug ?? "product slug", user_key: "license key", serial: "stable device identifier" },
      response: { status: "boolean", data: { token: "MD5 compatibility token" } },
      warning: "Legacy compatibility only. MD5 and a client-embedded secret are not secure authentication.",
    },
    { headers: LICENSE_API_CORS },
  );
}

export async function kuroConnectPost(request: Request, projectId: string, scopedProductSlug?: string) {
  if (publicApiEnvShed()) {
    return connectResponse(false, { token: "" }, "api_load_shedding", "The license API is temporarily shedding load. Try again shortly.", 503);
  }
  const ip = normalizeIpAddress(ipFromHeaders(request.headers)) ?? "unknown";
  const globalLimit = await fastRateLimit(`kuro-connect:ip:${ip}`, 120, 60);
  if (!globalLimit.allowed) {
    return connectResponse(false, { token: "" }, "rate_limited", "Too many requests. Slow down.", 429);
  }
  const workspace = await findWorkspaceByPublicId(projectId);
  if (!workspace) {
    return connectResponse(false, { token: "" }, "invalid_project", "This license endpoint was not found.", 404);
  }
  if (await publicApiShouldShed(workspace.id)) {
    return connectResponse(
      false,
      { token: "" },
      "api_load_shedding",
      "The license API is temporarily shedding load. Try again shortly.",
      503,
    );
  }

  const ipLimit = await fastRateLimit(`kuro-connect:ip:${workspace.id}:${ip}`, 60, 60);
  if (!ipLimit.allowed) {
    return connectResponse(false, { token: "" }, "rate_limited", "Too many requests. Slow down.", 429);
  }

  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/x-www-form-urlencoded") {
    return connectResponse(false, { token: "" }, "bad_request", "Expected URL-encoded form fields.", 415);
  }
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > 16_384) {
    return connectResponse(false, { token: "" }, "bad_request", "Form request is too large.", 413);
  }

  const rawForm = await readTextLimited(request, 16_384);
  if (!rawForm.ok) {
    return connectResponse(false, { token: "" }, "bad_request", "Form request is too large.", 413);
  }
  const formParams = new URLSearchParams(rawForm.text);
  const parsed = formSchema.safeParse({
    game: String(formParams.get("game") ?? "").trim(),
    user_key: String(formParams.get("user_key") ?? "").trim(),
    serial: String(formParams.get("serial") ?? "").trim(),
  });
  if (!parsed.success) {
    return connectResponse(false, { token: "" }, "bad_request", "Invalid game, key, or device identifier.", 400);
  }

  const game = parsed.data.game.toLowerCase();
  if (scopedProductSlug && game !== scopedProductSlug) {
    return connectResponse(
      false,
      { token: "" },
      "product_mismatch",
      "The game field does not match this product endpoint.",
      400,
    );
  }

  const productSlug = scopedProductSlug ?? game;
  const key = parsed.data.user_key;
  const serial = parsed.data.serial;

  const product = await getPublicProductConfig(workspace.id, productSlug);
  if (!product) {
    return connectResponse(false, { token: "" }, "invalid_application", "This application was not found.", 404);
  }
  if (!product.allowLegacyConnect) {
    return connectResponse(false, { token: "" }, "legacy_disabled", "Legacy /connect is disabled for this application.", 410);
  }
  if (!product.active || product.serviceStatus === "offline") {
    return connectResponse(false, { token: "" }, "application_offline", "This application is currently offline.", 503);
  }
  if (product.serviceStatus === "maintenance") {
    return connectResponse(false, { token: "" }, "application_maintenance", product.maintenanceMessage, 503);
  }

  const quotaLimit = await fastRateLimit(
    `kuro-connect:quota:${product.id}`,
    product.apiQuotaPerMinute,
    60,
  );
  if (!quotaLimit.allowed) {
    return connectResponse(false, { token: "" }, "rate_limited", "This application has reached its API quota. Try again shortly.", 429);
  }

  const keyLimit = await fastRateLimit(
    `kuro-connect:key:${workspace.id}:${hashKey(key).slice(0, 24)}`,
    20,
    60,
  );
  if (!keyLimit.allowed) {
    return connectResponse(false, { token: "" }, "rate_limited", "Too many attempts for this key.", 429);
  }

  let compatibilitySecret: string;
  try {
    compatibilitySecret = deriveLegacyKuroSecret(workspace.id, product.id);
  } catch {
    return connectResponse(
      false,
      { token: "" },
      "legacy_unavailable",
      "Legacy Kuro compatibility is not configured on this server.",
      503,
    );
  }

  const validation = await validateLicense({
    workspaceId: workspace.id,
    key,
    hwid: serial,
    productSlug: product.slug,
    ip,
    userAgent: request.headers.get("user-agent"),
    allowLegacyVersionBypass: true,
  });
  const token = validation.valid
    ? legacyKuroToken(
        product.slug.toUpperCase(),
        key,
        serial,
        compatibilitySecret,
      )
    : "";

  return connectResponse(validation.valid, { token }, validation.code, validation.message);
}
