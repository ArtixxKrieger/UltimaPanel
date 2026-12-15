"use server";

import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin, requireOwner, requireTwoFactorEnabled } from "@/lib/admin";
import { errorMessage, type ActionResult } from "@/lib/action-shared";
import { logAudit } from "@/lib/audit";
import { databaseErrorText, db, dbRead } from "@/lib/db";
import {
  admins,
  panelSessions,
  resellers,
} from "@/lib/db/schema";
import { cleanText, isSafeUuid } from "@/lib/sanitize";

const resellerSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().email(),
  credits: z.coerce.number().int().min(0).max(1_000_000),
});

export async function createResellerAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    const actor = await requireAdmin();
    const parsed = resellerSchema.safeParse({
      name: cleanText(formData.get("name"), 80),
      email: cleanText(formData.get("email"), 320).toLowerCase(),
      credits: formData.get("credits") || 0,
    });
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input" };
    if (actor.role !== "owner" && parsed.data.credits > 0) {
      return { ok: false, message: "Only the owner can assign starting credits." };
    }

    const email = parsed.data.email.toLowerCase();
    const existingAdmin = await dbRead.query.admins.findFirst({ where: eq(admins.email, email), columns: { id: true } });
    if (existingAdmin) return { ok: false, message: "That email already has admin access." };
    const existing = await dbRead.query.resellers.findFirst({
      where: eq(resellers.email, email),
      columns: { id: true, workspaceId: true, active: true },
    });
    if (existing && existing.workspaceId !== actor.workspaceId) {
      return { ok: false, message: "A reseller with that email already exists." };
    }
    if (existing?.active) return { ok: false, message: "A reseller with that email already exists." };

    const result = existing
      ? await db.execute<{ id: string; credit_balance: number | string }>(sql`
          WITH created AS (
            UPDATE resellers
            SET name = ${parsed.data.name},
                credit_balance = credit_balance + ${parsed.data.credits},
                referrer_email = ${actor.email},
                active = true,
                user_id = NULL,
                updated_at = now()
            WHERE id = ${existing.id}
              AND workspace_id = ${actor.workspaceId}
              AND active = false
            RETURNING id, credit_balance
          ),
          ledger AS (
            INSERT INTO reseller_transactions (
              workspace_id, reseller_id, type, amount, balance_after, reason, created_by
            )
            SELECT ${actor.workspaceId}, id, 'topup'::reseller_tx_type, ${parsed.data.credits}, credit_balance,
              'Reactivation credit', ${actor.email}
            FROM created
            WHERE ${parsed.data.credits} > 0
            RETURNING id
          )
          SELECT created.id, created.credit_balance
          FROM created
          LEFT JOIN ledger ON true
        `)
      : await db.execute<{ id: string; credit_balance: number | string }>(sql`
          WITH created AS (
            INSERT INTO resellers (workspace_id, name, email, credit_balance, referrer_email)
            VALUES (${actor.workspaceId}, ${parsed.data.name}, ${email}, ${parsed.data.credits}, ${actor.email})
            RETURNING id, credit_balance
          ),
          ledger AS (
            INSERT INTO reseller_transactions (
              workspace_id, reseller_id, type, amount, balance_after, reason, created_by
            )
            SELECT ${actor.workspaceId}, id, 'topup'::reseller_tx_type, credit_balance, credit_balance,
              'Initial credit', ${actor.email}
            FROM created
            WHERE credit_balance > 0
            RETURNING id
          )
          SELECT created.id, created.credit_balance
          FROM created
          LEFT JOIN ledger ON true
        `);
    const created = result.rows[0];
    if (!created) return { ok: false, message: "Could not invite reseller." };

    await logAudit({
      workspaceId: actor.workspaceId,
      actorType: "admin",
      actorId: actor.id,
      actorLabel: actor.email,
      action: "reseller.created",
      targetType: "reseller",
      targetId: created.id,
      metadata: { name: parsed.data.name, email, credits: parsed.data.credits },
    });

    revalidatePath("/admin/resellers");
    revalidatePath("/admin/team");
    revalidatePath("/admin");
    return { ok: true, message: "Reseller created. They can sign in using the invited email." };
  } catch (error) {
    if (/resellers_email_unique|duplicate key/i.test(databaseErrorText(error))) {
      return { ok: false, message: "A reseller with that email already exists." };
    }
    return { ok: false, message: errorMessage(error) };
  }
}

export async function topupResellerAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    const owner = await requireOwner();
    const resellerId = String(formData.get("resellerId") ?? "");
    const amount = Number(formData.get("amount"));
    const reasonInput = cleanText(formData.get("reason"), 200);
    if (!isSafeUuid(resellerId) || !Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 100_000) {
      return { ok: false, message: "Enter a non-zero integer amount (max 100,000)." };
    }

    const type = amount > 0 ? "topup" : "adjustment";
    const reason = reasonInput || (type === "topup" ? "Manual top-up" : "Manual adjustment");
    const result = await db.execute<{ balance_after: number | string }>(sql`
      WITH adjusted AS (
        UPDATE resellers
        SET credit_balance = credit_balance + ${amount}, updated_at = now()
        WHERE id = ${resellerId}
          AND workspace_id = ${owner.workspaceId}
          AND active = true
          AND credit_balance + ${amount} >= 0
          AND credit_balance + ${amount} <= 1000000000
        RETURNING id, credit_balance
      ),
      ledger AS (
        INSERT INTO reseller_transactions (
          workspace_id, reseller_id, type, amount, balance_after, reason, created_by
        )
        SELECT ${owner.workspaceId}, id, ${type}::reseller_tx_type, ${amount}, credit_balance,
          ${reason}, ${owner.email}
        FROM adjusted
        RETURNING id
      )
      SELECT adjusted.credit_balance AS balance_after
      FROM adjusted
      INNER JOIN ledger ON true
    `);
    const balanceAfterRaw = result.rows[0]?.balance_after;
    if (balanceAfterRaw === undefined) {
      const target = await dbRead.query.resellers.findFirst({
        where: and(eq(resellers.id, resellerId), eq(resellers.workspaceId, owner.workspaceId)),
        columns: { id: true, creditBalance: true, active: true },
      });
      if (!target) return { ok: false, message: "Reseller not found." };
      if (!target.active) return { ok: false, message: "This reseller is disabled." };
      if (target.creditBalance + amount < 0) return { ok: false, message: "Balance cannot go negative." };
      return { ok: false, message: "Balance cannot exceed 1,000,000,000 credits." };
    }
    const balanceAfter = Number(balanceAfterRaw);

    await logAudit({
      workspaceId: owner.workspaceId,
      actorType: "admin",
      actorId: owner.id,
      actorLabel: owner.email,
      action: "reseller.credits.adjusted",
      targetType: "reseller",
      targetId: resellerId,
      metadata: { amount, balanceAfter, reason },
    });

    revalidatePath("/admin/resellers");
    revalidatePath("/admin/team");
    return { ok: true, message: `Balance updated to ${balanceAfter}.` };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function toggleResellerAction(id: string, active: boolean): Promise<ActionResult> {
  try {
    const admin = await requireAdmin();
    if (!isSafeUuid(id) || typeof active !== "boolean") {
      return { ok: false, message: "Invalid reseller." };
    }
    const target = await dbRead.query.resellers.findFirst({
      where: and(eq(resellers.id, id), eq(resellers.workspaceId, admin.workspaceId)),
      columns: { userId: true },
    });
    if (!target) return { ok: false, message: "Reseller not found." };
    const [updated] = await db
      .update(resellers)
      .set({ active, userId: null, updatedAt: new Date() })
      .where(and(eq(resellers.id, id), eq(resellers.workspaceId, admin.workspaceId)))
      .returning({ id: resellers.id });
    if (!updated) return { ok: false, message: "Reseller not found." };
    if (!active && target.userId) {
      await db.delete(panelSessions).where(eq(panelSessions.userId, target.userId));
    }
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
    revalidatePath("/admin/team");
    revalidatePath("/admin");
    return { ok: true, message: active ? "Reseller enabled." : "Reseller disabled." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function createAdminAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    const owner = await requireOwner();
    const email = cleanText(formData.get("email"), 320).toLowerCase();
    const credits = Number(formData.get("credits") ?? 0);
    if (!z.email().safeParse(email).success) return { ok: false, message: "Enter a valid email address." };
    if (!Number.isInteger(credits) || credits < 0 || credits > 1_000_000) {
      return { ok: false, message: "Starting credits must be a whole number between 0 and 1,000,000." };
    }
    const existingReseller = await dbRead.query.resellers.findFirst({ where: eq(resellers.email, email), columns: { id: true } });
    if (existingReseller) return { ok: false, message: "That email already belongs to a reseller." };
    const existing = await dbRead.query.admins.findFirst({
      where: eq(admins.email, email),
      columns: { id: true, workspaceId: true, role: true, active: true },
    });
    if (existing && (existing.active || existing.workspaceId !== owner.workspaceId || existing.role === "owner")) {
      return { ok: false, message: "That email already has panel access." };
    }
    const result = existing && !existing.active
      ? await db.execute<{ id: string; credit_balance: number }>(sql`
          WITH created AS (
            UPDATE admins
            SET active = true,
                role = 'admin',
                referrer_email = ${owner.email},
                credit_balance = credit_balance + ${credits},
                user_id = NULL
            WHERE id = ${existing.id}
              AND workspace_id = ${owner.workspaceId}
              AND active = false
              AND role = 'admin'
            RETURNING id, workspace_id, credit_balance
          ),
          ledger AS (
            INSERT INTO admin_transactions (
              workspace_id, admin_id, type, amount, balance_after, reason, created_by
            )
            SELECT workspace_id, id, 'topup'::admin_tx_type, ${credits}, credit_balance,
              'Reactivation credit', ${owner.email}
            FROM created
            WHERE ${credits} > 0
            RETURNING id
          )
          SELECT created.id, created.credit_balance
          FROM created
          LEFT JOIN ledger ON true
        `)
      : await db.execute<{ id: string; credit_balance: number }>(sql`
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
    if (/admins_email_unique|duplicate key/i.test(databaseErrorText(error))) {
      return { ok: false, message: "That email already has panel access." };
    }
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
      reason: cleanText(formData.get("reason"), 200) || undefined,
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
          AND active = true
          AND (${parsed.data.amount} > 0 OR credit_balance >= ${Math.abs(parsed.data.amount)})
          AND credit_balance + ${parsed.data.amount} <= 1000000000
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
      const target = await dbRead.query.admins.findFirst({
        where: and(eq(admins.id, parsed.data.adminId), eq(admins.workspaceId, owner.workspaceId)),
        columns: { id: true, role: true, active: true, creditBalance: true },
      });
      if (!target || target.role !== "admin" || !target.active) return { ok: false, message: "Admin not found." };
      if (target.creditBalance + parsed.data.amount < 0) return { ok: false, message: "Balance cannot go below zero." };
      return { ok: false, message: "Balance cannot exceed 1,000,000,000 credits." };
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
    if (!isSafeUuid(input?.id) || (input.kind !== "admin" && input.kind !== "reseller")) {
      return { ok: false, message: "Invalid panel account." };
    }
    await requireTwoFactorEnabled(actor.id);
    if (input.kind === "admin") {
      await requireOwner();
      const target = await dbRead.query.admins.findFirst({
        where: and(eq(admins.id, input.id), eq(admins.workspaceId, actor.workspaceId)),
        columns: { role: true, userId: true, email: true, active: true },
      });
      if (!target || !target.active) return { ok: false, message: "Admin not found." };
      if (target.role === "owner") return { ok: false, message: "The owner account cannot be removed here." };
      const [updated] = await db
        .update(admins)
        .set({ active: false, userId: null })
        .where(and(eq(admins.id, input.id), eq(admins.workspaceId, actor.workspaceId), eq(admins.active, true)))
        .returning({ id: admins.id });
      if (!updated) return { ok: false, message: "Admin not found." };
      if (target.userId) await db.delete(panelSessions).where(eq(panelSessions.userId, target.userId));
    } else {
      const target = await dbRead.query.resellers.findFirst({
        where: and(eq(resellers.id, input.id), eq(resellers.workspaceId, actor.workspaceId)),
        columns: { userId: true, email: true, active: true },
      });
      if (!target || !target.active) return { ok: false, message: "Reseller not found." };
      const [updated] = await db
        .update(resellers)
        .set({ active: false, userId: null, updatedAt: new Date() })
        .where(and(eq(resellers.id, input.id), eq(resellers.workspaceId, actor.workspaceId), eq(resellers.active, true)))
        .returning({ id: resellers.id });
      if (!updated) return { ok: false, message: "Reseller not found." };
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
    revalidatePath("/admin");
    return { ok: true, message: "Panel access removed." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}
