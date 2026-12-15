import { createHash, createHmac } from "node:crypto";

export function deriveLegacyKuroSecret(workspaceId: string, productId: string): string {
  const masterSecret = process.env.APPLICATION_API_SECRET || process.env.KEY_ENCRYPTION_SECRET;
  if (!masterSecret) {
    throw new Error(
      "Legacy Kuro compatibility requires APPLICATION_API_SECRET (or KEY_ENCRYPTION_SECRET) to be configured on this server.",
    );
  }
  return createHmac("sha256", masterSecret)
    .update(`ultima-panel:kuro-legacy:v1:${workspaceId}:${productId}`)
    .digest("hex");
}

export function legacyKuroToken(game: string, key: string, serial: string, secret: string): string {
  return createHash("md5").update(`${game}-${key}-${serial}-${secret}`).digest("hex");
}
