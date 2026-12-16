"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath, revalidateTag } from "next/cache";
import { z } from "zod";
import { requireAdmin, requireOwner } from "@/lib/admin";
import { errorMessage, type ActionResult } from "@/lib/action-shared";
import { logAudit } from "@/lib/audit";
import { normalizeBlacklistTarget } from "@/lib/blacklist";
import { db, dbRead } from "@/lib/db";
import { appSettings, blacklistEntries } from "@/lib/db/schema";
import { durationToMinutes, MAX_DURATION_MINUTES } from "@/lib/duration";
import { isValidAccentColor, normalizeAccentColor } from "@/lib/accent";
import { cleanText } from "@/lib/sanitize";
import { workspaceSettingsTag } from "@/lib/workspace-settings";
import { PUBLIC_API_MODE_KEY, publicApiModeTag } from "@/lib/public-api-guard";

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
      targetValue: cleanText(formData.get("targetValue"), 200),
      reason: cleanText(formData.get("reason"), 200),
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

    const entry = await dbRead.query.blacklistEntries.findFirst({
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

export async function saveAccentColorAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    const owner = await requireOwner();
    const rawColor = String(formData.get("accentColor") ?? "").trim();
    if (!isValidAccentColor(rawColor)) {
      return { ok: false, message: "Choose a valid six-digit hex color, for example #c8f75a." };
    }
    const accentColor = normalizeAccentColor(rawColor);
    await db
      .insert(appSettings)
      .values({ workspaceId: owner.workspaceId, key: "accent_color", value: accentColor, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: [appSettings.workspaceId, appSettings.key],
        set: { value: accentColor, updatedAt: new Date() },
      });
    await logAudit({
      workspaceId: owner.workspaceId,
      actorType: "admin",
      actorId: owner.id,
      actorLabel: owner.email,
      action: "settings.accent_color.updated",
      targetType: "settings",
      targetId: "accent_color",
      metadata: { accentColor },
    });
    revalidateTag(workspaceSettingsTag(owner.workspaceId), { expire: 0 });
    revalidatePath("/admin", "layout");
    revalidatePath("/admin/settings");
    return { ok: true, message: "Accent color saved." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function savePublicApiModeAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    const owner = await requireOwner();
    const mode = formData.get("mode") === "shed" ? "shed" : "normal";
    await db
      .insert(appSettings)
      .values({ workspaceId: owner.workspaceId, key: PUBLIC_API_MODE_KEY, value: mode, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: [appSettings.workspaceId, appSettings.key],
        set: { value: mode, updatedAt: new Date() },
      });
    await logAudit({
      workspaceId: owner.workspaceId,
      actorType: "admin",
      actorId: owner.id,
      actorLabel: owner.email,
      action: "settings.public_api_mode.updated",
      targetType: "settings",
      targetId: PUBLIC_API_MODE_KEY,
      metadata: { mode },
    });
    revalidateTag(workspaceSettingsTag(owner.workspaceId), { expire: 0 });
    revalidateTag(publicApiModeTag(owner.workspaceId), { expire: 0 });
    revalidatePath("/admin/settings");
    return {
      ok: true,
      message:
        mode === "shed"
          ? "Public API is now shedding load. Admin access remains available."
          : "Public API is serving traffic normally.",
    };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function savePanelNameAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    const owner = await requireOwner();
    const name = cleanText(formData.get("panelName"), 60);
    if (name.length < 2) return { ok: false, message: "Panel name must be 2–60 characters." };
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
    revalidateTag(workspaceSettingsTag(owner.workspaceId), { expire: 0 });
    revalidatePath("/admin", "layout");
    revalidatePath("/admin/settings");
    return { ok: true, message: "Panel name saved." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}
