"use server";

import { and, desc, eq, gte, gt, inArray, notExists, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import {
  AuthError,
  createOwnerWorkspace,
  getPanelMembership,
  isTwoFactorEnabled,
  requireAdmin,
  requireOwner,
  requirePanelAccess,
} from "@/lib/admin";
import { auth, getSessionUser } from "@/lib/auth/server";
import { logAudit } from "@/lib/audit";
import { normalizeBlacklistTarget } from "@/lib/blacklist";
import { db } from "@/lib/db";
import {
  durationToMinutes,
  MAX_DURATION_MINUTES,
} from "@/lib/duration";
import {
  admins,
  adminTransactions,
  activations,
  appSettings,
  blacklistEntries,
  licenses,
  panelSessions,
  panelTwoFactor,
  products,
  resellers,
  resellerTransactions,
} from "@/lib/db/schema";
import { notifyDiscord, WEBHOOK_SETTING_KEY } from "@/lib/discord";
import { decryptSecret, encryptSecret } from "@/lib/keys";
import { issueLicenses, type IssuedKey } from "@/lib/license";
import { rateLimit } from "@/lib/rate-limit";
import { buildTotpUri, generateTotpSecret, verifyTotp } from "@/lib/totp";
import { addDays, slugify } from "@/lib/utils";

export type ActionResult = {
  ok: boolean;
  message?: string;
  keys?: { key: string; preview: string }[];
  requiresTwoFactor?: boolean;
  twoFactorSecret?: string;
  twoFactorUri?: string;
};

function validOtpCode(value: unknown): string | null {
  const code = String(value ?? "").trim();
  return /^\d{6}$/.test(code) ? code : null;
}

function errorMessage(error: unknown): string {
  if (error instanceof AuthError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}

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

const applicationSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(2).max(80),
  slug: z.string().max(48).optional(),
  description: z.string().max(400).optional(),
  serviceStatus: z.enum(["online", "maintenance", "offline"]),
  currentVersion: z.string().regex(/^\d{1,8}\.\d{1,8}\.\d{1,8}$/),
  minimumVersion: z.string().regex(/^\d{1,8}\.\d{1,8}\.\d{1,8}$/),
  heartbeatIntervalSeconds: z.coerce.number().int().min(15).max(3600),
  forceUpdateUrl: z.union([z.literal(""), z.url()]).optional(),
  maintenanceMessage: z.string().min(1).max(500),
  requireHmac: z.boolean(),
  requireEncryption: z.boolean(),
  allowLegacyConnect: z.boolean(),
  remoteConfig: z.record(z.string(), z.unknown()),
  defaultDurationDays: z.coerce.number().int().min(0).max(36_500),
  active: z.boolean(),
});

export async function upsertProductAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    const admin = await requireAdmin();
    let remoteConfig: unknown;
    try {
      remoteConfig = JSON.parse(String(formData.get("remoteConfig") ?? "{}"));
    } catch {
      return { ok: false, message: "Remote configuration must be valid JSON." };
    }
    if (!remoteConfig || typeof remoteConfig !== "object" || Array.isArray(remoteConfig)) {
      return { ok: false, message: "Remote configuration must be a JSON object." };
    }
    const parsed = applicationSchema.safeParse({
      id: formData.get("id") || undefined,
      name: formData.get("name"),
      slug: formData.get("slug") || undefined,
      description: formData.get("description") || undefined,
      serviceStatus: formData.get("serviceStatus") ?? "online",
      currentVersion: formData.get("currentVersion") ?? "1.0.0",
      minimumVersion: formData.get("minimumVersion") ?? "1.0.0",
      heartbeatIntervalSeconds: formData.get("heartbeatIntervalSeconds") ?? 60,
      forceUpdateUrl: String(formData.get("forceUpdateUrl") ?? "").trim(),
      maintenanceMessage: formData.get("maintenanceMessage") ?? "Server is under maintenance. Please try again later.",
      requireHmac: formData.get("requireHmac") === "on",
      requireEncryption: formData.get("requireEncryption") === "on",
      allowLegacyConnect: formData.get("allowLegacyConnect") === "on",
      remoteConfig,
      defaultDurationDays: formData.get("defaultDurationDays"),
      active: formData.get("active") === "on",
    });
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input" };

    if (compareVersions(parsed.data.minimumVersion, parsed.data.currentVersion) > 0) {
      return { ok: false, message: "Minimum version cannot be newer than the current version." };
    }
    if (String(JSON.stringify(parsed.data.remoteConfig)).length > 32_768) {
      return { ok: false, message: "Remote configuration cannot exceed 32 KB." };
    }

    const slug = slugify(parsed.data.slug || parsed.data.name);
    if (!slug) return { ok: false, message: "Slug is required." };

    if (parsed.data.id) {
      await db
        .update(products)
        .set({
          name: parsed.data.name,
          slug,
          description: parsed.data.description ?? null,
          serviceStatus: parsed.data.serviceStatus,
          currentVersion: parsed.data.currentVersion,
          minimumVersion: parsed.data.minimumVersion,
          heartbeatIntervalSeconds: parsed.data.heartbeatIntervalSeconds,
          forceUpdateUrl: parsed.data.forceUpdateUrl || null,
          maintenanceMessage: parsed.data.maintenanceMessage,
          requireHmac: parsed.data.requireHmac,
          requireEncryption: parsed.data.requireEncryption,
          allowLegacyConnect: parsed.data.allowLegacyConnect,
          remoteConfig: parsed.data.remoteConfig,
          defaultDurationDays: parsed.data.defaultDurationDays,
          active: parsed.data.active,
          updatedAt: new Date(),
        })
        .where(and(eq(products.id, parsed.data.id), eq(products.workspaceId, admin.workspaceId)));
    } else {
      const existing = await db.query.products.findFirst({
        where: and(eq(products.workspaceId, admin.workspaceId), eq(products.slug, slug)),
        columns: { id: true },
      });
      if (existing) return { ok: false, message: "An application with that API ID already exists." };
      await db.insert(products).values({
        workspaceId: admin.workspaceId,
        name: parsed.data.name,
        slug,
        description: parsed.data.description ?? null,
        serviceStatus: parsed.data.serviceStatus,
        currentVersion: parsed.data.currentVersion,
        minimumVersion: parsed.data.minimumVersion,
        heartbeatIntervalSeconds: parsed.data.heartbeatIntervalSeconds,
        forceUpdateUrl: parsed.data.forceUpdateUrl || null,
        maintenanceMessage: parsed.data.maintenanceMessage,
        requireHmac: parsed.data.requireHmac,
        requireEncryption: parsed.data.requireEncryption,
        allowLegacyConnect: parsed.data.allowLegacyConnect,
        remoteConfig: parsed.data.remoteConfig,
        defaultDurationDays: parsed.data.defaultDurationDays,
        active: parsed.data.active,
      });
    }

    await logAudit({
      workspaceId: admin.workspaceId,
      actorType: "admin",
      actorId: admin.id,
      actorLabel: admin.email,
      action: parsed.data.id ? "application.updated" : "application.created",
      targetType: "application",
      targetId: parsed.data.id ?? slug,
      metadata: { name: parsed.data.name, slug },
    });

    revalidatePath("/admin/products");
    revalidatePath("/admin/licenses");
    revalidatePath("/admin/sdk");
    return { ok: true, message: parsed.data.id ? "Application updated." : "Application created." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

function compareVersions(left: string, right: string): number {
  const leftParts = left.split(".").map(Number);
  const rightParts = right.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export async function setProductKeyPriceAction(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  try {
    const admin = await requireAdmin();
    const parsed = z.object({
      id: z.string().uuid(),
      keyPriceCredits: z.coerce.number().int().min(0).max(1_000_000),
    }).safeParse({
      id: formData.get("id"),
      keyPriceCredits: formData.get("keyPriceCredits"),
    });
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid price." };

    const [updated] = await db
      .update(products)
      .set({ keyPriceCredits: parsed.data.keyPriceCredits, updatedAt: new Date() })
      .where(and(eq(products.id, parsed.data.id), eq(products.workspaceId, admin.workspaceId)))
      .returning({ id: products.id, name: products.name });
    if (!updated) return { ok: false, message: "Application not found." };

    await logAudit({
      workspaceId: admin.workspaceId,
      actorType: "admin",
      actorId: admin.id,
      actorLabel: admin.email,
      action: "application.key_price.updated",
      targetType: "application",
      targetId: updated.id,
      metadata: { keyPriceCredits: parsed.data.keyPriceCredits },
    });
    revalidatePath("/admin/products");
    revalidatePath("/admin/licenses");
    return { ok: true, message: `Key price for ${updated.name} updated.` };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function deleteProductAction(id: string): Promise<ActionResult> {
  try {
    const owner = await requireOwner();
    if (!z.string().uuid().safeParse(id).success) {
      return { ok: false, message: "Invalid application." };
    }

    const [deleted] = await db
      .delete(products)
      .where(
        and(
          eq(products.id, id),
          eq(products.workspaceId, owner.workspaceId),
          notExists(
            db
              .select({ id: licenses.id })
              .from(licenses)
              .where(
                and(
                  eq(licenses.productId, products.id),
                  eq(licenses.workspaceId, owner.workspaceId),
                ),
              ),
          ),
        ),
      )
      .returning({ id: products.id, name: products.name });

    if (!deleted) {
      const product = await db.query.products.findFirst({
        where: and(eq(products.id, id), eq(products.workspaceId, owner.workspaceId)),
        columns: { id: true, name: true },
      });
      if (!product) return { ok: false, message: "Application not found." };

      const [licenseCount] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(licenses)
        .where(and(eq(licenses.productId, id), eq(licenses.workspaceId, owner.workspaceId)));
      const count = licenseCount?.count ?? 0;
      if (count > 0) {
        return {
          ok: false,
          message: `Cannot remove ${product.name} while ${count} key${count === 1 ? " is" : "s are"} linked. Delete those keys first.`,
        };
      }
      return { ok: false, message: "Could not remove this application. Refresh and try again." };
    }

    await logAudit({
      workspaceId: owner.workspaceId,
      actorType: "admin",
      actorId: owner.id,
      actorLabel: owner.email,
      action: "application.deleted",
      targetType: "application",
      targetId: deleted.id,
      metadata: { name: deleted.name },
    });

    revalidatePath("/admin/products");
    revalidatePath("/admin/licenses");
    revalidatePath("/admin/sdk");
    revalidatePath("/admin");
    return { ok: true, message: "Application removed." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function toggleProductAction(id: string, active: boolean): Promise<ActionResult> {
  try {
    const admin = await requireAdmin();
    await db
      .update(products)
      .set({ active, updatedAt: new Date() })
      .where(and(eq(products.id, id), eq(products.workspaceId, admin.workspaceId)));
    await logAudit({
      workspaceId: admin.workspaceId,
      actorType: "admin",
      actorId: admin.id,
      actorLabel: admin.email,
      action: active ? "application.enabled" : "application.disabled",
      targetType: "application",
      targetId: id,
    });
    revalidatePath("/admin/products");
    revalidatePath("/admin/sdk");
    return { ok: true, message: active ? "Application enabled." : "Application disabled." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

const resellerSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().email(),
  credits: z.coerce.number().int().min(0).max(1_000_000),
});

export async function createResellerAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    const admin = await requireAdmin();
    const parsed = resellerSchema.safeParse({
      name: formData.get("name"),
      email: formData.get("email"),
      credits: formData.get("credits") || 0,
    });
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input" };

    const email = parsed.data.email.toLowerCase();
    const existing = await db.query.resellers.findFirst({ where: eq(resellers.email, email), columns: { id: true } });
    if (existing) return { ok: false, message: "A reseller with that email already exists." };
    const existingAdmin = await db.query.admins.findFirst({ where: eq(admins.email, email), columns: { id: true } });
    if (existingAdmin) return { ok: false, message: "That email already has admin access." };

    const [created] = await db
      .insert(resellers)
      .values({
        workspaceId: admin.workspaceId,
        name: parsed.data.name,
        email,
        creditBalance: parsed.data.credits,
        referrerEmail: admin.email,
      })
      .returning({ id: resellers.id, creditBalance: resellers.creditBalance });

    if (parsed.data.credits > 0 && created) {
      await db.insert(resellerTransactions).values({
        workspaceId: admin.workspaceId,
        resellerId: created.id,
        type: "topup",
        amount: parsed.data.credits,
        balanceAfter: created.creditBalance,
        reason: "Initial credit",
        createdBy: admin.email,
      });
    }

    await logAudit({
      workspaceId: admin.workspaceId,
      actorType: "admin",
      actorId: admin.id,
      actorLabel: admin.email,
      action: "reseller.created",
      targetType: "reseller",
      targetId: created?.id ?? email,
      metadata: { name: parsed.data.name, email, credits: parsed.data.credits },
    });

    revalidatePath("/admin/resellers");
    return { ok: true, message: "Reseller created. They can sign in using the invited email." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function topupResellerAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    const admin = await requireAdmin();
    const resellerId = String(formData.get("resellerId") ?? "");
    const amount = Number(formData.get("amount"));
    const reason = String(formData.get("reason") ?? "").trim() || "Manual top-up";
    if (!resellerId || !Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 100_000) {
      return { ok: false, message: "Enter a non-zero integer amount (max 100,000)." };
    }

    const reseller = await db.query.resellers.findFirst({
      where: and(eq(resellers.id, resellerId), eq(resellers.workspaceId, admin.workspaceId)),
      columns: { id: true, creditBalance: true, name: true },
    });
    if (!reseller) return { ok: false, message: "Reseller not found." };
    if (reseller.creditBalance + amount < 0) return { ok: false, message: "Balance cannot go negative." };

    const balanceAfter = reseller.creditBalance + amount;
    await db
      .update(resellers)
      .set({ creditBalance: balanceAfter, updatedAt: new Date() })
      .where(and(eq(resellers.id, reseller.id), eq(resellers.workspaceId, admin.workspaceId)));
    await db.insert(resellerTransactions).values({
      workspaceId: admin.workspaceId,
      resellerId: reseller.id,
      type: amount > 0 ? "topup" : "adjustment",
      amount,
      balanceAfter,
      reason,
      createdBy: admin.email,
    });

    await logAudit({
      workspaceId: admin.workspaceId,
      actorType: "admin",
      actorId: admin.id,
      actorLabel: admin.email,
      action: "reseller.credits.adjusted",
      targetType: "reseller",
      targetId: reseller.id,
      metadata: { amount, balanceAfter, reason },
    });

    revalidatePath("/admin/resellers");
    return { ok: true, message: `Balance updated to ${balanceAfter}.` };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function toggleResellerAction(id: string, active: boolean): Promise<ActionResult> {
  try {
    const admin = await requireAdmin();
    await db
      .update(resellers)
      .set({ active, updatedAt: new Date() })
      .where(and(eq(resellers.id, id), eq(resellers.workspaceId, admin.workspaceId)));
    await logAudit({
      workspaceId: admin.workspaceId,
      actorType: "admin",
      actorId: admin.id,
      actorLabel: admin.email,
      action: active ? "reseller.enabled" : "reseller.disabled",
      targetType: "reseller",
      targetId: id,
    });
    revalidatePath("/admin/resellers");
    return { ok: true, message: active ? "Reseller enabled." : "Reseller disabled." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function saveWebhookAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    const admin = await requireOwner();
    const url = String(formData.get("webhookUrl") ?? "").trim();
    if (url && !/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\//.test(url)) {
      return { ok: false, message: "Enter a valid Discord webhook URL." };
    }

    await db
      .insert(appSettings)
      .values({ workspaceId: admin.workspaceId, key: WEBHOOK_SETTING_KEY, value: url, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: [appSettings.workspaceId, appSettings.key],
        set: { value: url, updatedAt: new Date() },
      });

    await logAudit({
      workspaceId: admin.workspaceId,
      actorType: "admin",
      actorId: admin.id,
      actorLabel: admin.email,
      action: "settings.webhook.updated",
      targetType: "settings",
      targetId: WEBHOOK_SETTING_KEY,
      metadata: { configured: Boolean(url) },
    });

    revalidatePath("/admin/settings");
    return { ok: true, message: url ? "Webhook saved." : "Webhook cleared." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function testWebhookAction(): Promise<ActionResult> {
  try {
    const owner = await requireOwner();
    await notifyDiscord({
      workspaceId: owner.workspaceId,
      event: "webhook.test",
      title: "Test notification",
      description: "Your Ultima Panel webhook is wired up correctly.",
    });
    return { ok: true, message: "Test event queued. Check your Discord channel." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function createAdminAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    const owner = await requireOwner();
    const email = String(formData.get("email") ?? "").trim().toLowerCase();
    const credits = Number(formData.get("credits") ?? 0);
    if (!z.email().safeParse(email).success) return { ok: false, message: "Enter a valid email address." };
    if (!Number.isInteger(credits) || credits < 0 || credits > 1_000_000) {
      return { ok: false, message: "Starting credits must be a whole number between 0 and 1,000,000." };
    }
    const existing = await db.query.admins.findFirst({ where: eq(admins.email, email), columns: { id: true } });
    if (existing) return { ok: false, message: "That email already has panel access." };
    const existingReseller = await db.query.resellers.findFirst({ where: eq(resellers.email, email), columns: { id: true } });
    if (existingReseller) return { ok: false, message: "That email already belongs to a reseller." };
    const result = await db.execute<{ id: string; credit_balance: number }>(sql`
      WITH created AS (
        INSERT INTO admins (workspace_id, email, role, referrer_email, credit_balance)
        VALUES (${owner.workspaceId}, ${email}, 'admin', ${owner.email}, ${credits})
        RETURNING id, workspace_id, credit_balance
      ),
      ledger AS (
        INSERT INTO admin_transactions (
          workspace_id, admin_id, type, amount, balance_after, reason, created_by
        )
        SELECT workspace_id, id, 'topup'::admin_tx_type, credit_balance, credit_balance,
          'Initial credit', ${owner.email}
        FROM created
        WHERE credit_balance > 0
        RETURNING id
      )
      SELECT created.id, created.credit_balance
      FROM created
      LEFT JOIN ledger ON true
    `);
    const created = result.rows[0];
    if (!created) return { ok: false, message: "Could not invite admin." };

    await logAudit({
      workspaceId: owner.workspaceId,
      actorType: "admin",
      actorId: owner.id,
      actorLabel: owner.email,
      action: "admin.invited",
      targetType: "admin",
      targetId: created.id,
      metadata: { email, credits },
    });
    revalidatePath("/admin/team");
    return {
      ok: true,
      message: `Admin added with ${credits} starting credits. They can sign up using this email to access the panel.`,
    };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function adjustAdminCreditsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    const owner = await requireOwner();
    const parsed = z.object({
      adminId: z.string().uuid(),
      amount: z.coerce.number().int().min(-100_000).max(100_000).refine((value) => value !== 0),
      reason: z.string().max(200).optional(),
    }).safeParse({
      adminId: formData.get("adminId"),
      amount: formData.get("amount"),
      reason: String(formData.get("reason") ?? "").trim() || undefined,
    });
    if (!parsed.success) return { ok: false, message: "Enter a non-zero whole number up to 100,000." };

    const type = parsed.data.amount > 0 ? "topup" : "adjustment";
    const result = await db.execute<{ balance_after: number }>(sql`
      WITH adjusted AS (
        UPDATE admins
        SET credit_balance = credit_balance + ${parsed.data.amount}
        WHERE id = ${parsed.data.adminId}
          AND workspace_id = ${owner.workspaceId}
          AND role = 'admin'
          AND (${parsed.data.amount} > 0 OR credit_balance >= ${Math.abs(parsed.data.amount)})
        RETURNING id, credit_balance
      ),
      ledger AS (
        INSERT INTO admin_transactions (
          workspace_id, admin_id, type, amount, balance_after, reason, created_by
        )
        SELECT ${owner.workspaceId}, id, ${type}::admin_tx_type, ${parsed.data.amount},
          credit_balance, ${parsed.data.reason ?? (type === "topup" ? "Manual top-up" : "Manual adjustment")},
          ${owner.email}
        FROM adjusted
        RETURNING id
      )
      SELECT adjusted.credit_balance AS balance_after
      FROM adjusted
      INNER JOIN ledger ON true
    `);
    const balanceAfter = result.rows[0]?.balance_after;
    if (balanceAfter === undefined) {
      const target = await db.query.admins.findFirst({
        where: and(eq(admins.id, parsed.data.adminId), eq(admins.workspaceId, owner.workspaceId)),
        columns: { id: true, role: true },
      });
      if (!target || target.role !== "admin") return { ok: false, message: "Admin not found." };
      return { ok: false, message: "Balance cannot go below zero." };
    }

    await logAudit({
      workspaceId: owner.workspaceId,
      actorType: "admin",
      actorId: owner.id,
      actorLabel: owner.email,
      action: "admin.credits.adjusted",
      targetType: "admin",
      targetId: parsed.data.adminId,
      metadata: { amount: parsed.data.amount, balanceAfter, reason: parsed.data.reason ?? null },
    });
    revalidatePath("/admin/team");
    revalidatePath("/admin");
    revalidatePath("/admin/licenses");
    return { ok: true, message: `Admin balance updated to ${balanceAfter}.` };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function removePanelUserAction(input: { id: string; kind: "admin" | "reseller" }): Promise<ActionResult> {
  try {
    const actor = await requireAdmin();
    if (input.kind === "admin") {
      await requireOwner();
      const target = await db.query.admins.findFirst({
        where: and(eq(admins.id, input.id), eq(admins.workspaceId, actor.workspaceId)),
        columns: { role: true, userId: true, email: true },
      });
      if (!target) return { ok: false, message: "Admin not found." };
      if (target.role === "owner") return { ok: false, message: "The owner account cannot be removed here." };
      await db.delete(admins).where(and(eq(admins.id, input.id), eq(admins.workspaceId, actor.workspaceId)));
      if (target.userId) await db.delete(panelSessions).where(eq(panelSessions.userId, target.userId));
    } else {
      const target = await db.query.resellers.findFirst({
        where: and(eq(resellers.id, input.id), eq(resellers.workspaceId, actor.workspaceId)),
        columns: { userId: true, email: true },
      });
      if (!target) return { ok: false, message: "Reseller not found." };
      await db.delete(resellers).where(and(eq(resellers.id, input.id), eq(resellers.workspaceId, actor.workspaceId)));
      if (target.userId) await db.delete(panelSessions).where(eq(panelSessions.userId, target.userId));
    }

    await logAudit({
      workspaceId: actor.workspaceId,
      actorType: "admin",
      actorId: actor.id,
      actorLabel: actor.email,
      action: input.kind === "admin" ? "admin.removed" : "reseller.removed",
      targetType: input.kind,
      targetId: input.id,
    });
    revalidatePath("/admin/team");
    revalidatePath("/admin/resellers");
    return { ok: true, message: "Panel access removed." };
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

const blacklistSchema = z.object({
  type: z.enum(["ip", "hwid"]),
  targetValue: z.string().trim().min(1).max(200),
  reason: z.string().trim().min(1).max(200),
  durationValue: z.preprocess(
    (value) => (value === null || value === "" ? null : Number(value)),
    z.number().int().min(1).nullable(),
  ),
  durationUnit: z.enum(["minutes", "hours", "days"]),
}).superRefine((data, context) => {
  if (data.durationValue !== null && durationToMinutes(data.durationValue, data.durationUnit) > MAX_DURATION_MINUTES) {
    context.addIssue({ code: "custom", path: ["durationValue"], message: "Duration cannot exceed 100 years." });
  }
});

export async function addBlacklistEntryAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    const admin = await requireAdmin();
    const durationValue = String(formData.get("durationValue") ?? "").trim();
    const parsed = blacklistSchema.safeParse({
      type: formData.get("type"),
      targetValue: formData.get("targetValue"),
      reason: formData.get("reason"),
      durationValue: durationValue || null,
      durationUnit: formData.get("durationUnit"),
    });
    if (!parsed.success) {
      return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid blacklist entry." };
    }

    const targetValue = normalizeBlacklistTarget(parsed.data.type, parsed.data.targetValue);
    if (!targetValue) {
      return {
        ok: false,
        message: parsed.data.type === "ip"
          ? "Enter a valid IPv4 or IPv6 address."
          : "Enter a valid device identifier without control characters.",
      };
    }

    const now = new Date();
    const durationMinutes = parsed.data.durationValue === null
      ? null
      : durationToMinutes(parsed.data.durationValue, parsed.data.durationUnit);
    const expiresAt = durationMinutes === null
      ? null
      : new Date(now.getTime() + durationMinutes * 60_000);
    await db
      .insert(blacklistEntries)
      .values({
        workspaceId: admin.workspaceId,
        type: parsed.data.type,
        targetValue,
        reason: parsed.data.reason,
        createdBy: admin.email,
        expiresAt,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: [blacklistEntries.workspaceId, blacklistEntries.type, blacklistEntries.targetValue],
        set: {
          reason: parsed.data.reason,
          createdBy: admin.email,
          expiresAt,
          createdAt: now,
        },
      });

    await logAudit({
      workspaceId: admin.workspaceId,
      actorType: "admin",
      actorId: admin.id,
      actorLabel: admin.email,
      action: "blacklist.block.saved",
      targetType: "blacklist_entry",
      targetId: targetValue,
      metadata: { type: parsed.data.type, reason: parsed.data.reason, expiresAt: expiresAt?.toISOString() ?? null },
    });
    revalidatePath("/admin/security");
    revalidatePath("/admin/audit");
    return { ok: true, message: "Block saved." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function removeBlacklistEntryAction(id: string): Promise<ActionResult> {
  try {
    const admin = await requireAdmin();
    if (!z.string().uuid().safeParse(id).success) return { ok: false, message: "Invalid blacklist entry." };

    const entry = await db.query.blacklistEntries.findFirst({
      where: and(eq(blacklistEntries.id, id), eq(blacklistEntries.workspaceId, admin.workspaceId)),
      columns: { type: true, targetValue: true, reason: true },
    });
    if (!entry) return { ok: false, message: "Blacklist entry not found." };

    const [removed] = await db
      .delete(blacklistEntries)
      .where(and(eq(blacklistEntries.id, id), eq(blacklistEntries.workspaceId, admin.workspaceId)))
      .returning({ id: blacklistEntries.id });
    if (!removed) return { ok: false, message: "Blacklist entry not found." };
    await logAudit({
      workspaceId: admin.workspaceId,
      actorType: "admin",
      actorId: admin.id,
      actorLabel: admin.email,
      action: "blacklist.block.removed",
      targetType: "blacklist_entry",
      targetId: entry.targetValue,
      metadata: { type: entry.type, reason: entry.reason },
    });
    revalidatePath("/admin/security");
    revalidatePath("/admin/audit");
    return { ok: true, message: "Block removed." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function savePanelNameAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    const owner = await requireOwner();
    const name = String(formData.get("panelName") ?? "").trim();
    if (name.length < 2 || name.length > 60) return { ok: false, message: "Panel name must be 2–60 characters." };
    await db
      .insert(appSettings)
      .values({ workspaceId: owner.workspaceId, key: "panel_name", value: name, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: [appSettings.workspaceId, appSettings.key],
        set: { value: name, updatedAt: new Date() },
      });
    await logAudit({
      workspaceId: owner.workspaceId,
      actorType: "admin",
      actorId: owner.id,
      actorLabel: owner.email,
      action: "settings.panel_name.updated",
      targetType: "settings",
      targetId: "panel_name",
    });
    revalidatePath("/", "layout");
    revalidatePath("/admin/settings");
    return { ok: true, message: "Panel name saved." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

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
    return {
      ok: true,
      message: "Secret generated. Add it to your authenticator app, then enter the 6-digit code.",
      twoFactorSecret: secret,
      twoFactorUri: buildTotpUri(secret, context.user.email),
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
