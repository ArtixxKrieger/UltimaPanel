import { createHash, createHmac, randomBytes, randomInt, scryptSync, timingSafeEqual } from "node:crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_SECONDS = 30;
const DIGITS = 6;

export function generateTotpSecret(byteLength = 20): string {
  const buffer = randomBytes(byteLength);
  let bits = 0;
  let value = 0;
  let output = "";

  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const character of clean) {
    const index = BASE32_ALPHABET.indexOf(character);
    if (index < 0) return Buffer.alloc(0);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function hotp(secret: Buffer, counter: number): string {
  const message = Buffer.alloc(8);
  message.writeUInt32BE(Math.floor(counter / 0x1_0000_0000), 0);
  message.writeUInt32BE(counter >>> 0, 4);
  const digest = createHmac("sha1", secret).update(message).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 10 ** DIGITS).padStart(DIGITS, "0");
}

export function verifyTotpStep(secret: string, code: string, window = 1): number | null {
  const normalized = code.trim();
  if (!/^\d{6}$/.test(normalized)) return null;

  const key = decodeBase32(secret);
  if (!key.length) return null;

  const step = Math.floor(Date.now() / 1000 / STEP_SECONDS);
  const submitted = Buffer.from(normalized);
  for (let offset = -window; offset <= window; offset += 1) {
    const expected = Buffer.from(hotp(key, step + offset));
    if (submitted.length === expected.length && timingSafeEqual(submitted, expected)) {
      return step + offset;
    }
  }
  return null;
}

const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const RECOVERY_CODE_LENGTH = 16;
const RECOVERY_SALT_BYTES = 16;
const RECOVERY_KEY_BYTES = 32;
const RECOVERY_SCRYPT_OPTIONS = { N: 16_384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let index = 0; index < count; index += 1) {
    let raw = "";
    for (let i = 0; i < RECOVERY_CODE_LENGTH; i += 1) {
      raw += RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)];
    }
    codes.push(raw.match(/.{1,4}/g)?.join("-") ?? raw);
  }
  return codes;
}

export function hashRecoveryCode(code: string): string {
  const normalized = normalizeRecoveryCode(code);
  const salt = randomBytes(RECOVERY_SALT_BYTES);
  const derived = scryptSync(normalized, salt, RECOVERY_KEY_BYTES, RECOVERY_SCRYPT_OPTIONS);
  return `scrypt$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

export function verifyRecoveryCode(code: string, storedHash: string): boolean {
  const normalized = normalizeRecoveryCode(code);
  if (!normalized) return false;
  if (storedHash.startsWith("scrypt$")) {
    const [prefix, saltPart, hashPart] = storedHash.split("$");
    if (prefix !== "scrypt" || !saltPart || !hashPart) return false;
    try {
      const salt = Buffer.from(saltPart, "base64url");
      const expected = Buffer.from(hashPart, "base64url");
      if (salt.length !== RECOVERY_SALT_BYTES || expected.length !== RECOVERY_KEY_BYTES) return false;
      const derived = scryptSync(normalized, salt, expected.length, RECOVERY_SCRYPT_OPTIONS);
      return derived.length === expected.length && timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }
  if (/^[a-f0-9]{64}$/i.test(storedHash)) {
    const expected = Buffer.from(storedHash, "hex");
    const derived = createHash("sha256").update(normalized).digest();
    return expected.length === derived.length && timingSafeEqual(expected, derived);
  }
  return false;
}

export function buildTotpUri(secret: string, email: string, issuer = "Ultima Panel"): string {
  const label = encodeURIComponent(`${issuer}:${email}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}
