import { NextResponse } from "next/server";
import { z } from "zod";
import {
  applicationResponse,
  decodeApplicationRequest,
  deriveApplicationResponsePublicKey,
} from "@/lib/application-security";
import { hashKey } from "@/lib/keys";
import { validateLicense } from "@/lib/license";
import { fastRateLimit } from "@/lib/rate-limit";
import {
  apiLoadSheddingResponse,
  findWorkspaceByPublicId,
  invalidProjectResponse,
  LICENSE_API_CORS,
} from "@/lib/license-api";
import { getPublicProductConfig, type ApplicationProductConfig } from "@/lib/public-api-config";
import { publicApiShouldShed } from "@/lib/public-api-guard";
import { ipFromHeaders } from "@/lib/utils";
import { normalizeIpAddress } from "@/lib/ip";
import { readTextLimited } from "@/lib/read-body";

const payloadSchema = z.object({
  key: z.string().min(4).max(200),
  hwid: z.string().max(200).optional().nullable(),
  product: z.string().min(1).max(100).optional(),
  appVersion: z.string().regex(/^\d{1,8}\.\d{1,8}\.\d{1,8}$/).optional(),
});

function compareVersions(left: string, right: string) {
  const leftParts = left.split(".").map(Number);
  const rightParts = right.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function publicApplicationSettings(product: ApplicationProductConfig, includeRemoteConfig: boolean) {
  return {
    slug: product.slug,
    status: product.serviceStatus,
    currentVersion: product.currentVersion,
    minimumVersion: product.minimumVersion,
    heartbeatIntervalSeconds: product.heartbeatIntervalSeconds,
    forceUpdateUrl: product.forceUpdateUrl,
    maintenanceMessage: product.maintenanceMessage,
    ...(includeRemoteConfig ? { remoteConfig: product.remoteConfig } : {}),
  };
}

export async function applicationDocsResponse(
  endpoint: string,
  heartbeatEndpoint: string,
  product: ApplicationProductConfig,
) {
  let responsePublicKeySpki: string | null = null;
  try {
    responsePublicKeySpki = deriveApplicationResponsePublicKey(product.workspaceId, product.id);
  } catch {
    responsePublicKeySpki = null;
  }
  return NextResponse.json(
    {
      application: {
        slug: product.slug,
        status: product.serviceStatus,
        currentVersion: product.currentVersion,
        minimumVersion: product.minimumVersion,
        heartbeatIntervalSeconds: product.heartbeatIntervalSeconds,
        hmacRequired: true,
        encryptionRequired: product.requireEncryption,
        legacyConnectEnabled: product.allowLegacyConnect,
        quotaPerMinute: product.apiQuotaPerMinute,
      },
      endpoints: {
        validate: { url: endpoint, method: "POST" },
        heartbeat: { url: heartbeatEndpoint, method: "POST" },
      },
      body: {
        key: "YOUR-GENERATED-LICENSE-KEY",
        hwid: "stable install identifier",
        product: product.slug,
        appVersion: product.currentVersion,
      },
      security: {
        signatureHeaders: ["X-Ultima-Timestamp", "X-Ultima-Nonce", "X-Ultima-Signature"],
        signatureQueryParameters: ["ultima_timestamp", "ultima_nonce", "ultima_signature"],
        signatureBodyFields: ["ultimaTimestamp", "ultimaNonce", "ultimaSignature"],
        signature: "HMAC-SHA256 over METHOD, path, timestamp, nonce, and SHA-256 of the transmitted body. HMAC is mandatory; fields may be sent in headers, query parameters, or signed JSON body fields for GameGuardian clients.",
        encryption: product.requireEncryption ? "AES-256-GCM envelope for both request and response." : "Not required.",
        responseSigning: {
          algorithm: "ECDSA P-256 with SHA-256",
          publicKeySpki: responsePublicKeySpki,
          signatureHeaders: ["X-Ultima-Response-Timestamp", "X-Ultima-Response-Nonce", "X-Ultima-Response-Signature"],
          signature:
            "ECDSA-SHA256 (DER, base64url) over the newline-joined string: ultima-response-v1, POST, request path, response timestamp, request nonce, SHA-256 hex of the exact raw response body. Verify before decrypting or trusting the response.",
        },
        note: "Client-embedded API keys can be extracted. HTTPS and server-side authorization remain required.",
      },
      response: {
        valid: "boolean",
        code: "valid | invalid_key | expired | disabled | revoked | application_offline | application_maintenance | app_version_required | update_required | hwid_required | device_limit_reached | replayed_request | rate_limited | api_load_shedding",
        application: "{ status, currentVersion, minimumVersion, heartbeatIntervalSeconds, remoteConfig }",
      },
    },
    { headers: { ...LICENSE_API_CORS, "cache-control": "no-store" } },
  );
}

function plainError(message: string, code: string, status: number) {
  return NextResponse.json(
    { valid: false, code, message },
    { status, headers: { ...LICENSE_API_CORS, "cache-control": "no-store" } },
  );
}

export async function handleApplicationRequest(
  request: Request,
  workspaceId: string,
  applicationSlug: string,
  kind: "validate" | "heartbeat",
) {
  if (await publicApiShouldShed(workspaceId)) return apiLoadSheddingResponse();

  const ip = normalizeIpAddress(ipFromHeaders(request.headers)) ?? "unknown";
  const ipLimit = await fastRateLimit(`application:ip:${workspaceId}:${ip}`, 60, 60);
  if (!ipLimit.allowed) {
    return plainError("Too many requests. Slow down.", "rate_limited", 429);
  }

  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    return plainError("Expected application/json.", "unsupported_media_type", 415);
  }
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > 49_152) {
    return plainError("Request body cannot exceed 48 KB.", "request_too_large", 413);
  }

  const product = await getPublicProductConfig(workspaceId, applicationSlug);
  if (!product) {
    return plainError("This application endpoint was not found.", "invalid_application", 404);
  }

  const pathname = new URL(request.url).pathname;
  const requestNonce = (() => {
    const requestUrl = new URL(request.url);
    const candidate = request.headers.get("x-ultima-nonce") ?? requestUrl.searchParams.get("ultima_nonce") ?? "";
    return /^[A-Za-z0-9_-]{16,64}$/.test(candidate) ? candidate : "";
  })();
  const respond = (payload: unknown, status = 200) => {
    try {
      return applicationResponse(payload, product, pathname, status, requestNonce);
    } catch (error) {
      return plainError(
        error instanceof Error ? error.message : "Application API protection is unavailable.",
        "api_protection_unavailable",
        503,
      );
    }
  };

  const rawBodyResult = await readTextLimited(request, 49_152);
  if (!rawBodyResult.ok) {
    return respond({ valid: false, code: "request_too_large", message: "Request body cannot exceed 48 KB." }, 413);
  }
  const rawBody = rawBodyResult.text;

  const secured = await decodeApplicationRequest(request, product, rawBody);
  if (!secured.ok) {
    return respond(
      {
        valid: false,
        code: secured.code,
        message: secured.message,
        ...(secured.serverTime === undefined ? {} : { serverTime: secured.serverTime }),
      },
      secured.status,
    );
  }

  const parsed = payloadSchema.safeParse(secured.payload);
  if (!parsed.success) {
    return respond(
      { valid: false, code: "bad_request", message: parsed.error.issues[0]?.message ?? "Invalid request body." },
      400,
    );
  }
  if (parsed.data.product && parsed.data.product !== product.slug) {
    return respond(
      { valid: false, code: "application_mismatch", message: "This endpoint is scoped to a different application." },
      400,
    );
  }

  const quotaLimit = await fastRateLimit(
    `application:quota:${product.id}`,
    product.apiQuotaPerMinute,
    60,
  );
  if (!quotaLimit.allowed) {
    return respond(
      { valid: false, code: "rate_limited", message: "This application has reached its API quota. Try again shortly." },
      429,
    );
  }

  const keyLimit = await fastRateLimit(
    `application:key:${product.id}:${hashKey(parsed.data.key).slice(0, 24)}`,
    20,
    60,
  );
  if (!keyLimit.allowed) {
    return respond({ valid: false, code: "rate_limited", message: "Too many attempts for this key." }, 429);
  }

  const application = publicApplicationSettings(product, false);
  if (!product.active || product.serviceStatus === "offline") {
    return respond(
      {
        valid: false,
        code: "application_offline",
        message: product.active ? "This application is currently offline." : "This application is disabled.",
        application,
      },
      503,
    );
  }
  if (product.serviceStatus === "maintenance") {
    return respond(
      { valid: false, code: "application_maintenance", message: product.maintenanceMessage, application },
      503,
    );
  }

  if (product.minimumVersion !== "0.0.0" && !parsed.data.appVersion) {
    return respond(
      {
        valid: false,
        code: "app_version_required",
        message: "Send appVersion to use this application endpoint.",
        application,
      },
      426,
    );
  }
  if (
    parsed.data.appVersion &&
    compareVersions(parsed.data.appVersion, product.minimumVersion) < 0
  ) {
    return respond(
      { valid: false, code: "update_required", message: "Update the application before validating this license.", application },
      426,
    );
  }

  const validation = await validateLicense({
    workspaceId,
    key: parsed.data.key,
    hwid: parsed.data.hwid,
    productSlug: product.slug,
    appVersion: parsed.data.appVersion,
    ip,
    userAgent: request.headers.get("user-agent"),
  });
  return respond({
    ...validation,
    ...(validation.valid
      ? { application: publicApplicationSettings(product, true) }
      : { application }),
    ...(kind === "heartbeat" ? { heartbeat: true } : {}),
  });
}

export async function getApplicationApiDocs(
  request: Request,
  projectId: string,
  applicationSlug: string,
  routeCollection: "applications" | "products" = "applications",
) {
  const workspace = await findWorkspaceByPublicId(projectId);
  if (!workspace) return invalidProjectResponse();
  if (await publicApiShouldShed(workspace.id)) return apiLoadSheddingResponse();

  const product = await getPublicProductConfig(workspace.id, applicationSlug);
  if (!product) {
    return plainError("This application endpoint was not found.", "invalid_application", 404);
  }

  const endpointBase = `/api/v1/projects/${projectId}/${routeCollection}/${encodeURIComponent(applicationSlug)}`;
  return applicationDocsResponse(
    new URL(`${endpointBase}/validate`, request.url).toString(),
    new URL(`${endpointBase}/heartbeat`, request.url).toString(),
    product,
  );
}
