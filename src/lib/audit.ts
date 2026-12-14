import { db } from "@/lib/db";
import { auditLogs } from "@/lib/db/schema";

type AuditInput = {
  workspaceId: string;
  actorType: "admin" | "system" | "reseller" | "user" | "api";
  actorId?: string | null;
  actorLabel: string;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  metadata?: Record<string, unknown> | null;
  ip?: string | null;
};

/** Best-effort audit write: never let logging break the primary operation. */
export async function logAudit(input: AuditInput): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      workspaceId: input.workspaceId,
      actorType: input.actorType,
      actorId: input.actorId ?? null,
      actorLabel: input.actorLabel,
      action: input.action,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      metadata: input.metadata ?? null,
      ip: input.ip ?? null,
    });
  } catch (error) {
    console.error("[audit] failed to write audit log", error);
  }
}
