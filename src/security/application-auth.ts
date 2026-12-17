// >>> rust-anything: verify-application-request-rs is on. `rust-anything disable ../../rust/verify-application-request-rs` removes this block.
// @ts-ignore
const __rustAnything_verify_application_request_rs = ((p) => p && p.env.RUST_ANYTHING_MODE !== 'old' && p.env.RUST_ANYTHING_UNIT_VERIFY_APPLICATION_REQUEST !== 'original' && (() => { try { const m = p.getBuiltinModule('node:module'); const path = p.getBuiltinModule('node:path'); const candidates = [path.join(p.cwd(), 'rust/verify-application-request-rs/index.cjs')]; try { const url = import.meta.url; if (typeof url === 'string' && url.startsWith('file:')) candidates.push(path.join(path.dirname(p.getBuiltinModule('node:url').fileURLToPath(url)), '../../rust/verify-application-request-rs/index.cjs')) } catch {} let lastError; for (const at of candidates) { try { return m.createRequire(at)(at) } catch (error) { lastError = error } } throw lastError } catch (e) { if (p.env.RUST_ANYTHING_MODE === 'new') throw e } })())(globalThis.process)
// @ts-ignore
if (__rustAnything_verify_application_request_rs) { verifyApplicationRequest = __rustAnything_verify_application_request_rs.verifyApplicationRequest }
// <<< rust-anything: verify-application-request-rs
import { createDecipheriv, createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const envelopeSchema = z.object({
  v: z.literal(1),
  iv: z.string().regex(/^[A-Za-z0-9_-]+$/).max(64),
  ciphertext: z.string().regex(/^[A-Za-z0-9_-]*$/).max(48_000),
  tag: z.string().regex(/^[A-Za-z0-9_-]+$/).max(64),
});

export type ApplicationAuthInput = {
  method: string;
  pathname: string;
  headerTimestamp: string;
  headerNonce: string;
  headerSignature: string;
  rawBody: string;
  hmacKey: string;
  encryptionKey: string;
  requireHmac: boolean;
  requireEncryption: boolean;
  nowSeconds: number;
};

export type ApplicationAuthResult =
  | { ok: true; payload: unknown; timestamp: string; nonce: string }
  | {
      ok: false;
      code: string;
      message: string;
      status: number;
      serverTime?: number;
      timestamp?: string;
      nonce?: string;
    };

function applicationAad(pathname: string, direction: "request" | "response") {
  return Buffer.from(`POST\n${pathname}\n${direction}`, "utf8");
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

function hasLoneSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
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

export function verifyApplicationRequest(input: ApplicationAuthInput): ApplicationAuthResult {
  let verifiedTimestamp = "";
  let verifiedNonce = "";

  if (input.requireHmac) {
    const headerAuthValid = signatureFormatValid(
      input.headerTimestamp,
      input.headerNonce,
      input.headerSignature,
      input.nowSeconds,
    );
    const bodyAuth = readBodyAuthFields(input.rawBody);
    const bodyAuthFieldsWellFormed =
      bodyAuth !== null &&
      !hasLoneSurrogate(bodyAuth.key) &&
      !hasLoneSurrogate(bodyAuth.hwid) &&
      !hasLoneSurrogate(bodyAuth.product) &&
      !hasLoneSurrogate(bodyAuth.appVersion);
    const bodyAuthValid =
      bodyAuth !== null &&
      bodyAuthFieldsWellFormed &&
      signatureFormatValid(bodyAuth.timestamp, bodyAuth.nonce, bodyAuth.signature, input.nowSeconds);

    if (!headerAuthValid && !bodyAuthValid) {
      return {
        ok: false,
        code: "signature_required",
        message: "A current HMAC signature, timestamp, and unique nonce are required.",
        status: 401,
        serverTime: input.nowSeconds,
      };
    }

    let verified: { timestamp: string; nonce: string } | null = null;
    if (headerAuthValid) {
      const expected = requestSignature(
        input.method,
        input.pathname,
        input.headerTimestamp,
        input.headerNonce,
        input.rawBody,
        input.hmacKey,
      );
      const received = Buffer.from(input.headerSignature, "hex");
      if (received.length === expected.length && timingSafeEqual(received, expected)) {
        verified = { timestamp: input.headerTimestamp, nonce: input.headerNonce };
      }
    }
    if (!verified && bodyAuthValid && bodyAuth) {
      const expected = bodyFieldSignature(
        input.method,
        input.pathname,
        bodyAuth.timestamp,
        bodyAuth.nonce,
        bodyAuth,
        input.hmacKey,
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
        serverTime: input.nowSeconds,
      };
    }
    verifiedTimestamp = verified.timestamp;
    verifiedNonce = verified.nonce;
  }

  let rawPayload: unknown;
  try {
    rawPayload = JSON.parse(input.rawBody) as unknown;
    if (input.requireEncryption) {
      rawPayload = decryptApplicationPayload(rawPayload, input.encryptionKey, input.pathname, "request");
    }
  } catch {
    return {
      ok: false,
      code: input.requireEncryption ? "invalid_encrypted_payload" : "bad_request",
      message: input.requireEncryption
        ? "The request must contain a valid AES-256-GCM envelope."
        : "Expected a JSON body.",
      status: 400,
      ...(verifiedNonce ? { timestamp: verifiedTimestamp, nonce: verifiedNonce } : {}),
    };
  }
  return { ok: true, payload: rawPayload, timestamp: verifiedTimestamp, nonce: verifiedNonce };
}
