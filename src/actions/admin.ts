"use server";

import { and, eq, gte, gt, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import {
  adminExists,
  AuthError,
  getPanelRole,
  isAdmin,
  requireAdmin,
  requireOwner,
  requirePanelAccess,
} from "@/lib/admin";
import { auth, getSessionUser } from "@/lib/auth/server";
import { logAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import {
  admins,
  appSettings,
  licenses,
  panelSessions,
  products,
  resellers,
  resellerTransactions,
} from "@/lib/db/schema";
import { notifyDiscord, WEBHOOK_SETTING_KEY } from "@/lib/discord";
import { apiKeyPreview, decryptSecret, generateApiKey, hashApiKey } from "@/lib/keys";
import { issueLicenses, type IssuedKey } from "@/lib/license";
import { addDays, slugify } from "@/lib/utils";

export type ActionResult = {
  ok: boolean;
  message?: string;
  keys?: { key: string; preview: string }[];
  secret?: string;
};

function errorMessage(error: unknown): string {
  if (error instanceof AuthError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}

const generateSchema = z.object({
  productId: z.string().min(1),
  quantity: z.coerce.number().int().min(1).max(500),
  durationDays: z.coerce.number().int().min(0).max(36_500),
  note: z.string().max(200).optional(),
  prefix: z.string().max(8).optional(),
  customKeys: z.string().max(50_000).optional(),
});

export async function generateKeysAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    const { user, role } = await requirePanelAccess();
    const parsed = generateSchema.safeParse({
      productId: formData.get("productId"),
      quantity: formData.get("quantity"),
      durationDays: formData.get("durationDays"),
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

    const productId = parsed.data.productId === "none" ? null : parsed.data.productId;
    let salePriceCredits = productId ? 0 : 1;
    let resellerId: string | null = null;
    if (productId) {
      const product = await db.query.products.findFirst({
        where: eq(products.id, productId),
        columns: { id: true, name: true, keyPriceCredits: true, active: true },
      });
      if (!product) return { ok: false, message: "Product not found." };
      if (!product.active) return { ok: false, message: "Product is disabled." };
      salePriceCredits = product.keyPriceCredits;
    }

    const quantity = customKeys?.length ?? parsed.data.quantity;
    let debitedBalance: number | null = null;
    if (role === "reseller") {
      const reseller = await db.query.resellers.findFirst({
        where: eq(resellers.userId, user.id),
        columns: { id: true, creditBalance: true, name: true, active: true },
      });
      if (!reseller?.active) return { ok: false, message: "Reseller account is inactive." };
      resellerId = reseller.id;
      const cost = salePriceCredits * quantity;
      const [debited] = await db
        .update(resellers)
        .set({ creditBalance: sql`${resellers.creditBalance} - ${cost}`, updatedAt: new Date() })
        .where(and(eq(resellers.id, reseller.id), gte(resellers.creditBalance, cost)))
        .returning({ creditBalance: resellers.creditBalance });
      if (!debited) return { ok: false, message: "Insufficient credits for this batch." };
      debitedBalance = debited.creditBalance;
    }

    let keys: IssuedKey[] = [];
    let resellerTransactionId: string | null = null;
    try {
      keys = await issueLicenses({
        productId,
        quantity,
        customKeys,
        durationDays: parsed.data.durationDays,
        salePriceCredits,
        resellerId,
        note: parsed.data.note,
        createdBy: user.email,
        prefix: parsed.data.prefix,
      });
      if (resellerId && debitedBalance !== null) {
        const [transaction] = await db
          .insert(resellerTransactions)
          .values({
            resellerId,
            type: "debit",
            amount: -(salePriceCredits * quantity),
            balanceAfter: debitedBalance,
            reason: `${quantity} key(s)`,
            createdBy: user.email,
          })
          .returning({ id: resellerTransactions.id });
        resellerTransactionId = transaction?.id ?? null;
        if (!transaction) throw new Error("Could not record reseller credit usage.");
      }

      await logAudit({
        actorType: role === "reseller" ? "reseller" : "admin",
        actorId: user.id,
        actorLabel: user.email,
        action: "licenses.generated",
        targetType: "license_batch",
        metadata: {
          count: keys.length,
          durationDays: parsed.data.durationDays,
          productId,
          resellerId,
        },
      });
    } catch (error) {
      if (keys.length) {
        await db.delete(licenses).where(inArray(licenses.id, keys.map((key) => key.id)));
      }
      if (resellerId && debitedBalance !== null) {
        if (resellerTransactionId) {
          await db
            .delete(resellerTransactions)
            .where(eq(resellerTransactions.id, resellerTransactionId));
        }
        await db
          .update(resellers)
          .set({ creditBalance: sql`${resellers.creditBalance} + ${salePriceCredits * quantity}`, updatedAt: new Date() })
          .where(eq(resellers.id, resellerId));
      }
      throw error;
    }

    after(() =>
      notifyDiscord({
        event: "licenses.generated",
        title: `${keys.length} license${keys.length === 1 ? "" : "s"} generated`,
        description: `${user.email} created keys (${parsed.data.durationDays === 0 ? "lifetime" : `${parsed.data.durationDays}d`}).`,
      }),
    );
    revalidatePath("/admin/licenses");
    revalidatePath("/admin");
    return {
      ok: true,
      message: `${keys.length} key${keys.length === 1 ? "" : "s"} generated. Copy them now — they are shown once.`,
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
    const { user, role } = await requirePanelAccess();
    const license = await db.query.licenses.findFirst({
      where: eq(licenses.id, input.licenseId),
      columns: {
        id: true,
        keyPreview: true,
        status: true,
        expiresAt: true,
        durationDays: true,
        hwid: true,
        hwidResets: true,
        resellerId: true,
      },
    });
    if (!license) return { ok: false, message: "License not found." };
    if (role === "reseller") {
      const reseller = await db.query.resellers.findFirst({
        where: eq(resellers.userId, user.id),
        columns: { id: true },
      });
      if (!reseller || reseller.id !== license.resellerId) {
        return { ok: false, message: "License not found on your reseller account." };
      }
    }

    const now = new Date();
    let message = "Updated.";

    switch (input.intent) {
      case "disable":
        await db.update(licenses).set({ status: "disabled", updatedAt: now }).where(eq(licenses.id, license.id));
        message = "License disabled.";
        break;
      case "enable":
        await db.update(licenses).set({ status: "active", updatedAt: now }).where(eq(licenses.id, license.id));
        message = "License enabled.";
        break;
      case "revoke":
        await db.update(licenses).set({ status: "revoked", updatedAt: now }).where(eq(licenses.id, license.id));
        message = "License revoked.";
        break;
      case "reset_hwid":
        await db
          .update(licenses)
          .set({
            hwid: null,
            hwidLockedAt: null,
            hwidResets: sql`${licenses.hwidResets} + 1`,
            lastHwidResetAt: now,
            updatedAt: now,
          })
          .where(eq(licenses.id, license.id));
        message = "HWID reset. The next validation binds a new device.";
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
            .where(eq(licenses.id, license.id));
        } else {
          await db
            .update(licenses)
            .set({ durationDays: license.durationDays + days, updatedAt: now })
            .where(eq(licenses.id, license.id));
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
            expiresAt: license.expiresAt && days > 0 ? addDays(new Date(), days) : null,
            updatedAt: now,
          })
          .where(eq(licenses.id, license.id));
        message = days === 0 ? "License changed to lifetime." : `License duration changed to ${days} days.`;
        break;
      }
      case "delete":
        await db.delete(licenses).where(eq(licenses.id, license.id));
        message = "License deleted.";
        break;
      default:
        return { ok: false, message: "Unknown action." };
    }

    await logAudit({
      actorType: role === "reseller" ? "reseller" : "admin",
      actorId: user.id,
      actorLabel: user.email,
      action: `license.${input.intent}`,
      targetType: "license",
      targetId: license.id,
      metadata: { preview: license.keyPreview, days: input.days ?? null },
    });
    if (input.intent === "revoke") {
      after(() =>
        notifyDiscord({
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

const productSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(2).max(80),
  slug: z.string().max(48).optional(),
  description: z.string().max(400).optional(),
  defaultDurationDays: z.coerce.number().int().min(0).max(36_500),
  keyPriceCredits: z.coerce.number().int().min(0).max(1_000_000),
  hwidLock: z.boolean(),
  active: z.boolean(),
});

export async function upsertProductAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    const admin = await requireAdmin();
    const parsed = productSchema.safeParse({
      id: formData.get("id") || undefined,
      name: formData.get("name"),
      slug: formData.get("slug") || undefined,
      description: formData.get("description") || undefined,
      defaultDurationDays: formData.get("defaultDurationDays"),
      keyPriceCredits: formData.get("keyPriceCredits") || 0,
      hwidLock: formData.get("hwidLock") === "on",
      active: formData.get("active") === "on",
    });
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input" };

    const slug = slugify(parsed.data.slug || parsed.data.name);
    if (!slug) return { ok: false, message: "Slug is required." };

    if (parsed.data.id) {
      await db
        .update(products)
        .set({
          name: parsed.data.name,
          slug,
          description: parsed.data.description ?? null,
          defaultDurationDays: parsed.data.defaultDurationDays,
          keyPriceCredits: parsed.data.keyPriceCredits,
          hwidLock: parsed.data.hwidLock,
          active: parsed.data.active,
          updatedAt: new Date(),
        })
        .where(eq(products.id, parsed.data.id));
    } else {
      const existing = await db.query.products.findFirst({ where: eq(products.slug, slug), columns: { id: true } });
      if (existing) return { ok: false, message: "A product with that slug already exists." };
      await db.insert(products).values({
        name: parsed.data.name,
        slug,
        description: parsed.data.description ?? null,
        defaultDurationDays: parsed.data.defaultDurationDays,
        keyPriceCredits: parsed.data.keyPriceCredits,
        hwidLock: parsed.data.hwidLock,
        active: parsed.data.active,
      });
    }

    await logAudit({
      actorType: "admin",
      actorId: admin.id,
      actorLabel: admin.email,
      action: parsed.data.id ? "product.updated" : "product.created",
      targetType: "product",
      targetId: parsed.data.id ?? slug,
      metadata: { name: parsed.data.name, slug },
    });

    revalidatePath("/admin/products");
    revalidatePath("/admin/licenses");
    return { ok: true, message: parsed.data.id ? "Product updated." : "Product created." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function toggleProductAction(id: string, active: boolean): Promise<ActionResult> {
  try {
    const admin = await requireAdmin();
    await db.update(products).set({ active, updatedAt: new Date() }).where(eq(products.id, id));
    await logAudit({
      actorType: "admin",
      actorId: admin.id,
      actorLabel: admin.email,
      action: active ? "product.enabled" : "product.disabled",
      targetType: "product",
      targetId: id,
    });
    revalidatePath("/admin/products");
    return { ok: true, message: active ? "Product enabled." : "Product disabled." };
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

    const secret = generateApiKey();
    const [created] = await db
      .insert(resellers)
      .values({
        name: parsed.data.name,
        email,
        apiKeyHash: hashApiKey(secret),
        apiKeyPreview: apiKeyPreview(secret),
        creditBalance: parsed.data.credits,
        referrerEmail: admin.email,
      })
      .returning({ id: resellers.id, creditBalance: resellers.creditBalance });

    if (parsed.data.credits > 0 && created) {
      await db.insert(resellerTransactions).values({
        resellerId: created.id,
        type: "topup",
        amount: parsed.data.credits,
        balanceAfter: created.creditBalance,
        reason: "Initial credit",
        createdBy: admin.email,
      });
    }

    await logAudit({
      actorType: "admin",
      actorId: admin.id,
      actorLabel: admin.email,
      action: "reseller.created",
      targetType: "reseller",
      targetId: created?.id ?? email,
      metadata: { name: parsed.data.name, email, credits: parsed.data.credits },
    });

    revalidatePath("/admin/resellers");
    return { ok: true, message: "Reseller created. Copy the API key now — it is shown once.", secret };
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
      where: eq(resellers.id, resellerId),
      columns: { id: true, creditBalance: true, name: true },
    });
    if (!reseller) return { ok: false, message: "Reseller not found." };
    if (reseller.creditBalance + amount < 0) return { ok: false, message: "Balance cannot go negative." };

    const balanceAfter = reseller.creditBalance + amount;
    await db
      .update(resellers)
      .set({ creditBalance: balanceAfter, updatedAt: new Date() })
      .where(eq(resellers.id, reseller.id));
    await db.insert(resellerTransactions).values({
      resellerId: reseller.id,
      type: amount > 0 ? "topup" : "adjustment",
      amount,
      balanceAfter,
      reason,
      createdBy: admin.email,
    });

    await logAudit({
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

export async function rotateResellerKeyAction(resellerId: string): Promise<ActionResult> {
  try {
    const admin = await requireAdmin();
    const secret = generateApiKey();
    const [updated] = await db
      .update(resellers)
      .set({ apiKeyHash: hashApiKey(secret), apiKeyPreview: apiKeyPreview(secret), updatedAt: new Date() })
      .where(eq(resellers.id, resellerId))
      .returning({ id: resellers.id });
    if (!updated) return { ok: false, message: "Reseller not found." };

    await logAudit({
      actorType: "admin",
      actorId: admin.id,
      actorLabel: admin.email,
      action: "reseller.key.rotated",
      targetType: "reseller",
      targetId: resellerId,
    });
    revalidatePath("/admin/resellers");
    return { ok: true, message: "API key rotated. Copy it now.", secret };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function toggleResellerAction(id: string, active: boolean): Promise<ActionResult> {
  try {
    const admin = await requireAdmin();
    await db.update(resellers).set({ active, updatedAt: new Date() }).where(eq(resellers.id, id));
    await logAudit({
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
    const admin = await requireAdmin();
    const url = String(formData.get("webhookUrl") ?? "").trim();
    if (url && !/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\//.test(url)) {
      return { ok: false, message: "Enter a valid Discord webhook URL." };
    }

    await db
      .insert(appSettings)
      .values({ key: WEBHOOK_SETTING_KEY, value: url, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: url, updatedAt: new Date() },
      });

    await logAudit({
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
    await requireAdmin();
    await notifyDiscord({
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
    if (!z.email().safeParse(email).success) return { ok: false, message: "Enter a valid email address." };
    const existing = await db.query.admins.findFirst({ where: eq(admins.email, email), columns: { id: true } });
    if (existing) return { ok: false, message: "That email already has panel access." };
    const existingReseller = await db.query.resellers.findFirst({ where: eq(resellers.email, email), columns: { id: true } });
    if (existingReseller) return { ok: false, message: "That email already belongs to a reseller." };
    const [created] = await db
      .insert(admins)
      .values({ email, role: "admin", referrerEmail: owner.email })
      .returning({ id: admins.id });
    if (!created) return { ok: false, message: "Could not invite admin." };

    await logAudit({
      actorType: "admin",
      actorId: owner.id,
      actorLabel: owner.email,
      action: "admin.invited",
      targetType: "admin",
      targetId: created.id,
      metadata: { email },
    });
    revalidatePath("/admin/team");
    return { ok: true, message: "Admin added. They can sign up using this email to access the panel." };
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
        where: eq(admins.id, input.id),
        columns: { role: true, userId: true, email: true },
      });
      if (!target) return { ok: false, message: "Admin not found." };
      if (target.role === "owner") return { ok: false, message: "The owner account cannot be removed here." };
      await db.delete(admins).where(eq(admins.id, input.id));
      if (target.userId) await db.delete(panelSessions).where(eq(panelSessions.userId, target.userId));
    } else {
      const target = await db.query.resellers.findFirst({
        where: eq(resellers.id, input.id),
        columns: { userId: true, email: true },
      });
      if (!target) return { ok: false, message: "Reseller not found." };
      await db.delete(resellers).where(eq(resellers.id, input.id));
      if (target.userId) await db.delete(panelSessions).where(eq(panelSessions.userId, target.userId));
    }

    await logAudit({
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

export async function bulkLicenseCommand(input: {
  intent: "reset_hwid" | "extend" | "delete";
  days?: number;
}): Promise<ActionResult> {
  try {
    const owner = await requireOwner();
    let affected: { id: string }[] = [];
    if (input.intent === "reset_hwid") {
      affected = await db
        .update(licenses)
        .set({
          hwid: null,
          hwidLockedAt: null,
          hwidResets: sql`${licenses.hwidResets} + 1`,
          lastHwidResetAt: new Date(),
          updatedAt: new Date(),
        })
        .where(sql`${licenses.hwid} is not null`)
        .returning({ id: licenses.id });
    } else if (input.intent === "extend") {
      const days = Math.max(1, Math.min(input.days ?? 30, 36_500));
      affected = await db
        .update(licenses)
        .set({
          expiresAt: sql`case when ${licenses.expiresAt} is null then null else ${licenses.expiresAt} + (${days} * interval '1 day') end`,
          durationDays: sql`case when ${licenses.expiresAt} is null then ${licenses.durationDays} + ${days} else ${licenses.durationDays} end`,
          updatedAt: new Date(),
        })
        .where(and(eq(licenses.status, "active"), gt(licenses.durationDays, 0)))
        .returning({ id: licenses.id });
    } else {
      affected = await db.delete(licenses).returning({ id: licenses.id });
    }

    await logAudit({
      actorType: "admin",
      actorId: owner.id,
      actorLabel: owner.email,
      action: `licenses.bulk.${input.intent}`,
      targetType: "license_batch",
      metadata: { count: affected.length, days: input.days ?? null },
    });
    revalidatePath("/admin/licenses");
    revalidatePath("/admin");
    return { ok: true, message: `${affected.length} key${affected.length === 1 ? "" : "s"} updated.` };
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
      .values({ key: "panel_name", value: name, updatedAt: new Date() })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: name, updatedAt: new Date() } });
    await logAudit({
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
    const role = await getPanelRole(user);
    if (!role && (await adminExists())) {
      return { ok: false, message: "This account has not been invited to the panel." };
    }
    const { data } = await auth.getSession();
    const sessionId = data?.session?.id;
    if (!sessionId) return { ok: false, message: "Could not verify the login session. Try again." };
    await db
      .insert(panelSessions)
      .values({ userId: user.id, sessionId, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: panelSessions.userId,
        set: { sessionId, updatedAt: new Date() },
      });
    return { ok: true };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function claimAdminAction(): Promise<ActionResult> {
  const user = await getSessionUser();
  if (!user) return { ok: false, message: "Sign in first." };
  if (await isAdmin(user)) return { ok: true, message: "You already have admin access." };

  try {
    const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(admins);
    if ((row?.count ?? 0) > 0) {
      return { ok: false, message: "An owner already exists. Ask them to grant you access." };
    }

    await db.insert(admins).values({ userId: user.id, email: user.email.toLowerCase(), role: "owner" });
    await logAudit({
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
  return { ok: true, message: "Owner access claimed." };
}

export async function adminRevealKeyAction(
  licenseId: string,
): Promise<{ ok: boolean; key?: string; message?: string }> {
  try {
    const { user, role } = await requirePanelAccess();
    const license = await db.query.licenses.findFirst({
      where: eq(licenses.id, licenseId),
      columns: { id: true, keyCipher: true, keyPreview: true, resellerId: true },
    });
    if (!license) return { ok: false, message: "License not found." };
    if (role === "reseller") {
      const reseller = await db.query.resellers.findFirst({
        where: eq(resellers.userId, user.id),
        columns: { id: true },
      });
      if (!reseller || reseller.id !== license.resellerId) {
        return { ok: false, message: "License not found on your reseller account." };
      }
    }

    await logAudit({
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
