import { createHash, createHmac } from "node:crypto";

export function deriveLegacyKuroSecret(
  workspaceId: string,
  productId: string,
  secretVersion = 0,
): string {
  const masterSecret = process.env.APPLICATION_API_SECRET || process.env.KEY_ENCRYPTION_SECRET;
  if (!masterSecret) {
    throw new Error(
      "Legacy Kuro compatibility requires APPLICATION_API_SECRET (or KEY_ENCRYPTION_SECRET) to be configured on this server.",
    );
  }
  const version = Number.isFinite(secretVersion) ? Math.max(0, Math.trunc(secretVersion)) : 0;
  const suffix = version > 0 ? `:v${version}` : "";
  return createHmac("sha256", masterSecret)
    .update(`ultima-panel:kuro-legacy:v1:${workspaceId}:${productId}${suffix}`)
    .digest("hex");
}

export function legacyKuroToken(game: string, key: string, serial: string, secret: string): string {
  return createHash("md5").update(`${game}-${key}-${serial}-${secret}`).digest("hex");
}
