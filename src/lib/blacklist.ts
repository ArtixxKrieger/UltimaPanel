import { and, eq, gt, isNull, or } from "drizzle-orm";
import { isIP } from "node:net";
import { db } from "@/lib/db";
import { blacklistEntries, type BlacklistType } from "@/lib/db/schema";

export function normalizeBlacklistTarget(type: BlacklistType, rawValue: string): string | null {
  const value = rawValue.trim();
  if (!value || value.length > 200 || /[\u0000-\u001f\u007f]/.test(value)) return null;

  if (type === "hwid") return value;
  const family = isIP(value);
  if (family === 0) return null;
  if (family === 4) return value;

  const canonical = new URL(`http://[${value}]`).hostname.slice(1, -1).toLowerCase();
  const mappedIpv4 = canonical.match(/^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/);
  if (mappedIpv4) {
    const high = Number.parseInt(mappedIpv4[1], 16);
    const low = Number.parseInt(mappedIpv4[2], 16);
    return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
  }
  return canonical;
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
  return db.query.blacklistEntries.findFirst({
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
