"use server";

import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireOwner, AuthError } from "@/lib/admin";
import { errorMessage, type ActionResult } from "@/lib/action-shared";
import { logAudit } from "@/lib/audit";
import {
  CONTRIBUTOR_ROLES,
  canManageContributors,
  isAllowedAvatarUrl,
  normalizeTelegramHandle,
  type ContributorPreviewResult,
} from "@/lib/contributors";
import { db, dbRead } from "@/lib/db";
import { contributors } from "@/lib/db/schema";
import { cleanText } from "@/lib/sanitize";
import { fetchTelegramProfile } from "@/lib/telegram-profile";
import { UserError } from "@/lib/user-error";

async function requireContributorManager() {
  const owner = await requireOwner();
  if (!canManageContributors(owner.role, owner.email)) {
    throw new AuthError("Only the designated owner account can manage contributors.", 403);
  }
  return owner;
}

export async function previewContributorProfileAction(input: string): Promise<ContributorPreviewResult> {
  try {
    await requireContributorManager();
    const profile = await fetchTelegramProfile(input);
    return { ok: true, profile };
  } catch (error) {
    if (error instanceof AuthError || error instanceof UserError) {
      return { ok: false, message: error.message };
    }
    return { ok: false, message: errorMessage(error) };
  }
}

export async function addContributorAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    const owner = await requireContributorManager();
    const handle = normalizeTelegramHandle(formData.get("telegram"));
    if (!handle) {
      return { ok: false, message: "Enter a valid Telegram username or t.me link." };
    }

    const name = cleanText(formData.get("name"), 120);
    if (name.length < 2) {
      return { ok: false, message: "Enter the contributor's display name." };
    }

    const roleInput = cleanText(formData.get("role"), 60);
    const role = (CONTRIBUTOR_ROLES as readonly string[]).includes(roleInput) ? roleInput : "Contributor";
    const bio = cleanText(formData.get("bio"), 500) || null;
    const avatarInput = String(formData.get("avatarUrl") ?? "").trim();
    const avatarUrl = isAllowedAvatarUrl(avatarInput) ? avatarInput : null;

    const existing = await dbRead.query.contributors.findFirst({
      where: and(
        eq(contributors.workspaceId, owner.workspaceId),
        sql`lower(${contributors.telegramHandle}) = ${handle.toLowerCase()}`,
      ),
      columns: { id: true },
    });
    if (existing) {
      return { ok: false, message: `@${handle} is already listed as a contributor.` };
    }

    const [created] = await db
      .insert(contributors)
      .values({
        workspaceId: owner.workspaceId,
        name,
        telegramHandle: handle,
        role,
        bio,
        avatarUrl,
      })
      .returning({ id: contributors.id });
    if (!created) return { ok: false, message: "Could not add contributor. Please try again." };

    await logAudit({
      workspaceId: owner.workspaceId,
      actorType: "admin",
      actorId: owner.id,
      actorLabel: owner.email,
      action: "contributor.created",
      targetType: "contributor",
      targetId: created.id,
      metadata: { name, telegramHandle: handle, role, hasAvatar: Boolean(avatarUrl), hasBio: Boolean(bio) },
    });

    revalidatePath("/admin/contributors");
    return { ok: true, message: `${name} added as ${role}.` };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}
