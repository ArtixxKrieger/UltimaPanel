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

const rejectionSeen = new Map<string, number>();
const REJECTION_DEDUPE_MS = 60_000;
const REJECTION_MAP_LIMIT = 20_000;
let rejectionWindowStartedAt = 0;
let rejectionWindowCount = 0;

function rejectionAuditBudget(): number {
  const configured = Number(process.env.AUDIT_REJECTION_LIMIT ?? 300);
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 300;
}

/**
 * Rejected license validations are attacker-controlled. Keep at most one row
 * per IP/key/code per minute and cap total rejection audit writes per instance.
 */
export function shouldAuditRejectedValidation(input: {
  workspaceId: string;
  code: string;
  ip: string | null;
  hwid: string | null;
  key: string;
}): boolean {
  const now = Date.now();
  const bucketKey = `${input.workspaceId}:${input.code}:${input.ip ?? "unknown"}:${input.hwid ?? input.key}`;
  const nextAllowed = rejectionSeen.get(bucketKey);
  if (nextAllowed && nextAllowed > now) return false;

  if (now - rejectionWindowStartedAt >= REJECTION_DEDUPE_MS) {
    rejectionWindowStartedAt = now;
    rejectionWindowCount = 0;
  }
  if (rejectionWindowCount >= rejectionAuditBudget()) return false;
  rejectionWindowCount += 1;
  rejectionSeen.set(bucketKey, now + REJECTION_DEDUPE_MS);

  if (rejectionSeen.size > REJECTION_MAP_LIMIT) {
    for (const [key, expiry] of rejectionSeen) {
      if (expiry <= now) rejectionSeen.delete(key);
      if (rejectionSeen.size <= REJECTION_MAP_LIMIT / 2) break;
    }
    while (rejectionSeen.size > REJECTION_MAP_LIMIT) {
      const oldest = rejectionSeen.keys().next().value;
      if (oldest === undefined) break;
      rejectionSeen.delete(oldest);
    }
  }
  return true;
}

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
