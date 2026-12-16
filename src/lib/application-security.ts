import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
import { products } from "@/lib/db/schema";
import { consumeOnce } from "@/lib/rate-limit";

const envelopeSchema = z.object({
  v: z.literal(1),
  iv: z.string().regex(/^[A-Za-z0-9_-]+$/).max(64),
  ciphertext: z.string().regex(/^[A-Za-z0-9_-]*$/).max(48_000),
  tag: z.string().regex(/^[A-Za-z0-9_-]+$/).max(64),
});

export function deriveApplicationCredentials(workspaceId: string, productId: string) {
  const masterSecret = process.env.APPLICATION_API_SECRET || process.env.KEY_ENCRYPTION_SECRET;
  if (!masterSecret) {
    throw new Error("Application API protection requires APPLICATION_API_SECRET (or KEY_ENCRYPTION_SECRET) to be configured.");
  }
  const derive = (purpose: string) =>
    createHmac("sha256", masterSecret)
      .update(`ultima-panel:application-api:${purpose}:v1:${workspaceId}:${productId}`)
      .digest("hex");
  return { hmacKey: derive("hmac"), encryptionKey: derive("aes-256-gcm") };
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

function decryptApplicationPayload(
  value: unknown,
  encryptionKey: string,
  pathname: string,
  direction: "request" | "response",
) {
  const envelope = envelopeSchema.safeParse(value);
  if (!envelope.success) throw new Error("Expected an AES-256-GCM application envelope.");
  const iv = Buffer.from(envelope.data.iv, "base64url");
  const tag = Buffer.from(envelope.data.tag, "base64url");
  const ciphertext = Buffer.from(envelope.data.ciphertext, "base64url");
  if (iv.length !== 12 || tag.length !== 16 || ciphertext.length > 32_768) {
    throw new Error("Invalid encrypted application payload.");
  }
  const decipher = createDecipheriv("aes-256-gcm", Buffer.from(encryptionKey, "hex"), iv);
  decipher.setAAD(applicationAad(pathname, direction));
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  return JSON.parse(plaintext) as unknown;
}

function requestSignature(
  method: string,
  pathname: string,
  timestamp: string,
  nonce: string,
  rawBody: string,
  key: string,
) {
  const bodyHash = createHash("sha256").update(rawBody, "utf8").digest("hex");
  const canonical = `${method.toUpperCase()}\n${pathname}\n${timestamp}\n${nonce}\n${bodyHash}`;
  return createHmac("sha256", Buffer.from(key, "hex")).update(canonical).digest();
}

function encodeCanonicalField(value: string) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (character) => {
    return `%${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`;
  });
}

type BodyAuthFields = {
  timestamp: string;
  nonce: string;
  signature: string;
  key: string;
  hwid: string;
  product: string;
  appVersion: string;
};

function readBodyAuthFields(rawBody: string): BodyAuthFields | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody) as unknown;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const timestamp = typeof record.ultimaTimestamp === "string" ? record.ultimaTimestamp : "";
  const nonce = typeof record.ultimaNonce === "string" ? record.ultimaNonce : "";
  const signature = typeof record.ultimaSignature === "string" ? record.ultimaSignature : "";
  if (!timestamp && !nonce && !signature) return null;
  return {
    timestamp,
    nonce,
    signature,
    key: typeof record.key === "string" ? record.key : "",
    hwid: typeof record.hwid === "string" ? record.hwid : "",
    product: typeof record.product === "string" ? record.product : "",
    appVersion: typeof record.appVersion === "string" ? record.appVersion : "",
  };
}

function bodyFieldSignature(
  method: string,
  pathname: string,
  timestamp: string,
  nonce: string,
  fields: BodyAuthFields,
  key: string,
) {
  const canonical = [
    "BODY",
    method.toUpperCase(),
    pathname,
    timestamp,
    nonce,
    encodeCanonicalField(fields.key),
    encodeCanonicalField(fields.hwid),
    encodeCanonicalField(fields.product),
    encodeCanonicalField(fields.appVersion),
  ].join("\n");
  return createHmac("sha256", Buffer.from(key, "hex")).update(canonical).digest();
}

function signatureFormatValid(timestamp: string, nonce: string, signature: string, nowSeconds: number) {
  const timestampSeconds = Number(timestamp);
  return (
    /^\d{10}$/.test(timestamp) &&
    Number.isSafeInteger(timestampSeconds) &&
    Math.abs(nowSeconds - timestampSeconds) <= 60 &&
    /^[A-Za-z0-9_-]{16,64}$/.test(nonce) &&
    /^[a-f0-9]{64}$/i.test(signature)
  );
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

  if (product.requireHmac) {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const requestUrl = new URL(request.url);
    const headerTimestamp =
      request.headers.get("x-ultima-timestamp") ?? requestUrl.searchParams.get("ultima_timestamp") ?? "";
    const headerNonce =
      request.headers.get("x-ultima-nonce") ?? requestUrl.searchParams.get("ultima_nonce") ?? "";
    const headerSignature =
      request.headers.get("x-ultima-signature") ?? requestUrl.searchParams.get("ultima_signature") ?? "";
    const headerAuthValid = signatureFormatValid(
      headerTimestamp,
      headerNonce,
      headerSignature,
      nowSeconds,
    );
    const bodyAuth = readBodyAuthFields(rawBody);
    const bodyAuthValid =
      bodyAuth !== null &&
      signatureFormatValid(bodyAuth.timestamp, bodyAuth.nonce, bodyAuth.signature, nowSeconds);

    if (!headerAuthValid && !bodyAuthValid) {
      return {
        ok: false,
        code: "signature_required",
        message: "A current HMAC signature, timestamp, and unique nonce are required.",
        status: 401,
        serverTime: nowSeconds,
      };
    }

    let verified: { timestamp: string; nonce: string } | null = null;
    if (headerAuthValid) {
      const expected = requestSignature(
        request.method,
        requestUrl.pathname,
        headerTimestamp,
        headerNonce,
        rawBody,
        credentials!.hmacKey,
      );
      const received = Buffer.from(headerSignature, "hex");
      if (received.length === expected.length && timingSafeEqual(received, expected)) {
        verified = { timestamp: headerTimestamp, nonce: headerNonce };
      }
    }
    if (!verified && bodyAuthValid && bodyAuth) {
      const expected = bodyFieldSignature(
        request.method,
        requestUrl.pathname,
        bodyAuth.timestamp,
        bodyAuth.nonce,
        bodyAuth,
        credentials!.hmacKey,
      );
      const received = Buffer.from(bodyAuth.signature, "hex");
      if (received.length === expected.length && timingSafeEqual(received, expected)) {
        verified = { timestamp: bodyAuth.timestamp, nonce: bodyAuth.nonce };
      }
    }
    if (!verified) {
      return {
        ok: false,
        code: "invalid_signature",
        message: "The request signature is invalid.",
        status: 401,
        serverTime: nowSeconds,
      };
    }

    const claimed = await consumeOnce(
      `application-nonce:${product.id}:${verified.nonce}`,
      new Date(Number(verified.timestamp) * 1000),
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

  let rawPayload: unknown;
  try {
    rawPayload = JSON.parse(rawBody) as unknown;
    if (product.requireEncryption) {
      rawPayload = decryptApplicationPayload(
        rawPayload,
        credentials!.encryptionKey,
        new URL(request.url).pathname,
        "request",
      );
    }
  } catch {
    return {
      ok: false,
      code: product.requireEncryption ? "invalid_encrypted_payload" : "bad_request",
      message: product.requireEncryption
        ? "The request must contain a valid AES-256-GCM envelope."
        : "Expected a JSON body.",
      status: 400,
    };
  }
  return { ok: true, payload: rawPayload };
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
