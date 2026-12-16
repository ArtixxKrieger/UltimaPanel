import { createCipheriv, createHmac, randomBytes } from "node:crypto";
import { products } from "@/lib/db/schema";
import { consumeOnce } from "@/lib/rate-limit";
import { verifyApplicationRequest } from "@/security/application-auth";

const credentialCache = new Map<string, { hmacKey: string; encryptionKey: string }>();
const CREDENTIAL_CACHE_LIMIT = 256;
let cachedMasterSecret: string | null = null;

export function deriveApplicationCredentials(workspaceId: string, productId: string) {
  const masterSecret = process.env.APPLICATION_API_SECRET || process.env.KEY_ENCRYPTION_SECRET;
  if (!masterSecret) {
    throw new Error("Application API protection requires APPLICATION_API_SECRET (or KEY_ENCRYPTION_SECRET) to be configured.");
  }
  if (cachedMasterSecret !== masterSecret) {
    credentialCache.clear();
    cachedMasterSecret = masterSecret;
  }
  const cacheKey = `${workspaceId}:${productId}`;
  const cached = credentialCache.get(cacheKey);
  if (cached) return cached;
  const derive = (purpose: string) =>
    createHmac("sha256", masterSecret)
      .update(`ultima-panel:application-api:${purpose}:v1:${workspaceId}:${productId}`)
      .digest("hex");
  const credentials = { hmacKey: derive("hmac"), encryptionKey: derive("aes-256-gcm") };
  credentialCache.set(cacheKey, credentials);
  if (credentialCache.size > CREDENTIAL_CACHE_LIMIT) {
    const oldest = credentialCache.keys().next().value;
    if (oldest !== undefined) credentialCache.delete(oldest);
  }
  return credentials;
}

function applicationAad(pathname: string, direction: "request" | "response") {
  return Buffer.from(`POST\n${pathname}\n${direction}`, "utf8");
}

export function encryptApplicationPayload(
  payload: unknown,
  encryptionKey: string,
  pathname: string,
  direction: "request" | "response",
) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(encryptionKey, "hex"), iv);
  cipher.setAAD(applicationAad(pathname, direction));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(payload), "utf8"),
    cipher.final(),
  ]);
  return {
    v: 1,
    iv: iv.toString("base64url"),
    ciphertext: ciphertext.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
  };
}

export type ApplicationSecurityResult =
  | { ok: true; payload: unknown }
  | { ok: false; code: string; message: string; status: number; serverTime?: number };

export async function decodeApplicationRequest(
  request: Request,
  product: typeof products.$inferSelect,
  rawBody: string,
): Promise<ApplicationSecurityResult> {
  let credentials: ReturnType<typeof deriveApplicationCredentials> | null = null;
  if (product.requireHmac || product.requireEncryption) {
    try {
      credentials = deriveApplicationCredentials(product.workspaceId, product.id);
    } catch (error) {
      return {
        ok: false,
        code: "api_protection_unavailable",
        message: error instanceof Error ? error.message : "Application API protection is unavailable.",
        status: 503,
      };
    }
  }

  const requestUrl = new URL(request.url);
  const nowSeconds = Math.floor(Date.now() / 1000);
  const result = verifyApplicationRequest({
    method: request.method,
    pathname: requestUrl.pathname,
    headerTimestamp:
      request.headers.get("x-ultima-timestamp") ?? requestUrl.searchParams.get("ultima_timestamp") ?? "",
    headerNonce:
      request.headers.get("x-ultima-nonce") ?? requestUrl.searchParams.get("ultima_nonce") ?? "",
    headerSignature:
      request.headers.get("x-ultima-signature") ?? requestUrl.searchParams.get("ultima_signature") ?? "",
    rawBody,
    hmacKey: credentials?.hmacKey ?? "",
    encryptionKey: credentials?.encryptionKey ?? "",
    requireHmac: product.requireHmac,
    requireEncryption: product.requireEncryption,
    nowSeconds,
  });

  if (product.requireHmac && result.timestamp && result.nonce) {
    const claimed = await consumeOnce(
      `application-nonce:${product.id}:${result.nonce}`,
      new Date(Number(result.timestamp) * 1000),
    );
    if (!claimed) {
      return {
        ok: false,
        code: "replayed_request",
        message: "This signed request has already been used.",
        status: 409,
      };
    }
  }

  if (!result.ok) {
    return {
      ok: false,
      code: result.code,
      message: result.message,
      status: result.status,
      ...(result.serverTime === undefined ? {} : { serverTime: result.serverTime }),
    };
  }
  return { ok: true, payload: result.payload };
}

export function applicationResponse(
  payload: unknown,
  product: typeof products.$inferSelect,
  pathname: string,
  status = 200,
) {
  const body = product.requireEncryption
    ? encryptApplicationPayload(
        payload,
        deriveApplicationCredentials(product.workspaceId, product.id).encryptionKey,
        pathname,
        "response",
      )
    : payload;
  return Response.json(body, {
    status,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type, x-ultima-timestamp, x-ultima-nonce, x-ultima-signature",
      "cache-control": "no-store",
      "content-type": "application/json",
    },
  });
}
