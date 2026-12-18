import { createCipheriv, createHmac, randomBytes } from "node:crypto";

export type SdkProtectedStringPurpose =
  | "validate-url"
  | "heartbeat-url"
  | "validate-path"
  | "heartbeat-path"
  | "connect-url";

export const SDK_PROTECTED_STRING_VERSION = "ultima-sdk-string:v1";

export function sdkProtectedStringAad(
  productSlug: string,
  purpose: SdkProtectedStringPurpose,
): string {
  return `${SDK_PROTECTED_STRING_VERSION}:${productSlug}:${purpose}`;
}

export function protectSdkString(
  value: string,
  options: {
    keyMaterialHex: string;
    productSlug: string;
    purpose: SdkProtectedStringPurpose;
  },
): string {
  const { keyMaterialHex, productSlug, purpose } = options;
  if (!/^[a-f0-9]{64}$/i.test(keyMaterialHex)) {
    throw new Error("SDK string protection requires 32-byte key material.");
  }
  if (!value) {
    throw new Error("SDK string protection cannot encrypt an empty value.");
  }
  const aad = Buffer.from(sdkProtectedStringAad(productSlug, purpose), "utf8");
  const key = createHmac("sha256", Buffer.from(keyMaterialHex, "hex")).update(aad).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, ciphertext, tag]).toString("base64url");
}
