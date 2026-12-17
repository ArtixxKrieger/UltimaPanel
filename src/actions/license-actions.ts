"use server";

import { and, desc, eq, ne, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  requireOwner,
  requirePanelAccess,
  requireTwoFactorEnabled,
} from "@/lib/admin";
import { errorMessage, type ActionResult } from "@/lib/action-shared";
import { logAudit } from "@/lib/audit";
import { db, dbRead } from "@/lib/db";
import { durationToMinutes, MAX_DURATION_MINUTES, maxDurationValue } from "@/lib/duration";
import {
  admins,
  activations,
  licenses,
  products,
  resellers,
} from "@/lib/db/schema";
import { decryptSecret } from "@/lib/keys";
import { issueLicenses, type IssuedKey } from "@/lib/license";
import { MAX_KEY_COST_CREDITS } from "@/lib/pricing";
import { normalizeLicenseOptions } from "@/lib/license-options";
import { addDays } from "@/lib/utils";
import {
  requiresTwoFactorForBulkAction,
  requiresTwoFactorForKeyBatch,
} from "@/lib/two-factor-policy";
import { cleanMultiline, cleanText, isSafeUuid } from "@/lib/sanitize";

const generateSchema = z.object({
  productId: z.string().min(1),
  quantity: z.coerce.number().int().min(1).max(500),
  durationDays: z.coerce.number().int().min(0).max(36_500).optional(),
  deviceLimit: z.coerce.number().int().min(1).max(10_000),
  note: z.string().max(200).optional(),
  prefix: z.string().max(8).optional(),
  customKeys: z.string().max(50_000).optional(),
});

export async function generateKeysAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    const { user, role, workspaceId, displayName } = await requirePanelAccess();
    const parsed = generateSchema.safeParse({
      productId: formData.get("productId"),
      quantity: formData.get("quantity"),
      durationDays: formData.get("durationDays"),
      deviceLimit: formData.get("deviceLimit") ?? 1,
      note: cleanText(formData.get("note"), 200) || undefined,
      prefix: cleanText(formData.get("prefix"), 8) || undefined,
      customKeys: cleanMultiline(formData.get("customKeys"), 50_000) || undefined,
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
      const existingProduct = await dbRead.query.products.findFirst({
        where: eq(products.workspaceId, workspaceId),
        columns: { id: true },
      });
      if (existingProduct) {
        return { ok: false, message: "Select an application before generating keys." };
      }
    }

    const productId = parsed.data.productId === "none" ? null : parsed.data.productId;
    if (productId !== null && !isSafeUuid(productId)) {
      return { ok: false, message: "Application not found." };
    }
    let salePriceCredits = productId ? 0 : 1;
    let resellerId: string | null = null;
    let durationDays = parsed.data.durationDays ?? 30;
    if (productId) {
      const product = await dbRead.query.products.findFirst({
        where: and(eq(products.id, productId), eq(products.workspaceId, workspaceId)),
        columns: { id: true, name: true, active: true, licenseOptions: true },
      });
      if (!product) return { ok: false, message: "Application not found." };
      if (!product.active) return { ok: false, message: "Application is disabled." };
      const options = normalizeLicenseOptions(product.licenseOptions) ?? [];
      if (parsed.data.durationDays === undefined) {
        if (options[0]) durationDays = options[0].days;
        else if (role === "owner") durationDays = 0;
        else return { ok: false, message: "No license duration options are configured for this application." };
      } else {
        durationDays = parsed.data.durationDays;
      }
      if (durationDays === 0) {
        if (role !== "owner") {
          return { ok: false, message: "Only the owner can generate lifetime keys." };
        }
        salePriceCredits = 0;
      } else {
        const option = options.find((candidate) => candidate.days === durationDays);
        if (!option) {
          return { ok: false, message: "Choose an available duration option for this application." };
        }
        salePriceCredits = option.priceCredits;
      }
    } else if (durationDays === 0 && role !== "owner") {
      return { ok: false, message: "Only the owner can generate lifetime keys." };
    }

    if (salePriceCredits > MAX_KEY_COST_CREDITS) {
      return { ok: false, message: "This key duration exceeds the maximum allowed credit cost." };
    }
    const quantity = customKeys?.length ?? parsed.data.quantity;
    if (requiresTwoFactorForKeyBatch(quantity)) {
      await requireTwoFactorEnabled(user.id);
    }
    const totalCost = salePriceCredits * quantity;
    if (totalCost > MAX_KEY_COST_CREDITS) {
      return { ok: false, message: "This batch exceeds the maximum allowed credit cost." };
    }
    let wallet: { type: "admin" | "reseller"; id: string; cost: number } | null = null;

    if (role === "reseller") {
      const reseller = await dbRead.query.resellers.findFirst({
        where: and(eq(resellers.userId, user.id), eq(resellers.workspaceId, workspaceId)),
        columns: { id: true, active: true },
      });
      if (!reseller?.active) return { ok: false, message: "Reseller account is inactive." };
      resellerId = reseller.id;
      wallet = { type: "reseller", id: reseller.id, cost: totalCost };
    } else if (role === "admin") {
      const adminAccount = await dbRead.query.admins.findFirst({
        where: and(
          eq(admins.userId, user.id),
          eq(admins.workspaceId, workspaceId),
          eq(admins.role, "admin"),
          eq(admins.active, true),
        ),
        columns: { id: true },
      });
      if (!adminAccount) return { ok: false, message: "Admin account is not available in this workspace." };
      wallet = { type: "admin", id: adminAccount.id, cost: totalCost };
    }

    const issued = await issueLicenses({
      workspaceId,
      productId,
      quantity,
      customKeys,
      durationDays,
      deviceLimit: parsed.data.deviceLimit,
      salePriceCredits,
      resellerId,
      note: parsed.data.note,
      createdBy: user.email,
      createdByName: displayName?.trim() || user.name?.trim() || user.email,
      ownerUserId: user.id,
      prefix: parsed.data.prefix,
      wallet,
    });
    const keys: IssuedKey[] = issued.keys;
    const debitedBalance = issued.balanceAfter;

    await logAudit({
      workspaceId,
      actorType: role === "reseller" ? "reseller" : "admin",
      actorId: user.id,
      actorLabel: user.email,
      action: "licenses.generated",
      targetType: "license_batch",
      metadata: {
        count: keys.length,
        durationDays,
        deviceLimit: parsed.data.deviceLimit,
        productId,
        resellerId,
        costPerKey: salePriceCredits,
        totalCost,
      },
    });

    revalidatePath("/admin/licenses");
    revalidatePath("/admin");
    return {
      ok: true,
      message:
        totalCost > 0 && debitedBalance !== null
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
  amount?: number;
  unit?: "hours" | "days";
}): Promise<ActionResult> {
  try {
    const { user, role, workspaceId } = await requirePanelAccess();
    const validUnit = input.unit === undefined || input.unit === "hours" || input.unit === "days";
    const extendUnit = input.unit === "hours" ? "hours" : "days";
    const extendAmount = input.amount ?? input.days;
    const extendMinutes = extendAmount !== undefined ? durationToMinutes(extendAmount, extendUnit) : 0;
    if (
      !isSafeUuid(input?.licenseId) ||
      !validUnit ||
      !["disable", "enable", "revoke", "reset_hwid", "extend", "change_duration", "delete"].includes(input.intent) ||
      (input.days !== undefined && (!Number.isInteger(input.days) || input.days < 0 || input.days > 36_500)) ||
      (input.intent === "extend" && (
        extendAmount === undefined ||
        !Number.isInteger(extendAmount) ||
        extendAmount < 1 ||
        extendAmount > maxDurationValue(extendUnit) ||
        extendMinutes > MAX_DURATION_MINUTES
      ))
    ) {
      return { ok: false, message: "Invalid license command." };
    }
    const license = await dbRead.query.licenses.findFirst({
      where: and(eq(licenses.id, input.licenseId), eq(licenses.workspaceId, workspaceId)),
      columns: {
        id: true,
        keyPreview: true,
        status: true,
        expiresAt: true,
        durationDays: true,
        pendingExtensionMinutes: true,
        salePriceCredits: true,
        hwid: true,
        hwidResets: true,
        productId: true,
        resellerId: true,
      },
    });
    if (!license) return { ok: false, message: "License not found." };
    let resellerAccount: { id: string; active: boolean } | undefined;
    if (role === "reseller") {
      resellerAccount = await dbRead.query.resellers.findFirst({
        where: and(eq(resellers.userId, user.id), eq(resellers.workspaceId, workspaceId)),
        columns: { id: true, active: true },
      });
      if (!resellerAccount?.active || resellerAccount.id !== license.resellerId) {
        return { ok: false, message: "License not found on your reseller account." };
      }
    }

    if (input.intent === "change_duration" && input.days === 0 && role !== "owner") {
      return { ok: false, message: "Only the owner can change a license to lifetime." };
    }
    if ((input.intent === "extend" || input.intent === "change_duration") && role !== "owner" && license.salePriceCredits > 0) {
      return {
        ok: false,
        message: "Only the owner can extend or change the duration of paid keys. Generate a new key for the desired duration.",
      };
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
        case "enable": {
          if (license.status === "revoked") return { ok: false, message: "Revoked licenses cannot be enabled." };
          const [enabled] = await db
            .update(licenses)
            .set({ status: "active", updatedAt: now })
            .where(
              and(
                eq(licenses.id, license.id),
                eq(licenses.workspaceId, workspaceId),
                ne(licenses.status, "revoked"),
              ),
            )
            .returning({ id: licenses.id });
          if (!enabled) return { ok: false, message: "Revoked licenses cannot be enabled." };
          message = "License enabled.";
          break;
        }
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
          const amount = extendAmount ?? 30;
          if (license.durationDays === 0) {
            return { ok: false, message: "Lifetime licenses do not expire." };
          }
          if (license.expiresAt) {
            await db
              .update(licenses)
              .set({
                expiresAt: sql`greatest(${licenses.expiresAt}, now()) + (${extendMinutes} * interval '1 minute')`,
                updatedAt: now,
              })
              .where(and(eq(licenses.id, license.id), eq(licenses.workspaceId, workspaceId)));
          } else if (extendUnit === "days") {
            await db
              .update(licenses)
              .set({ durationDays: license.durationDays + amount, updatedAt: now })
              .where(and(eq(licenses.id, license.id), eq(licenses.workspaceId, workspaceId)));
          } else {
            await db
              .update(licenses)
              .set({
                pendingExtensionMinutes: license.pendingExtensionMinutes + extendMinutes,
                updatedAt: now,
              })
              .where(and(eq(licenses.id, license.id), eq(licenses.workspaceId, workspaceId)));
          }
          message = `Added ${amount} ${extendUnit === "days" ? "day" : "hour"}${amount === 1 ? "" : "s"}.`;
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
      metadata: {
        preview: license.keyPreview,
        days: input.days ?? null,
        amount: input.intent === "extend" ? extendAmount ?? null : null,
        unit: input.intent === "extend" ? extendUnit : null,
        creditsCharged: charge,
      },
    });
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
    if (!["reset_hwid", "delete", "extend"].includes(input?.intent)) {
      return { ok: false, message: "Invalid bulk action." };
    }
    const workspaceId = owner.workspaceId;
    let affectedCount = 0;
    let extension: z.infer<typeof bulkExtensionSchema> | null = null;
    if (input.intent === "reset_hwid") {
      await requireTwoFactorEnabled(owner.id);
      for (let batch = 0; batch < 20; batch += 1) {
        const result = await db.execute<{ count: number | string }>(sql`
          SELECT public.reset_license_devices_batch(${workspaceId}::uuid, 5000) AS count
        `);
        const count = Number(result.rows[0]?.count) || 0;
        affectedCount += count;
        if (count === 0) break;
      }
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
      const result = await db.execute<{ count: number | string }>(sql`
        WITH updated AS (
          UPDATE licenses
          SET expires_at = CASE
                WHEN ${licenses.expiresAt} IS NULL THEN NULL
                ELSE GREATEST(${licenses.expiresAt}, now()) + (${extensionMinutes} * interval '1 minute')
              END,
              ${extension.unit === "days"
                ? sql`duration_days = CASE WHEN ${licenses.expiresAt} IS NULL THEN ${licenses.durationDays} + ${extension.amount} ELSE ${licenses.durationDays} END`
                : sql`pending_extension_minutes = CASE WHEN ${licenses.expiresAt} IS NULL THEN ${licenses.pendingExtensionMinutes} + ${extensionMinutes} ELSE ${licenses.pendingExtensionMinutes} END`},
              updated_at = now()
          WHERE ${licenses.workspaceId} = ${workspaceId}
            AND ${licenses.status} = 'active'
            AND ${licenses.durationDays} > 0
          RETURNING 1
        )
        SELECT count(*)::int AS count FROM updated
      `);
      affectedCount = Number(result.rows[0]?.count) || 0;
    } else {
      await requireTwoFactorEnabled(owner.id);
      const result = await db.execute<{ count: number | string }>(sql`
        WITH deleted AS (
          DELETE FROM licenses WHERE ${licenses.workspaceId} = ${workspaceId} RETURNING 1
        )
        SELECT count(*)::int AS count FROM deleted
      `);
      affectedCount = Number(result.rows[0]?.count) || 0;
    }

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

const DEVICE_PAGE_SIZE = 50;

export async function licenseDevicesAction(licenseId: string, page = 0): Promise<{
  ok: boolean;
  message?: string;
  deviceLimit?: number;
  activeDevices?: number;
  totalDevices?: number;
  page?: number;
  pageSize?: number;
  devices?: LicenseDeviceRecord[];
}> {
  try {
    const { user, role, workspaceId } = await requirePanelAccess();
    if (!isSafeUuid(licenseId)) return { ok: false, message: "License not found." };
    const requestedPage = Number.isInteger(page) && page >= 0 && page <= 100_000 ? page : 0;
    const license = await dbRead.query.licenses.findFirst({
      where: and(eq(licenses.id, licenseId), eq(licenses.workspaceId, workspaceId)),
      columns: { id: true, deviceLimit: true, resellerId: true },
    });
    if (!license) return { ok: false, message: "License not found." };
    if (role === "reseller") {
      const reseller = await dbRead.query.resellers.findFirst({
        where: and(eq(resellers.userId, user.id), eq(resellers.workspaceId, workspaceId)),
        columns: { id: true },
      });
      if (!reseller || reseller.id !== license.resellerId) {
        return { ok: false, message: "License not found on your reseller account." };
      }
    }

    const [countRow] = await dbRead
      .select({
        total: sql<number>`count(*)::int`,
        active: sql<number>`(count(*) filter (where ${activations.isActive}))::int`,
      })
      .from(activations)
      .where(eq(activations.licenseId, license.id));

    const rows = await dbRead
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
      .orderBy(desc(activations.isActive), desc(activations.lastSeenAt), desc(activations.id))
      .limit(DEVICE_PAGE_SIZE)
      .offset(requestedPage * DEVICE_PAGE_SIZE);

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
      activeDevices: Number(countRow?.active) || 0,
      totalDevices: Number(countRow?.total) || 0,
      page: requestedPage,
      pageSize: DEVICE_PAGE_SIZE,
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
    if (!isSafeUuid(licenseId)) return { ok: false, message: "License not found." };
    const license = await dbRead.query.licenses.findFirst({
      where: and(eq(licenses.id, licenseId), eq(licenses.workspaceId, workspaceId)),
      columns: { id: true, keyCipher: true, keyPreview: true, resellerId: true },
    });
    if (!license) return { ok: false, message: "License not found." };
    if (role === "reseller") {
      const reseller = await dbRead.query.resellers.findFirst({
        where: and(eq(resellers.userId, user.id), eq(resellers.workspaceId, workspaceId)),
        columns: { id: true },
      });
      if (!reseller || reseller.id !== license.resellerId) {
        return { ok: false, message: "License not found on your reseller account." };
      }
    }

    const key = decryptSecret(license.keyCipher);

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

    return { ok: true, key };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}
