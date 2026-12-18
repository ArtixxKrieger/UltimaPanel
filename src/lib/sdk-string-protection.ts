import { createCipheriv, createHmac, randomBytes } from "node:crypto";
import type { SdkStringKdf, SdkStringProtectionProfile } from "./sdk-templates";

export type SdkProtectedStringPurpose =
  | "validate-url"
  | "heartbeat-url"
  | "validate-path"
  | "heartbeat-path"
  | "connect-url";

export const SDK_PROTECTED_STRING_VERSION = "ultima-sdk-string:v2";

const KDF_ALGORITHMS: SdkStringKdf[] = ["sha256", "sha384", "sha512"];

function masterSecret() {
  const secret = process.env.APPLICATION_API_SECRET || process.env.KEY_ENCRYPTION_SECRET;
  if (!secret) {
    throw new Error("SDK string protection requires APPLICATION_API_SECRET (or KEY_ENCRYPTION_SECRET).");
  }
  return secret;
}

function normalizeSecretVersion(secretVersion: number) {
  return Number.isFinite(secretVersion) ? Math.max(0, Math.trunc(secretVersion)) : 0;
}

function xorHex(left: string, right: string) {
  const leftBytes = Buffer.from(left, "hex");
  const rightBytes = Buffer.from(right, "hex");
  if (leftBytes.length !== rightBytes.length) {
    throw new Error("SDK string key shares must have the same length.");
  }
  return Buffer.from(leftBytes.map((byte, index) => byte ^ rightBytes[index])).toString("hex");
}

function packProfileToken(profile: Omit<SdkStringProtectionProfile, "token" | "suffix">) {
  const kdfIndex = KDF_ALGORITHMS.indexOf(profile.kdf);
  if (kdfIndex < 0) throw new Error("Unsupported SDK string KDF.");
  const bytes = Buffer.alloc(99);
  bytes[0] = 1;
  bytes[1] = kdfIndex;
  bytes[2] = profile.rotation & 7;
  Buffer.from(profile.label, "hex").copy(bytes, 3);
  Buffer.from(profile.maskHex, "hex").copy(bytes, 19);
  Buffer.from(profile.keyShareAHex, "hex").copy(bytes, 35);
  Buffer.from(profile.keyShareBHex, "hex").copy(bytes, 67);
  return bytes.toString("base64url");
}

export function deriveSdkStringProtectionProfile(
  workspaceId: string,
  productId: string,
  secretVersion = 0,
): SdkStringProtectionProfile {
  const version = normalizeSecretVersion(secretVersion);
  const versionSuffix = version > 0 ? `:v${version}` : "";
  const seed = createHmac("sha256", masterSecret())
    .update(`ultima-panel:sdk-string-profile:v2:${workspaceId}:${productId}${versionSuffix}`)
    .digest();
  const derive = (label: string) => createHmac("sha256", seed).update(label).digest();
  const key = derive("key");
  const keyShareA = derive("key-share-a");
  const keyShareB = Buffer.from(key.map((byte, index) => byte ^ keyShareA[index]));
  const base = {
    keyShareAHex: keyShareA.toString("hex"),
    keyShareBHex: keyShareB.toString("hex"),
    label: derive("label").subarray(0, 16).toString("hex"),
    maskHex: derive("mask").subarray(0, 16).toString("hex"),
    rotation: seed[0] % 8,
    kdf: KDF_ALGORITHMS[seed[1] % KDF_ALGORITHMS.length],
  };
  return {
    ...base,
    token: packProfileToken(base),
    suffix: base.label.slice(0, 8),
  };
}

export function sdkProtectedStringAad(
  profile: SdkStringProtectionProfile,
  productSlug: string,
  purpose: SdkProtectedStringPurpose,
): string {
  return `${SDK_PROTECTED_STRING_VERSION}:${profile.label}:${productSlug}:${purpose}`;
}

export function protectSdkString(
  value: string,
  options: {
    profile: SdkStringProtectionProfile;
    productSlug: string;
    purpose: SdkProtectedStringPurpose;
  },
): string {
  const { profile, productSlug, purpose } = options;
  if (!value) throw new Error("SDK string protection cannot encrypt an empty value.");
  const aad = Buffer.from(sdkProtectedStringAad(profile, productSlug, purpose), "utf8");
  const key = Buffer.from(xorHex(profile.keyShareAHex, profile.keyShareBHex), "hex");
  const derived = createHmac(profile.kdf, key).update(aad).digest().subarray(0, 32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", derived, iv, { authTagLength: 16 });
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const blob = Buffer.concat([iv, ciphertext, tag]);
  const mask = Buffer.from(profile.maskHex, "hex");
  const transformed = Buffer.alloc(blob.length);
  for (let index = 0; index < blob.length; index += 1) {
    const masked = blob[index] ^ mask[index % mask.length];
    transformed[index] = rotateLeft(masked, profile.rotation);
  }
  return transformed.toString("base64url");
}

function rotateLeft(value: number, amount: number) {
  const shift = amount & 7;
  if (shift === 0) return value & 0xff;
  return ((value << shift) | (value >> (8 - shift))) & 0xff;
}
