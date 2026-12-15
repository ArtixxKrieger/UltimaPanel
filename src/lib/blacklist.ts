import { and, eq, gt, isNull, or } from "drizzle-orm";
import { dbRead } from "@/lib/db";
import { normalizeIpAddress } from "@/lib/ip";
import { blacklistEntries, type BlacklistType } from "@/lib/db/schema";

export function normalizeBlacklistTarget(type: BlacklistType, rawValue: string): string | null {
  const value = rawValue.trim();
  if (!value || value.length > 200 || /[\u0000-\u001f\u007f]/.test(value)) return null;

  if (type === "hwid") return value;
  return normalizeIpAddress(value);
}

export async function findActiveBlacklistEntry({
  workspaceId,
  ip,
  hwid,
}: {
  workspaceId: string;
  ip?: string | null;
  hwid?: string | null;
}) {
  const normalizedIp = ip ? normalizeBlacklistTarget("ip", ip) : null;
  const normalizedHwid = hwid ? normalizeBlacklistTarget("hwid", hwid) : null;
  if (!normalizedIp && !normalizedHwid) return null;

  const now = new Date();
  return dbRead.query.blacklistEntries.findFirst({
    where: and(
      eq(blacklistEntries.workspaceId, workspaceId),
      or(
        normalizedIp
          ? and(eq(blacklistEntries.type, "ip"), eq(blacklistEntries.targetValue, normalizedIp))
          : undefined,
        normalizedHwid
          ? and(eq(blacklistEntries.type, "hwid"), eq(blacklistEntries.targetValue, normalizedHwid))
          : undefined,
      ),
      or(isNull(blacklistEntries.expiresAt), gt(blacklistEntries.expiresAt, now)),
    ),
    columns: { id: true, type: true, reason: true },
  });
}
