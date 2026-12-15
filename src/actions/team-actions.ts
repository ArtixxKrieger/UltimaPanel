"use server";

import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin, requireOwner, requireTwoFactorEnabled } from "@/lib/admin";
import { errorMessage, type ActionResult } from "@/lib/action-shared";
import { logAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import {
  admins,
  panelSessions,
  resellers,
  resellerTransactions,
} from "@/lib/db/schema";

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
    await requireTwoFactorEnabled(actor.id);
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
