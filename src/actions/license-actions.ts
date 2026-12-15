"use server";

import { and, desc, eq, gt, gte, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import {
  requireOwner,
  requirePanelAccess,
  requireTwoFactorEnabled,
} from "@/lib/admin";
import { errorMessage, type ActionResult } from "@/lib/action-shared";
import { logAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { durationToMinutes, MAX_DURATION_MINUTES } from "@/lib/duration";
import {
  admins,
  adminTransactions,
  activations,
  licenses,
  products,
  resellers,
  resellerTransactions,
} from "@/lib/db/schema";
import { notifyDiscord } from "@/lib/discord";
import { decryptSecret } from "@/lib/keys";
import { issueLicenses, type IssuedKey } from "@/lib/license";
import { addDays } from "@/lib/utils";
import {
  requiresTwoFactorForBulkAction,
  requiresTwoFactorForKeyBatch,
} from "@/lib/two-factor-policy";

const generateSchema = z.object({
  productId: z.string().min(1),
  quantity: z.coerce.number().int().min(1).max(500),
  durationDays: z.coerce.number().int().min(0).max(36_500),
  deviceLimit: z.coerce.number().int().min(1).max(10_000),
  note: z.string().max(200).optional(),
  prefix: z.string().max(8).optional(),
  customKeys: z.string().max(50_000).optional(),
});

export async function generateKeysAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    const { user, role, workspaceId } = await requirePanelAccess();
    const parsed = generateSchema.safeParse({
      productId: formData.get("productId"),
      quantity: formData.get("quantity"),
      durationDays: formData.get("durationDays"),
      deviceLimit: formData.get("deviceLimit") ?? 1,
      note: formData.get("note") || undefined,
      prefix: formData.get("prefix") || undefined,
      customKeys: String(formData.get("customKeys") ?? "").trim() || undefined,
    });
    if (!parsed.success) {
      return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input" };
    }
    const customKeys = parsed.data.customKeys
      ?.split(/\r?\n/)
      .map((key) => key.trim())
      .filter(Boolean);
    if (customKeys?.length && customKeys.length > 500) {
      return { ok: false, message: "A custom key batch is limited to 500 keys." };
    }

    if (parsed.data.productId === "none") {
      const existingProduct = await db.query.products.findFirst({
        where: eq(products.workspaceId, workspaceId),
        columns: { id: true },
      });
      if (existingProduct) {
        return { ok: false, message: "Select an application before generating keys." };
      }
    }

    const productId = parsed.data.productId === "none" ? null : parsed.data.productId;
    let salePriceCredits = productId ? 0 : 1;
    let resellerId: string | null = null;
    if (productId) {
      const product = await db.query.products.findFirst({
        where: and(eq(products.id, productId), eq(products.workspaceId, workspaceId)),
        columns: { id: true, name: true, keyPriceCredits: true, active: true },
      });
      if (!product) return { ok: false, message: "Application not found." };
      if (!product.active) return { ok: false, message: "Application is disabled." };
      salePriceCredits = product.keyPriceCredits;
    }

    const quantity = customKeys?.length ?? parsed.data.quantity;
    if (requiresTwoFactorForKeyBatch(quantity)) {
      await requireTwoFactorEnabled(user.id);
    }
    const totalCost = salePriceCredits * quantity;
    let debitedBalance: number | null = null;
    let walletId: string | null = null;
    let walletType: "admin" | "reseller" | null = null;
    if (role === "reseller") {
      const reseller = await db.query.resellers.findFirst({
        where: and(eq(resellers.userId, user.id), eq(resellers.workspaceId, workspaceId)),
        columns: { id: true, creditBalance: true, name: true, active: true },
      });
      if (!reseller?.active) return { ok: false, message: "Reseller account is inactive." };
      resellerId = reseller.id;
      walletId = reseller.id;
      walletType = "reseller";
      const [debited] = await db
        .update(resellers)
        .set({ creditBalance: sql`${resellers.creditBalance} - ${totalCost}`, updatedAt: new Date() })
        .where(
          and(
            eq(resellers.id, reseller.id),
            eq(resellers.workspaceId, workspaceId),
            eq(resellers.active, true),
            gte(resellers.creditBalance, totalCost),
          ),
        )
        .returning({ creditBalance: resellers.creditBalance });
      if (!debited) return { ok: false, message: "Insufficient credits for this batch." };
      debitedBalance = debited.creditBalance;
    } else if (role === "admin") {
      const adminAccount = await db.query.admins.findFirst({
        where: and(eq(admins.userId, user.id), eq(admins.workspaceId, workspaceId), eq(admins.role, "admin")),
        columns: { id: true },
      });
      if (!adminAccount) return { ok: false, message: "Admin account is not available in this workspace." };
      walletId = adminAccount.id;
      walletType = "admin";
      const [debited] = await db
        .update(admins)
        .set({ creditBalance: sql`${admins.creditBalance} - ${totalCost}` })
        .where(
          and(
            eq(admins.id, adminAccount.id),
            eq(admins.workspaceId, workspaceId),
            gte(admins.creditBalance, totalCost),
          ),
        )
        .returning({ creditBalance: admins.creditBalance });
      if (!debited) return { ok: false, message: "Insufficient credits for this batch." };
      debitedBalance = debited.creditBalance;
    }

    let keys: IssuedKey[] = [];
    let transactionId: string | null = null;
    try {
      keys = await issueLicenses({
        workspaceId,
        productId,
        quantity,
        customKeys,
        durationDays: parsed.data.durationDays,
        deviceLimit: parsed.data.deviceLimit,
        salePriceCredits,
        resellerId,
        note: parsed.data.note,
        createdBy: user.email,
        ownerUserId: user.id,
        prefix: parsed.data.prefix,
      });
      if (walletId && debitedBalance !== null) {
        if (walletType === "reseller") {
          const [transaction] = await db.insert(resellerTransactions).values({
            workspaceId,
            resellerId: walletId,
            type: "debit",
            amount: -totalCost,
            balanceAfter: debitedBalance,
            reason: `${quantity} key(s)`,
            createdBy: user.email,
          })
          .returning({ id: resellerTransactions.id });
          transactionId = transaction?.id ?? null;
          if (!transaction) throw new Error("Could not record reseller credit usage.");
        } else {
          const [transaction] = await db.insert(adminTransactions).values({
            workspaceId,
            adminId: walletId,
            type: "debit",
            amount: -totalCost,
            balanceAfter: debitedBalance,
            reason: `${quantity} key(s)`,
            createdBy: user.email,
          }).returning({ id: adminTransactions.id });
          transactionId = transaction?.id ?? null;
          if (!transaction) throw new Error("Could not record admin credit usage.");
        }
      }

      await logAudit({
        workspaceId,
        actorType: role === "reseller" ? "reseller" : "admin",
        actorId: user.id,
        actorLabel: user.email,
        action: "licenses.generated",
        targetType: "license_batch",
        metadata: {
          count: keys.length,
          durationDays: parsed.data.durationDays,
          deviceLimit: parsed.data.deviceLimit,
          productId,
          resellerId,
        },
      });
    } catch (error) {
      if (keys.length) {
        await db
          .delete(licenses)
          .where(and(inArray(licenses.id, keys.map((key) => key.id)), eq(licenses.workspaceId, workspaceId)));
      }
      if (walletId && walletType && debitedBalance !== null) {
        if (transactionId) {
          if (walletType === "reseller") {
            await db.delete(resellerTransactions).where(and(
              eq(resellerTransactions.id, transactionId),
              eq(resellerTransactions.workspaceId, workspaceId),
            ));
          } else {
            await db.delete(adminTransactions).where(and(
              eq(adminTransactions.id, transactionId),
              eq(adminTransactions.workspaceId, workspaceId),
            ));
          }
        }
        if (walletType === "reseller") {
          await db
            .update(resellers)
            .set({ creditBalance: sql`${resellers.creditBalance} + ${totalCost}`, updatedAt: new Date() })
            .where(and(eq(resellers.id, walletId), eq(resellers.workspaceId, workspaceId)));
        } else {
          await db
            .update(admins)
            .set({ creditBalance: sql`${admins.creditBalance} + ${totalCost}` })
            .where(and(eq(admins.id, walletId), eq(admins.workspaceId, workspaceId)));
        }
      }
      throw error;
    }

    after(() =>
      notifyDiscord({
        workspaceId,
        event: "licenses.generated",
        title: `${keys.length} license${keys.length === 1 ? "" : "s"} generated`,
        description: `${user.email} created keys (${parsed.data.durationDays === 0 ? "lifetime" : `${parsed.data.durationDays}d`}).`,
      }),
    );
    revalidatePath("/admin/licenses");
    revalidatePath("/admin");
    return {
      ok: true,
      message:
        walletId && debitedBalance !== null
          ? `${keys.length} key${keys.length === 1 ? "" : "s"} generated. ${totalCost} credits deducted; ${debitedBalance} remaining.`
          : `${keys.length} key${keys.length === 1 ? "" : "s"} generated. Copy them now — they are shown once.`,
      keys: keys.map((key) => ({ key: key.key, preview: key.preview })),
    };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export type LicenseIntent =
  | "disable"
  | "enable"
  | "revoke"
  | "reset_hwid"
  | "extend"
  | "change_duration"
  | "delete";

export async function licenseCommand(input: {
  licenseId: string;
  intent: LicenseIntent;
  days?: number;
}): Promise<ActionResult> {
  try {
    const { user, role, workspaceId } = await requirePanelAccess();
    const license = await db.query.licenses.findFirst({
      where: and(eq(licenses.id, input.licenseId), eq(licenses.workspaceId, workspaceId)),
      columns: {
        id: true,
        keyPreview: true,
        status: true,
        expiresAt: true,
        durationDays: true,
        salePriceCredits: true,
        hwid: true,
        hwidResets: true,
        resellerId: true,
      },
    });
    if (!license) return { ok: false, message: "License not found." };
    let resellerAccount: { id: string; active: boolean } | undefined;
    if (role === "reseller") {
      resellerAccount = await db.query.resellers.findFirst({
        where: and(eq(resellers.userId, user.id), eq(resellers.workspaceId, workspaceId)),
        columns: { id: true, active: true },
      });
      if (!resellerAccount?.active || resellerAccount.id !== license.resellerId) {
        return { ok: false, message: "License not found on your reseller account." };
      }
    }

    const now = new Date();
    let message = "Updated.";
    const charge = 0;
    switch (input.intent) {
        case "disable":
          await db
            .update(licenses)
            .set({ status: "disabled", updatedAt: now })
            .where(and(eq(licenses.id, license.id), eq(licenses.workspaceId, workspaceId)));
          message = "License disabled.";
          break;
        case "enable":
          if (license.status === "revoked") return { ok: false, message: "Revoked licenses cannot be enabled." };
          await db
            .update(licenses)
            .set({ status: "active", updatedAt: now })
            .where(and(eq(licenses.id, license.id), eq(licenses.workspaceId, workspaceId)));
          message = "License enabled.";
          break;
        case "revoke":
          await db
            .update(licenses)
            .set({ status: "revoked", updatedAt: now })
            .where(and(eq(licenses.id, license.id), eq(licenses.workspaceId, workspaceId)));
          message = "License revoked.";
          break;
        case "reset_hwid":
          await db.execute(sql`
            SELECT public.reset_license_devices(${workspaceId}::uuid, ${license.id}::uuid)
          `);
          message = "Device bindings cleared. This key can bind devices again up to its limit.";
          break;
        case "extend": {
          const days = Math.max(1, Math.min(input.days ?? 30, 36_500));
          if (license.durationDays === 0) {
            return { ok: false, message: "Lifetime licenses do not expire." };
          }
          if (license.expiresAt) {
            await db
              .update(licenses)
              .set({ expiresAt: addDays(license.expiresAt, days), updatedAt: now })
              .where(and(eq(licenses.id, license.id), eq(licenses.workspaceId, workspaceId)));
          } else {
            await db
              .update(licenses)
              .set({ durationDays: license.durationDays + days, updatedAt: now })
              .where(and(eq(licenses.id, license.id), eq(licenses.workspaceId, workspaceId)));
          }
          message = `Added ${days} day${days === 1 ? "" : "s"}.`;
          break;
        }
        case "change_duration": {
          const days = Math.max(0, Math.min(input.days ?? 30, 36_500));
          await db
            .update(licenses)
            .set({
              durationDays: days,
              pendingExtensionMinutes: 0,
              expiresAt: license.expiresAt && days > 0 ? addDays(new Date(), days) : null,
              updatedAt: now,
            })
            .where(and(eq(licenses.id, license.id), eq(licenses.workspaceId, workspaceId)));
          message = days === 0 ? "License changed to lifetime." : `License duration changed to ${days} days.`;
          break;
        }
        case "delete":
          await db.delete(licenses).where(and(eq(licenses.id, license.id), eq(licenses.workspaceId, workspaceId)));
          message = "License deleted.";
          break;
        default:
          return { ok: false, message: "Unknown action." };
    }

    await logAudit({
      workspaceId,
      actorType: role === "reseller" ? "reseller" : "admin",
      actorId: user.id,
      actorLabel: user.email,
      action: `license.${input.intent}`,
      targetType: "license",
      targetId: license.id,
      metadata: { preview: license.keyPreview, days: input.days ?? null, creditsCharged: charge },
    });
    if (input.intent === "revoke") {
      after(() =>
        notifyDiscord({
          workspaceId,
          event: "license.revoked",
          title: "License revoked",
          description: `${license.keyPreview} was revoked by ${user.email}.`,
          color: 0xff6b6b,
        }),
      );
    }

    revalidatePath("/admin/licenses");
    revalidatePath("/admin");
    return { ok: true, message };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

const bulkExtensionSchema = z.object({
  amount: z.number().int().min(1),
  unit: z.enum(["hours", "days"]),
}).superRefine((data, context) => {
  if (durationToMinutes(data.amount, data.unit) > MAX_DURATION_MINUTES) {
    context.addIssue({ code: "custom", message: "Extension cannot exceed 100 years." });
  }
});

export async function bulkLicenseCommand(input:
  | { intent: "reset_hwid" | "delete" }
  | { intent: "extend"; amount: number; unit: "hours" | "days" }
): Promise<ActionResult> {
  try {
    const owner = await requireOwner();
    const workspaceId = owner.workspaceId;
    let affected: { id: string }[] = [];
    let resetCount: number | null = null;
    let extension: z.infer<typeof bulkExtensionSchema> | null = null;
    if (input.intent === "reset_hwid") {
      await requireTwoFactorEnabled(owner.id);
      const result = await db.execute<{ count: number | string }>(sql`
        SELECT public.reset_license_devices(${workspaceId}::uuid, NULL::uuid) AS count
      `);
      resetCount = Number(result.rows[0]?.count) || 0;
    } else if (input.intent === "extend") {
      const parsed = bulkExtensionSchema.safeParse({ amount: input.amount, unit: input.unit });
      if (!parsed.success) {
        return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid extension duration." };
      }
      extension = parsed.data;
      const extensionMinutes = durationToMinutes(extension.amount, extension.unit);
      if (requiresTwoFactorForBulkAction("extend", extensionMinutes)) {
        await requireTwoFactorEnabled(owner.id);
      }
      const durationUpdate = extension.unit === "days"
        ? {
            durationDays: sql`case when ${licenses.expiresAt} is null then ${licenses.durationDays} + ${extension.amount} else ${licenses.durationDays} end`,
          }
        : {
            pendingExtensionMinutes: sql`case when ${licenses.expiresAt} is null then ${licenses.pendingExtensionMinutes} + ${extensionMinutes} else ${licenses.pendingExtensionMinutes} end`,
          };
      affected = await db
        .update(licenses)
        .set({
          expiresAt: sql`case when ${licenses.expiresAt} is null then null else ${licenses.expiresAt} + (${extensionMinutes} * interval '1 minute') end`,
          ...durationUpdate,
          updatedAt: new Date(),
        })
        .where(and(
          eq(licenses.workspaceId, workspaceId),
          eq(licenses.status, "active"),
          gt(licenses.durationDays, 0),
        ))
        .returning({ id: licenses.id });
    } else {
      await requireTwoFactorEnabled(owner.id);
      affected = await db.delete(licenses).where(eq(licenses.workspaceId, workspaceId)).returning({ id: licenses.id });
    }

    const affectedCount = resetCount ?? affected.length;
    await logAudit({
      workspaceId,
      actorType: "admin",
      actorId: owner.id,
      actorLabel: owner.email,
      action: `licenses.bulk.${input.intent}`,
      targetType: "license_batch",
      metadata: {
        count: affectedCount,
        amount: extension?.amount ?? null,
        unit: extension?.unit ?? null,
      },
    });
    revalidatePath("/admin/licenses");
    revalidatePath("/admin");
    const message = extension
      ? `${affectedCount} key${affectedCount === 1 ? "" : "s"} extended by ${extension.amount} ${extension.unit === "days" ? "day" : "hour"}${extension.amount === 1 ? "" : "s"}.`
      : `${affectedCount} key${affectedCount === 1 ? "" : "s"} updated.`;
    return { ok: true, message };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export type LicenseDeviceRecord = {
  id: string;
  hwid: string;
  ip: string | null;
  isActive: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
  deactivatedAt: string | null;
};

export async function licenseDevicesAction(licenseId: string): Promise<{
  ok: boolean;
  message?: string;
  deviceLimit?: number;
  activeDevices?: number;
  devices?: LicenseDeviceRecord[];
}> {
  try {
    const { user, role, workspaceId } = await requirePanelAccess();
    const license = await db.query.licenses.findFirst({
      where: and(eq(licenses.id, licenseId), eq(licenses.workspaceId, workspaceId)),
      columns: { id: true, deviceLimit: true, resellerId: true },
    });
    if (!license) return { ok: false, message: "License not found." };
    if (role === "reseller") {
      const reseller = await db.query.resellers.findFirst({
        where: and(eq(resellers.userId, user.id), eq(resellers.workspaceId, workspaceId)),
        columns: { id: true },
      });
      if (!reseller || reseller.id !== license.resellerId) {
        return { ok: false, message: "License not found on your reseller account." };
      }
    }

    const rows = await db
      .select({
        id: activations.id,
        hwid: activations.hwid,
        ip: activations.ip,
        isActive: activations.isActive,
        firstSeenAt: activations.firstSeenAt,
        lastSeenAt: activations.lastSeenAt,
        deactivatedAt: activations.deactivatedAt,
      })
      .from(activations)
      .where(eq(activations.licenseId, license.id))
      .orderBy(desc(activations.isActive), desc(activations.lastSeenAt), desc(activations.id));

    const devices = rows.map((row) => ({
      id: row.id,
      hwid: row.hwid,
      ip: role === "reseller" ? null : row.ip,
      isActive: row.isActive,
      firstSeenAt: row.firstSeenAt.toISOString(),
      lastSeenAt: row.lastSeenAt.toISOString(),
      deactivatedAt: row.deactivatedAt ? row.deactivatedAt.toISOString() : null,
    }));

    return {
      ok: true,
      deviceLimit: license.deviceLimit,
      activeDevices: devices.filter((device) => device.isActive).length,
      devices,
    };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function adminRevealKeyAction(
  licenseId: string,
): Promise<{ ok: boolean; key?: string; message?: string }> {
  try {
    const { user, role, workspaceId } = await requirePanelAccess();
    const license = await db.query.licenses.findFirst({
      where: and(eq(licenses.id, licenseId), eq(licenses.workspaceId, workspaceId)),
      columns: { id: true, keyCipher: true, keyPreview: true, resellerId: true },
    });
    if (!license) return { ok: false, message: "License not found." };
    if (role === "reseller") {
      const reseller = await db.query.resellers.findFirst({
        where: and(eq(resellers.userId, user.id), eq(resellers.workspaceId, workspaceId)),
        columns: { id: true },
      });
      if (!reseller || reseller.id !== license.resellerId) {
        return { ok: false, message: "License not found on your reseller account." };
      }
    }

    await logAudit({
      workspaceId,
      actorType: role === "reseller" ? "reseller" : "admin",
      actorId: user.id,
      actorLabel: user.email,
      action: "license.key.viewed",
      targetType: "license",
      targetId: license.id,
      metadata: { preview: license.keyPreview },
    });

    return { ok: true, key: decryptSecret(license.keyCipher) };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}
