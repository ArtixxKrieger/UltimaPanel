"use server";

import { and, eq, isNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { createOwnerWorkspace, getPanelMembership, isTwoFactorEnabled, requirePanelAccess } from "@/lib/admin";
import { validOtpCode, errorMessage, type ActionResult } from "@/lib/action-shared";
import { getSessionContext, getSessionUser } from "@/lib/auth/server";
import { logAudit } from "@/lib/audit";
import { db, dbRead } from "@/lib/db";
import { panelSessions, panelTwoFactor } from "@/lib/db/schema";
import { decryptSecret } from "@/lib/keys";
import { rateLimit } from "@/lib/rate-limit";
import { createOrResumeTwoFactorSetup } from "@/lib/two-factor-setup";
import { generateRecoveryCodes, hashRecoveryCode, normalizeRecoveryCode, verifyRecoveryCode, verifyTotpStep } from "@/lib/totp";

async function consumeSecondFactor(
  userId: string,
  secretCipher: string,
  rawCode: string,
): Promise<{ ok: boolean; usedRecovery: boolean }> {
  const normalized = rawCode.trim();
  if (/^\d{6}$/.test(normalized)) {
    const step = verifyTotpStep(decryptSecret(secretCipher), normalized);
    if (step === null) return { ok: false, usedRecovery: false };
    const result = await db.execute<{ user_id: string }>(sql`
      UPDATE panel_two_factor
      SET last_used_step = ${step}, updated_at = now()
      WHERE user_id = ${userId}
        AND enabled_at IS NOT NULL
        AND (last_used_step IS NULL OR last_used_step < ${step})
      RETURNING user_id
    `);
    return { ok: result.rows.length > 0, usedRecovery: false };
  }

  const recovery = normalizeRecoveryCode(normalized);
  if (recovery.length >= 8 && recovery.length <= 32) {
    const record = await dbRead.query.panelTwoFactor.findFirst({
      where: eq(panelTwoFactor.userId, userId),
      columns: { recoveryCodeHashes: true },
    });
    const matched = record?.recoveryCodeHashes?.find((hash) => verifyRecoveryCode(recovery, hash));
    if (!matched) return { ok: false, usedRecovery: false };
    const result = await db.execute<{ user_id: string }>(sql`
      UPDATE panel_two_factor
      SET recovery_code_hashes = array_remove(recovery_code_hashes, ${matched}::text),
          updated_at = now()
      WHERE user_id = ${userId}
        AND enabled_at IS NOT NULL
        AND recovery_code_hashes IS NOT NULL
        AND ${matched}::text = ANY(recovery_code_hashes)
      RETURNING user_id
    `);
    return { ok: result.rows.length > 0, usedRecovery: true };
  }

  return { ok: false, usedRecovery: false };
}
export async function bindPanelSessionAction(): Promise<ActionResult> {
  try {
    const { user, sessionId, sessionCreatedAt } = await getSessionContext();
    if (!user) return { ok: false, message: "Sign in first." };
    if (!user.emailVerified) {
      return {
        ok: false,
        requiresEmailVerification: true,
        message: "Verify your email address before continuing.",
      };
    }
    if (!sessionId) return { ok: false, message: "Could not verify the login session. Try again." };
    const [membership, requiresTwoFactor] = await Promise.all([
      getPanelMembership(user),
      isTwoFactorEnabled(user.id),
    ]);
    if (!membership) await createOwnerWorkspace(user);
    const now = new Date();
    const verifiedAt = requiresTwoFactor ? null : now;
    const createdAt = sessionCreatedAt instanceof Date ? sessionCreatedAt : new Date(sessionCreatedAt ?? 0);
    const canReplaceSession = Number.isFinite(createdAt.getTime());
    const setWhere = canReplaceSession
      ? sql`${panelSessions.sessionId} = ${sessionId} OR ${panelSessions.updatedAt} < ${createdAt}`
      : sql`${panelSessions.sessionId} = ${sessionId}`;
    const [saved] = await db
      .insert(panelSessions)
      .values({ userId: user.id, sessionId, twoFactorVerifiedAt: verifiedAt, updatedAt: now })
      .onConflictDoUpdate({
        target: panelSessions.userId,
        set: { sessionId, twoFactorVerifiedAt: verifiedAt, updatedAt: now },
        setWhere,
      })
      .returning({ sessionId: panelSessions.sessionId });
    if (!saved) {
      return {
        ok: false,
        message: "You were signed out because this account is active on another device.",
      };
    }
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
    const result = await createOrResumeTwoFactorSetup(context.user.id, context.user.email);
    if (result.alreadyEnabled) {
      return { ok: false, message: "Two-factor authentication is already enabled." };
    }
    return {
      ok: true,
      message: "Scan the QR code in your authenticator app, then enter the 6-digit code to verify.",
      twoFactorSecret: result.payload?.secret,
      twoFactorUri: result.payload?.uri,
      twoFactorQr: result.payload?.qr,
    };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function cancelTwoFactorSetupAction(): Promise<ActionResult> {
  try {
    const context = await requirePanelAccess();
    await db
      .delete(panelTwoFactor)
      .where(and(eq(panelTwoFactor.userId, context.user.id), isNull(panelTwoFactor.enabledAt)));
    return { ok: true, message: "Two-factor setup cancelled." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function enableTwoFactorAction(input: { code: string }): Promise<ActionResult> {
  try {
    const context = await requirePanelAccess();
    const limit = await rateLimit(`two-factor:enable:${context.user.id}`, 8, 60);
    if (!limit.allowed) return { ok: false, message: "Too many verification attempts. Wait a minute and try again." };
    const code = validOtpCode(input?.code);
    if (!code) return { ok: false, message: "Enter the 6-digit code from your authenticator app." };

    const record = await dbRead.query.panelTwoFactor.findFirst({
      where: eq(panelTwoFactor.userId, context.user.id),
      columns: { secretCipher: true, enabledAt: true },
    });
    if (!record) return { ok: false, message: "Start 2FA setup first." };
    if (record.enabledAt) return { ok: false, message: "Two-factor authentication is already enabled." };
    const step = verifyTotpStep(decryptSecret(record.secretCipher), code);
    if (step === null) {
      return { ok: false, message: "Invalid verification code. Check your authenticator app and try again." };
    }

    const now = new Date();
    const recoveryCodes = generateRecoveryCodes();
    const recoveryCodeHashes = recoveryCodes.map(hashRecoveryCode);
    const [enabled] = await db
      .update(panelTwoFactor)
      .set({ enabledAt: now, lastUsedStep: step, recoveryCodeHashes, updatedAt: now })
      .where(and(eq(panelTwoFactor.userId, context.user.id), isNull(panelTwoFactor.enabledAt)))
      .returning({ userId: panelTwoFactor.userId });
    if (!enabled) return { ok: false, message: "Two-factor authentication is already enabled." };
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
    return {
      ok: true,
      message: "Two-factor authentication enabled. Save these recovery codes somewhere safe.",
      recoveryCodes,
    };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function disableTwoFactorAction(input: { code: string }): Promise<ActionResult> {
  try {
    const context = await requirePanelAccess();
    const limit = await rateLimit(`two-factor:disable:${context.user.id}`, 8, 60);
    if (!limit.allowed) return { ok: false, message: "Too many verification attempts. Wait a minute and try again." };
    const code = String(input?.code ?? "").trim();
    if (!code || code.length > 40) {
      return { ok: false, message: "Enter a verification code or recovery code." };
    }

    const record = await dbRead.query.panelTwoFactor.findFirst({
      where: eq(panelTwoFactor.userId, context.user.id),
      columns: { secretCipher: true, enabledAt: true },
    });
    if (!record?.enabledAt) return { ok: false, message: "Two-factor authentication is not enabled." };
    const verified = await consumeSecondFactor(context.user.id, record.secretCipher, code);
    if (!verified.ok) {
      return { ok: false, message: "Invalid or already-used verification/recovery code." };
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
      metadata: { usedRecoveryCode: verified.usedRecovery },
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
    if (!user.emailVerified) {
      return { ok: false, message: "Verify your email address before continuing." };
    }
    const membership = await getPanelMembership(user);
    if (!membership) return { ok: false, message: "Panel access required." };
    const limit = await rateLimit(`two-factor:login:${user.id}`, 8, 60);
    if (!limit.allowed) return { ok: false, message: "Too many verification attempts. Wait a minute and try again." };
    const code = String(input?.code ?? "").trim();
    if (!code || code.length > 40) {
      return { ok: false, message: "Enter a verification code or recovery code." };
    }

    const { sessionId } = await getSessionContext();
    if (!sessionId) return { ok: false, message: "Your login session expired. Sign in again." };
    const panelSession = await dbRead.query.panelSessions.findFirst({
      where: eq(panelSessions.userId, user.id),
      columns: { sessionId: true },
    });
    if (!panelSession || panelSession.sessionId !== sessionId) {
      return { ok: false, message: "Your login session changed. Sign in again." };
    }

    const record = await dbRead.query.panelTwoFactor.findFirst({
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
    const verified = await consumeSecondFactor(user.id, record.secretCipher, code);
    if (!verified.ok) {
      return { ok: false, message: "Invalid or already-used verification/recovery code." };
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
      metadata: { usedRecoveryCode: verified.usedRecovery },
    });
    return { ok: true, message: "Verification successful." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function claimAdminAction(): Promise<ActionResult> {
  const user = await getSessionUser();
  if (!user) return { ok: false, message: "Sign in first." };
  if (!user.emailVerified) {
    return {
      ok: false,
      requiresEmailVerification: true,
      message: "Verify your email address before creating a workspace.",
    };
  }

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
