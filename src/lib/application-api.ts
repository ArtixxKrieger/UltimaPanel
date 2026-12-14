import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { products } from "@/lib/db/schema";
import { decodeApplicationRequest, applicationResponse } from "@/lib/application-security";
import { hashKey } from "@/lib/keys";
import { validateLicense } from "@/lib/license";
import { rateLimit } from "@/lib/rate-limit";
import { findWorkspaceByPublicId, LICENSE_API_CORS } from "@/lib/license-api";
import { ipFromHeaders } from "@/lib/utils";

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

function publicApplicationSettings(product: typeof products.$inferSelect, includeRemoteConfig: boolean) {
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
  product: typeof products.$inferSelect,
) {
  return NextResponse.json(
    {
      application: {
        slug: product.slug,
        status: product.serviceStatus,
        currentVersion: product.currentVersion,
        minimumVersion: product.minimumVersion,
        heartbeatIntervalSeconds: product.heartbeatIntervalSeconds,
        hmacRequired: product.requireHmac,
        encryptionRequired: product.requireEncryption,
        legacyConnectEnabled: product.allowLegacyConnect,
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
        signatureHeaders: product.requireHmac
          ? ["X-Ultima-Timestamp", "X-Ultima-Nonce", "X-Ultima-Signature"]
          : [],
        signature: "HMAC-SHA256 over METHOD, path, timestamp, nonce, and SHA-256 of the transmitted body.",
        encryption: product.requireEncryption ? "AES-256-GCM envelope for both request and response." : "Not required.",
        note: "Client-embedded API keys can be extracted. HTTPS and server-side authorization remain required.",
      },
      response: {
        valid: "boolean",
        code: "valid | invalid_key | expired | disabled | revoked | hwid_required | device_limit_reached | update_required | application_offline | application_maintenance",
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
  const product = await db.query.products.findFirst({
    where: and(eq(products.workspaceId, workspaceId), eq(products.slug, applicationSlug)),
  });
  if (!product) {
    return plainError("This application endpoint was not found.", "invalid_application", 404);
  }

  const pathname = new URL(request.url).pathname;
  const respond = (payload: unknown, status = 200) => {
    try {
      return applicationResponse(payload, product, pathname, status);
    } catch (error) {
      return plainError(
        error instanceof Error ? error.message : "Application API protection is unavailable.",
        "api_protection_unavailable",
        503,
      );
    }
  };

  const ip = ipFromHeaders(request.headers) ?? "unknown";
  const ipLimit = await rateLimit(`application:ip:${product.id}:${ip}`, 60, 60);
  if (!ipLimit.allowed) {
    return respond(
      { valid: false, code: "rate_limited", message: "Too many requests. Slow down." },
      429,
    );
  }

  const contentType = request.headers.get("content-type")?.split(";")[0].trim();
  if (contentType !== "application/json") {
    return respond({ valid: false, code: "unsupported_media_type", message: "Expected application/json." }, 415);
  }
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > 49_152) {
    return respond({ valid: false, code: "request_too_large", message: "Request body cannot exceed 48 KB." }, 413);
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return respond({ valid: false, code: "bad_request", message: "Could not read the request body." }, 400);
  }
  if (rawBody.length > 49_152) {
    return respond({ valid: false, code: "request_too_large", message: "Request body cannot exceed 48 KB." }, 413);
  }

  const secured = await decodeApplicationRequest(request, product, rawBody);
  if (!secured.ok) {
    return respond({ valid: false, code: secured.code, message: secured.message }, secured.status);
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

  const keyLimit = await rateLimit(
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
      {
        valid: false,
        code: "update_required",
        message: "Update the application before validating this license.",
        application,
      },
      426,
    );
  }

  const validation = await validateLicense({
    workspaceId,
    key: parsed.data.key,
    hwid: parsed.data.hwid,
    productSlug: product.slug,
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
  if (!workspace) return plainError("This application endpoint was not found.", "invalid_project", 404);
  const product = await db.query.products.findFirst({
    where: and(eq(products.workspaceId, workspace.id), eq(products.slug, applicationSlug)),
  });
  if (!product) return plainError("This application endpoint was not found.", "invalid_application", 404);

  const endpointBase = `/api/v1/projects/${projectId}/${routeCollection}/${encodeURIComponent(applicationSlug)}`;
  return applicationDocsResponse(
    new URL(`${endpointBase}/validate`, request.url).toString(),
    new URL(`${endpointBase}/heartbeat`, request.url).toString(),
    product,
  );
}
