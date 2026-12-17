import {
  createCipheriv,
  createECDH,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign as cryptoSign,
  type KeyObject,
} from "node:crypto";
import { consumeOnce } from "@/lib/rate-limit";
import type { ApplicationProductConfig } from "@/lib/public-api-config";
import { verifyApplicationRequest } from "@/security/application-auth";

const credentialCache = new Map<string, { hmacKey: string; encryptionKey: string }>();
const responseKeyCache = new Map<string, { privateKey: KeyObject; publicKeySpki: string }>();
const CREDENTIAL_CACHE_LIMIT = 256;
let cachedMasterSecret: string | null = null;

function normalizeSecretVersion(secretVersion: number | undefined): number {
  if (!Number.isFinite(secretVersion)) return 0;
  return Math.max(0, Math.trunc(secretVersion ?? 0));
}

function secretVersionSuffix(secretVersion: number): string {
  return secretVersion > 0 ? `:v${secretVersion}` : "";
}

function getMasterSecret(): string {
  const masterSecret = process.env.APPLICATION_API_SECRET || process.env.KEY_ENCRYPTION_SECRET;
  if (!masterSecret) {
    throw new Error("Application API protection requires APPLICATION_API_SECRET (or KEY_ENCRYPTION_SECRET) to be configured.");
  }
  if (cachedMasterSecret !== masterSecret) {
    credentialCache.clear();
    responseKeyCache.clear();
    cachedMasterSecret = masterSecret;
  }
  return masterSecret;
}

export function deriveApplicationCredentials(workspaceId: string, productId: string, secretVersion = 0) {
  const masterSecret = getMasterSecret();
  const version = normalizeSecretVersion(secretVersion);
  const cacheKey = `${workspaceId}:${productId}:${version}`;
  const cached = credentialCache.get(cacheKey);
  if (cached) return cached;
  const suffix = secretVersionSuffix(version);
  const derive = (purpose: string) =>
    createHmac("sha256", masterSecret)
      .update(`ultima-panel:application-api:${purpose}:v1:${workspaceId}:${productId}${suffix}`)
      .digest("hex");
  const credentials = { hmacKey: derive("hmac"), encryptionKey: derive("aes-256-gcm") };
  credentialCache.set(cacheKey, credentials);
  if (credentialCache.size > CREDENTIAL_CACHE_LIMIT) {
    const oldest = credentialCache.keys().next().value;
    if (oldest !== undefined) credentialCache.delete(oldest);
  }
  return credentials;
}

function deriveApplicationResponseKey(workspaceId: string, productId: string, secretVersion = 0) {
  const masterSecret = getMasterSecret();
  const version = normalizeSecretVersion(secretVersion);
  const cacheKey = `${workspaceId}:${productId}:${version}`;
  const cached = responseKeyCache.get(cacheKey);
  if (cached) return cached;
  const suffix = secretVersionSuffix(version);

  let privateScalar: Buffer | null = null;
  const ecdh = createECDH("prime256v1");
  for (let counter = 0; counter < 32; counter += 1) {
    const candidate = createHmac("sha256", masterSecret)
      .update(`ultima-panel:application-response:p256:v1:${workspaceId}:${productId}${suffix}:${counter}`)
      .digest();
    try {
      ecdh.setPrivateKey(candidate);
      privateScalar = candidate;
      break;
    } catch {
      // Reject the rare out-of-range scalar and try the next derived candidate.
    }
  }
  if (!privateScalar) {
    throw new Error("Could not derive the application response signing key.");
  }

  const publicUncompressed = ecdh.getPublicKey();
  if (publicUncompressed.length !== 65 || publicUncompressed[0] !== 4) {
    throw new Error("Could not derive the application response public key.");
  }
  const privateKey = createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: publicUncompressed.subarray(1, 33).toString("base64url"),
      y: publicUncompressed.subarray(33, 65).toString("base64url"),
      d: privateScalar.toString("base64url"),
    },
    format: "jwk",
  });
  const publicKeySpki = createPublicKey(privateKey)
    .export({ format: "der", type: "spki" })
    .toString("base64url");
  const entry = { privateKey, publicKeySpki };
  responseKeyCache.set(cacheKey, entry);
  if (responseKeyCache.size > CREDENTIAL_CACHE_LIMIT) {
    const oldest = responseKeyCache.keys().next().value;
    if (oldest !== undefined) responseKeyCache.delete(oldest);
  }
  return entry;
}

export function deriveApplicationResponsePublicKey(
  workspaceId: string,
  productId: string,
  secretVersion = 0,
): string {
  return deriveApplicationResponseKey(workspaceId, productId, secretVersion).publicKeySpki;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function responseSignatureHeaders(
  body: string,
  product: ApplicationProductConfig,
  pathname: string,
  requestNonce: string,
) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = /^[A-Za-z0-9_-]{16,64}$/.test(requestNonce) ? requestNonce : "";
  const canonical = [
    "ultima-response-v1",
    "POST",
    pathname,
    timestamp,
    nonce,
    sha256Hex(body),
  ].join("\n");
  const { privateKey } = deriveApplicationResponseKey(
    product.workspaceId,
    product.id,
    product.secretVersion,
  );
  const signature = cryptoSign("sha256", Buffer.from(canonical, "utf8"), {
    key: privateKey,
    dsaEncoding: "der",
  }).toString("base64url");
  return {
    "x-ultima-response-timestamp": timestamp,
    "x-ultima-response-nonce": nonce,
    "x-ultima-response-signature": signature,
  };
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
  product: ApplicationProductConfig,
  rawBody: string,
): Promise<ApplicationSecurityResult> {
  let credentials: ReturnType<typeof deriveApplicationCredentials>;
  try {
    credentials = deriveApplicationCredentials(product.workspaceId, product.id, product.secretVersion);
  } catch (error) {
    return {
      ok: false,
      code: "api_protection_unavailable",
      message: error instanceof Error ? error.message : "Application API protection is unavailable.",
      status: 503,
    };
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
    hmacKey: credentials.hmacKey,
    encryptionKey: credentials.encryptionKey,
    requireHmac: true,
    requireEncryption: product.requireEncryption,
    nowSeconds,
  });

  if (result.timestamp && result.nonce) {
    const claimed = await consumeOnce(`application-nonce:${product.id}:${result.nonce}`);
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
  product: ApplicationProductConfig,
  pathname: string,
  status = 200,
  requestNonce = "",
) {
  const bodyObject = product.requireEncryption
    ? encryptApplicationPayload(
        payload,
        deriveApplicationCredentials(product.workspaceId, product.id, product.secretVersion).encryptionKey,
        pathname,
        "response",
      )
    : payload;
  const body = JSON.stringify(bodyObject);
  const signingHeaders = responseSignatureHeaders(body, product, pathname, requestNonce);
  return new Response(body, {
    status,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type, x-ultima-timestamp, x-ultima-nonce, x-ultima-signature",
      "access-control-expose-headers":
        "x-ultima-response-timestamp, x-ultima-response-nonce, x-ultima-response-signature",
      "cache-control": "no-store",
      "content-type": "application/json",
      ...signingHeaders,
    },
  });
}
