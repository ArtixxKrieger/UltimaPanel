import { eq } from "drizzle-orm";
import QRCode from "qrcode";
import { db, dbRead } from "@/lib/db";
import { panelTwoFactor } from "@/lib/db/schema";
import { decryptSecret, encryptSecret } from "@/lib/keys";
import { buildTotpUri, generateTotpSecret } from "@/lib/totp";

export type TwoFactorSetupPayload = {
  secret: string;
  uri: string;
  qr: string;
};

async function buildPayload(secret: string, email: string): Promise<TwoFactorSetupPayload> {
  const uri = buildTotpUri(secret, email);
  const qr = await QRCode.toDataURL(uri, {
    width: 220,
    margin: 1,
    color: { dark: "#0b0d0f", light: "#ffffff" },
  });
  return { secret, uri, qr };
}

export async function createOrResumeTwoFactorSetup(
  userId: string,
  email: string,
): Promise<{ alreadyEnabled: boolean; payload?: TwoFactorSetupPayload }> {
  const existing = await dbRead.query.panelTwoFactor.findFirst({
    where: eq(panelTwoFactor.userId, userId),
    columns: { secretCipher: true, enabledAt: true },
  });

  if (existing?.enabledAt) return { alreadyEnabled: true };

  if (existing) {
    return { alreadyEnabled: false, payload: await buildPayload(decryptSecret(existing.secretCipher), email) };
  }

  const secret = generateTotpSecret();
  const now = new Date();
  await db
    .insert(panelTwoFactor)
    .values({
      userId,
      secretCipher: encryptSecret(secret),
      enabledAt: null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({ target: panelTwoFactor.userId });
  const saved = await dbRead.query.panelTwoFactor.findFirst({
    where: eq(panelTwoFactor.userId, userId),
    columns: { secretCipher: true, enabledAt: true },
  });
  if (!saved) throw new Error("Could not persist the two-factor setup.");
  if (saved.enabledAt) return { alreadyEnabled: true };
  return { alreadyEnabled: false, payload: await buildPayload(decryptSecret(saved.secretCipher), email) };
}

export async function getPendingTwoFactorSetup(userId: string, email: string): Promise<TwoFactorSetupPayload | null> {
  const existing = await dbRead.query.panelTwoFactor.findFirst({
    where: eq(panelTwoFactor.userId, userId),
    columns: { secretCipher: true, enabledAt: true },
  });
  if (!existing || existing.enabledAt) return null;
  return buildPayload(decryptSecret(existing.secretCipher), email);
}
