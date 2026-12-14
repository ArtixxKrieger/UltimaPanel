import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt } from "node:crypto";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const GROUPS = 4;
const GROUP_LENGTH = 5;

/** Cryptographically random, human-transcribable key: PREFIX-XXXXX-XXXXX-XXXXX-XXXXX */
export function generateLicenseKey(prefix = "ULTA"): string {
  let key = prefix.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || "ULTA";
  for (let group = 0; group < GROUPS; group += 1) {
    let chunk = "";
    for (let i = 0; i < GROUP_LENGTH; i += 1) {
      chunk += ALPHABET[randomInt(ALPHABET.length)];
    }
    key += `-${chunk}`;
  }
  return key;
}

export function normalizeKey(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function hashKey(raw: string): string {
  return createHash("sha256").update(normalizeKey(raw)).digest("hex");
}

export function keyPreview(raw: string): string {
  const upper = raw.toUpperCase();
  return `${upper.slice(0, 10)}…${upper.slice(-5)}`;
}

function encryptionKey(): Buffer {
  const secret = process.env.KEY_ENCRYPTION_SECRET;
  if (!secret) {
    throw new Error("KEY_ENCRYPTION_SECRET is not set");
  }
  return createHash("sha256").update(secret).digest();
}

/** AES-256-GCM: iv.tag.ciphertext, all base64url. */
export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(
    ".",
  );
}

export function decryptSecret(payload: string): string {
  const [ivPart, tagPart, dataPart] = payload.split(".");
  if (!ivPart || !tagPart || !dataPart) {
    throw new Error("Malformed encrypted payload");
  }
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivPart, "base64url"));
  decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataPart, "base64url")), decipher.final()]).toString("utf8");
}

export function generateApiKey(): string {
  return `rk_${randomBytes(24).toString("base64url")}`;
}

export function apiKeyPreview(raw: string): string {
  return `${raw.slice(0, 8)}…${raw.slice(-4)}`;
}

export function hashApiKey(raw: string): string {
  return createHash("sha256").update(raw.trim()).digest("hex");
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
