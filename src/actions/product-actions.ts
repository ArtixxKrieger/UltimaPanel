"use server";

import { and, eq, notExists, sql } from "drizzle-orm";
import { revalidatePath, revalidateTag } from "next/cache";
import { z } from "zod";
import { requireAdmin, requireOwner, requireTwoFactorEnabled } from "@/lib/admin";
import { errorMessage, type ActionResult } from "@/lib/action-shared";
import { logAudit } from "@/lib/audit";
import { databaseErrorText, db, dbRead } from "@/lib/db";
import {
  deriveApplicationCredentials,
  deriveApplicationResponsePublicKey,
} from "@/lib/application-security";
import { deriveLegacyKuroSecret } from "@/lib/kuro-legacy";
import { licenses, products } from "@/lib/db/schema";
import { slugify } from "@/lib/utils";
import { minimumDailyRate, normalizeLicenseOptions } from "@/lib/license-options";
import { publicProductConfigTag } from "@/lib/public-api-config";
import { cleanMultiline, cleanText, isSafeHttpUrl, isSafeUuid, sanitizeJsonStrings } from "@/lib/sanitize";
import { compareVersions } from "@/lib/version";

const applicationSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(2).max(80),
  slug: z.string().max(48).optional(),
  description: z.string().max(400).optional(),
  serviceStatus: z.enum(["online", "maintenance", "offline"]),
  currentVersion: z.string().regex(/^\d{1,8}\.\d{1,8}\.\d{1,8}$/),
  minimumVersion: z.string().regex(/^\d{1,8}\.\d{1,8}\.\d{1,8}$/),
  heartbeatIntervalSeconds: z.coerce.number().int().min(15).max(3600),
  forceUpdateUrl: z.union([
    z.literal(""),
    z.string().max(2048).refine(isSafeHttpUrl, "Enter a valid http or https URL."),
  ]).optional(),
  maintenanceMessage: z.string().min(1).max(500),
  requireEncryption: z.boolean(),
  allowLegacyConnect: z.boolean(),
  sdkStringEncryption: z.boolean(),
  remoteConfig: z.record(z.string(), z.unknown()),
  apiQuotaPerMinute: z.coerce.number().int().min(60).max(100_000),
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
    remoteConfig = sanitizeJsonStrings(remoteConfig);
    if (!remoteConfig || typeof remoteConfig !== "object" || Array.isArray(remoteConfig)) {
      return { ok: false, message: "Remote configuration must be a JSON object." };
    }

    let rawLicenseOptions: unknown;
    try {
      rawLicenseOptions = JSON.parse(String(formData.get("licenseOptions") ?? "[]"));
    } catch {
      return { ok: false, message: "License options must be valid JSON." };
    }
    const licenseOptions = normalizeLicenseOptions(rawLicenseOptions);
    if (!licenseOptions || licenseOptions.length === 0) {
      return { ok: false, message: "Each license option needs a unique duration (1–36,500 days) and a credit price (0–1,000,000,000)." };
    }
    const primaryOption = licenseOptions[0];
    const parsed = applicationSchema.safeParse({
      id: formData.get("id") || undefined,
      name: cleanText(formData.get("name"), 80),
      slug: cleanText(formData.get("slug"), 48) || undefined,
      description: cleanMultiline(formData.get("description"), 400) || undefined,
      serviceStatus: formData.get("serviceStatus") ?? "online",
      currentVersion: cleanText(formData.get("currentVersion"), 32) || "1.0.0",
      minimumVersion: cleanText(formData.get("minimumVersion"), 32) || "1.0.0",
      heartbeatIntervalSeconds: formData.get("heartbeatIntervalSeconds") ?? 60,
      forceUpdateUrl: cleanText(formData.get("forceUpdateUrl"), 2048),
      maintenanceMessage:
        cleanMultiline(formData.get("maintenanceMessage"), 500) ||
        "Server is under maintenance. Please try again later.",
      requireEncryption: formData.get("requireEncryption") === "on",
      allowLegacyConnect: formData.get("allowLegacyConnect") === "on",
      sdkStringEncryption: formData.get("sdkStringEncryption") === "on",
      remoteConfig,
      apiQuotaPerMinute: formData.get("apiQuotaPerMinute") ?? 1200,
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
      if (admin.role !== "owner") {
        const existing = await dbRead.query.products.findFirst({
          where: and(eq(products.id, parsed.data.id), eq(products.workspaceId, admin.workspaceId)),
          columns: { licenseOptions: true, priceCredits: true, priceUnit: true, defaultDurationDays: true },
        });
        if (existing) {
          const existingOptions = normalizeLicenseOptions(existing.licenseOptions) ?? [
            {
              days: Math.max(1, existing.defaultDurationDays),
              priceCredits:
                existing.priceCredits *
                Math.max(1, existing.defaultDurationDays) *
                (existing.priceUnit === "hour" ? 24 : 1),
            },
          ];
          if (minimumDailyRate(licenseOptions) < minimumDailyRate(existingOptions)) {
            return { ok: false, message: "Only the owner can lower application pricing." };
          }
        }
      }
      const [updated] = await db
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
          requireHmac: true,
          requireEncryption: parsed.data.requireEncryption,
          allowLegacyConnect: parsed.data.allowLegacyConnect,
          sdkStringEncryption: parsed.data.sdkStringEncryption,
          remoteConfig: parsed.data.remoteConfig,
          defaultDurationDays: primaryOption.days,
          priceCredits: primaryOption.priceCredits,
          priceUnit: "day",
          licenseOptions,
          apiQuotaPerMinute: parsed.data.apiQuotaPerMinute,
          updatedAt: new Date(),
        })
        .where(and(eq(products.id, parsed.data.id), eq(products.workspaceId, admin.workspaceId)))
        .returning({ id: products.id });
      if (!updated) return { ok: false, message: "Application not found." };
    } else {
      if (admin.role !== "owner" && licenseOptions.some((option) => option.priceCredits <= 0)) {
        return { ok: false, message: "Only the owner can create free license options." };
      }
      const existing = await dbRead.query.products.findFirst({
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
        requireHmac: true,
        requireEncryption: parsed.data.requireEncryption,
        allowLegacyConnect: parsed.data.allowLegacyConnect,
        sdkStringEncryption: parsed.data.sdkStringEncryption,
        remoteConfig: parsed.data.remoteConfig,
        defaultDurationDays: primaryOption.days,
        priceCredits: primaryOption.priceCredits,
        priceUnit: "day",
        licenseOptions,
        apiQuotaPerMinute: parsed.data.apiQuotaPerMinute,
        active: true,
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
      metadata: {
        name: parsed.data.name,
        slug,
        licenseOptions,
      },
    });

    revalidateTag(publicProductConfigTag(admin.workspaceId), { expire: 0 });
    revalidatePath("/admin/products");
    revalidatePath("/admin/licenses");
    revalidatePath("/admin/sdk");
    return { ok: true, message: parsed.data.id ? "Application updated." : "Application created." };
  } catch (error) {
    if (/products_workspace_slug_idx|duplicate key/i.test(databaseErrorText(error))) {
      return { ok: false, message: "An application with that API ID already exists." };
    }
    return { ok: false, message: errorMessage(error) };
  }
}

export async function deleteProductAction(id: string): Promise<ActionResult> {
  try {
    const owner = await requireOwner();
    await requireTwoFactorEnabled(owner.id);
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
            dbRead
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
      const product = await dbRead.query.products.findFirst({
        where: and(eq(products.id, id), eq(products.workspaceId, owner.workspaceId)),
        columns: { id: true, name: true },
      });
      if (!product) return { ok: false, message: "Application not found." };

      const [licenseCount] = await dbRead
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

    revalidateTag(publicProductConfigTag(owner.workspaceId), { expire: 0 });
    revalidatePath("/admin/products");
    revalidatePath("/admin/licenses");
    revalidatePath("/admin/sdk");
    revalidatePath("/admin");
    return { ok: true, message: "Application removed." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function getProductCredentialsAction(productId: string): Promise<{
  ok: boolean;
  message?: string;
  credentials?: {
    hmacKey: string;
    encryptionKey: string;
    legacySecret: string;
    responsePublicKey: string;
    secretVersion: number;
  };
}> {
  try {
    const admin = await requireAdmin();
    if (!isSafeUuid(productId)) return { ok: false, message: "Application not found." };
    const product = await dbRead.query.products.findFirst({
      where: and(eq(products.id, productId), eq(products.workspaceId, admin.workspaceId)),
      columns: { id: true, name: true, slug: true, secretVersion: true, allowLegacyConnect: true },
    });
    if (!product) return { ok: false, message: "Application not found." };

    let credentials: { hmacKey: string; encryptionKey: string };
    let responsePublicKey: string;
    let legacySecret = "";
    try {
      credentials = deriveApplicationCredentials(admin.workspaceId, product.id, product.secretVersion);
      responsePublicKey = deriveApplicationResponsePublicKey(
        admin.workspaceId,
        product.id,
        product.secretVersion,
      );
      if (product.allowLegacyConnect) {
        legacySecret = deriveLegacyKuroSecret(admin.workspaceId, product.id, product.secretVersion);
      }
    } catch (error) {
      return { ok: false, message: errorMessage(error) };
    }

    await logAudit({
      workspaceId: admin.workspaceId,
      actorType: "admin",
      actorId: admin.id,
      actorLabel: admin.email,
      action: "application.secrets_viewed",
      targetType: "application",
      targetId: product.id,
      metadata: { name: product.name, slug: product.slug, secretVersion: product.secretVersion },
    });

    return {
      ok: true,
      credentials: {
        ...credentials,
        legacySecret,
        responsePublicKey,
        secretVersion: product.secretVersion,
      },
    };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function rotateProductSecretsAction(id: string): Promise<ActionResult> {
  try {
    const owner = await requireOwner();
    await requireTwoFactorEnabled(owner.id);
    if (!isSafeUuid(id)) return { ok: false, message: "Invalid application." };

    const [updated] = await db
      .update(products)
      .set({
        secretVersion: sql`${products.secretVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(products.id, id), eq(products.workspaceId, owner.workspaceId)))
      .returning({ id: products.id, name: products.name, secretVersion: products.secretVersion });
    if (!updated) return { ok: false, message: "Application not found." };

    await logAudit({
      workspaceId: owner.workspaceId,
      actorType: "admin",
      actorId: owner.id,
      actorLabel: owner.email,
      action: "application.secrets_rotated",
      targetType: "application",
      targetId: updated.id,
      metadata: { name: updated.name, secretVersion: updated.secretVersion },
    });

    revalidateTag(publicProductConfigTag(owner.workspaceId), { expire: 0 });
    revalidatePath("/admin/products");
    revalidatePath("/admin/licenses");
    revalidatePath("/admin/sdk");
    return {
      ok: true,
      message: `Secrets rotated for ${updated.name}. Regenerate its SDK clients with the new keys.`,
    };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function toggleProductAction(id: string, active: boolean): Promise<ActionResult> {
  try {
    const admin = await requireAdmin();
    if (!isSafeUuid(id) || typeof active !== "boolean") {
      return { ok: false, message: "Invalid application." };
    }
    const [updated] = await db
      .update(products)
      .set({ active, updatedAt: new Date() })
      .where(and(eq(products.id, id), eq(products.workspaceId, admin.workspaceId)))
      .returning({ id: products.id });
    if (!updated) return { ok: false, message: "Application not found." };
    await logAudit({
      workspaceId: admin.workspaceId,
      actorType: "admin",
      actorId: admin.id,
      actorLabel: admin.email,
      action: active ? "application.enabled" : "application.disabled",
      targetType: "application",
      targetId: id,
    });
    revalidateTag(publicProductConfigTag(admin.workspaceId), { expire: 0 });
    revalidatePath("/admin/products");
    revalidatePath("/admin/licenses");
    revalidatePath("/admin/sdk");
    return { ok: true, message: active ? "Application enabled." : "Application disabled." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}
