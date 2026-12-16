import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt } from "node:crypto";
import { UserError } from "@/lib/user-error";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const GROUPS = 4;
const GROUP_LENGTH = 5;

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
  const secret = process.env.LICENSE_KEY_ENCRYPTION_SECRET || process.env.KEY_ENCRYPTION_SECRET;
  if (!secret) {
    throw new UserError(
      "Key encryption is not configured on this server. Set LICENSE_KEY_ENCRYPTION_SECRET (or KEY_ENCRYPTION_SECRET) in the server environment and restart or redeploy.",
    );
  }
  return createHash("sha256").update(secret).digest();
}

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
    throw new UserError("Stored key data could not be decrypted.");
  }
  try {
    const iv = Buffer.from(ivPart, "base64url");
    const tag = Buffer.from(tagPart, "base64url");
    const data = Buffer.from(dataPart, "base64url");
    if (iv.length !== 12 || tag.length !== 16) {
      throw new UserError("Stored key data could not be decrypted.");
    }
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError("Stored key data could not be decrypted.");
  }
}
