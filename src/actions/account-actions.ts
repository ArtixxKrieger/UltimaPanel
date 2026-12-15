"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { createOwnerWorkspace, getPanelMembership, isTwoFactorEnabled, requirePanelAccess } from "@/lib/admin";
import { validOtpCode, errorMessage, type ActionResult } from "@/lib/action-shared";
import { auth, getSessionUser } from "@/lib/auth/server";
import QRCode from "qrcode";
import { logAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { panelSessions, panelTwoFactor } from "@/lib/db/schema";
import { decryptSecret, encryptSecret } from "@/lib/keys";
import { rateLimit } from "@/lib/rate-limit";
import { buildTotpUri, generateTotpSecret, verifyTotp } from "@/lib/totp";

export async function bindPanelSessionAction(): Promise<ActionResult> {
  try {
    const user = await getSessionUser();
    if (!user) return { ok: false, message: "Sign in first." };
    if (!(await getPanelMembership(user))) await createOwnerWorkspace(user);
    const { data } = await auth.getSession();
    const sessionId = data?.session?.id;
    if (!sessionId) return { ok: false, message: "Could not verify the login session. Try again." };
    const requiresTwoFactor = await isTwoFactorEnabled(user.id);
    const now = new Date();
    const verifiedAt = requiresTwoFactor ? null : now;
    await db
      .insert(panelSessions)
      .values({ userId: user.id, sessionId, twoFactorVerifiedAt: verifiedAt, updatedAt: now })
      .onConflictDoUpdate({
        target: panelSessions.userId,
        set: { sessionId, twoFactorVerifiedAt: verifiedAt, updatedAt: now },
      });
    return { ok: true, requiresTwoFactor };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function beginTwoFactorSetupAction(): Promise<ActionResult> {
  try {
    const context = await requirePanelAccess();
    const limit = await rateLimit(`two-factor:setup:${context.user.id}`, 10, 60);
    if (!limit.allowed) return { ok: false, message: "Too many setup attempts. Wait a minute and try again." };
    const existing = await db.query.panelTwoFactor.findFirst({
      where: eq(panelTwoFactor.userId, context.user.id),
      columns: { enabledAt: true },
    });
    if (existing?.enabledAt) {
      return { ok: false, message: "Two-factor authentication is already enabled." };
    }
    const secret = generateTotpSecret();
    const now = new Date();
    await db
      .insert(panelTwoFactor)
      .values({
        userId: context.user.id,
        secretCipher: encryptSecret(secret),
        enabledAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: panelTwoFactor.userId,
        set: { secretCipher: encryptSecret(secret), enabledAt: null, updatedAt: now },
      });
    const uri = buildTotpUri(secret, context.user.email);
    const twoFactorQr = await QRCode.toDataURL(uri, {
      width: 220,
      margin: 1,
      color: { dark: "#0b0d0f", light: "#ffffff" },
    });
    return {
      ok: true,
      message: "Secret generated. Scan the QR code or add the secret to your authenticator app, then enter the 6-digit code.",
      twoFactorSecret: secret,
      twoFactorUri: uri,
      twoFactorQr,
    };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function enableTwoFactorAction(input: { code: string }): Promise<ActionResult> {
  try {
    const context = await requirePanelAccess();
    const limit = await rateLimit(`two-factor:enable:${context.user.id}`, 8, 60);
    if (!limit.allowed) return { ok: false, message: "Too many verification attempts. Wait a minute and try again." };
    const code = validOtpCode(input.code);
    if (!code) return { ok: false, message: "Enter the 6-digit code from your authenticator app." };

    const record = await db.query.panelTwoFactor.findFirst({
      where: eq(panelTwoFactor.userId, context.user.id),
      columns: { secretCipher: true, enabledAt: true },
    });
    if (!record) return { ok: false, message: "Start 2FA setup first." };
    if (record.enabledAt) return { ok: false, message: "Two-factor authentication is already enabled." };
    if (!verifyTotp(decryptSecret(record.secretCipher), code)) {
      return { ok: false, message: "Invalid verification code. Check your authenticator app and try again." };
    }

    const now = new Date();
    await db
      .update(panelTwoFactor)
      .set({ enabledAt: now, updatedAt: now })
      .where(eq(panelTwoFactor.userId, context.user.id));
    await db
      .update(panelSessions)
      .set({ twoFactorVerifiedAt: now, updatedAt: now })
      .where(eq(panelSessions.userId, context.user.id));
    await logAudit({
      workspaceId: context.workspaceId,
      actorType: context.role === "reseller" ? "reseller" : "admin",
      actorId: context.user.id,
      actorLabel: context.user.email,
      action: "two_factor.enabled",
      targetType: "user",
      targetId: context.user.id,
    });
    return { ok: true, message: "Two-factor authentication enabled." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function disableTwoFactorAction(input: { code: string }): Promise<ActionResult> {
  try {
    const context = await requirePanelAccess();
    const limit = await rateLimit(`two-factor:disable:${context.user.id}`, 8, 60);
    if (!limit.allowed) return { ok: false, message: "Too many verification attempts. Wait a minute and try again." };
    const code = validOtpCode(input.code);
    if (!code) return { ok: false, message: "Enter the 6-digit code from your authenticator app." };

    const record = await db.query.panelTwoFactor.findFirst({
      where: eq(panelTwoFactor.userId, context.user.id),
      columns: { secretCipher: true, enabledAt: true },
    });
    if (!record?.enabledAt) return { ok: false, message: "Two-factor authentication is not enabled." };
    if (!verifyTotp(decryptSecret(record.secretCipher), code)) {
      return { ok: false, message: "Invalid verification code." };
    }

    await db.delete(panelTwoFactor).where(eq(panelTwoFactor.userId, context.user.id));
    await db
      .update(panelSessions)
      .set({ twoFactorVerifiedAt: null, updatedAt: new Date() })
      .where(eq(panelSessions.userId, context.user.id));
    await logAudit({
      workspaceId: context.workspaceId,
      actorType: context.role === "reseller" ? "reseller" : "admin",
      actorId: context.user.id,
      actorLabel: context.user.email,
      action: "two_factor.disabled",
      targetType: "user",
      targetId: context.user.id,
    });
    return { ok: true, message: "Two-factor authentication disabled." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function verifyTwoFactorLoginAction(input: { code: string }): Promise<ActionResult> {
  try {
    const user = await getSessionUser();
    if (!user) return { ok: false, message: "Sign in required." };
    const membership = await getPanelMembership(user);
    if (!membership) return { ok: false, message: "Panel access required." };
    const limit = await rateLimit(`two-factor:login:${user.id}`, 8, 60);
    if (!limit.allowed) return { ok: false, message: "Too many verification attempts. Wait a minute and try again." };
    const code = validOtpCode(input.code);
    if (!code) return { ok: false, message: "Enter the 6-digit code from your authenticator app." };

    const { data } = await auth.getSession();
    const sessionId = data?.session?.id;
    if (!sessionId) return { ok: false, message: "Your login session expired. Sign in again." };
    const panelSession = await db.query.panelSessions.findFirst({
      where: eq(panelSessions.userId, user.id),
      columns: { sessionId: true },
    });
    if (!panelSession || panelSession.sessionId !== sessionId) {
      return { ok: false, message: "Your login session changed. Sign in again." };
    }

    const record = await db.query.panelTwoFactor.findFirst({
      where: eq(panelTwoFactor.userId, user.id),
      columns: { secretCipher: true, enabledAt: true },
    });
    if (!record?.enabledAt) {
      const now = new Date();
      await db
        .update(panelSessions)
        .set({ twoFactorVerifiedAt: now, updatedAt: now })
        .where(and(eq(panelSessions.userId, user.id), eq(panelSessions.sessionId, sessionId)));
      return { ok: true, message: "Two-factor authentication is not enabled." };
    }
    if (!verifyTotp(decryptSecret(record.secretCipher), code)) {
      return { ok: false, message: "Invalid verification code." };
    }

    const now = new Date();
    const [updated] = await db
      .update(panelSessions)
      .set({ twoFactorVerifiedAt: now, updatedAt: now })
      .where(and(eq(panelSessions.userId, user.id), eq(panelSessions.sessionId, sessionId)))
      .returning({ sessionId: panelSessions.sessionId });
    if (!updated) return { ok: false, message: "Your login session changed. Sign in again." };
    await logAudit({
      workspaceId: membership.workspaceId,
      actorType: membership.role === "reseller" ? "reseller" : "admin",
      actorId: user.id,
      actorLabel: user.email,
      action: "two_factor.login_verified",
      targetType: "user",
      targetId: user.id,
    });
    return { ok: true, message: "Verification successful." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function claimAdminAction(): Promise<ActionResult> {
  const user = await getSessionUser();
  if (!user) return { ok: false, message: "Sign in first." };

  try {
    const membership = await createOwnerWorkspace(user);
    if (membership.role !== "owner") return { ok: false, message: "This account already has panel access." };
    await logAudit({
      workspaceId: membership.workspaceId,
      actorType: "admin",
      actorId: user.id,
      actorLabel: user.email,
      action: "admin.claimed",
      targetType: "admin",
      targetId: user.id,
    });
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }

  revalidatePath("/admin");
  return { ok: true, message: "Owner workspace created." };
}
