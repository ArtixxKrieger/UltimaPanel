import { timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";

const RETENTION_DAYS = 30;
const WEBHOOK_RETENTION_DAYS = 30;
const RATE_LIMIT_RETENTION_HOURS = 2;
const BLACKLIST_EXPIRED_GRACE_DAYS = 7;
const BATCH_SIZE = 50_000;

async function batchDelete(query: ReturnType<typeof sql>): Promise<number> {
  const result = await db.execute<{ deleted_count: number | string }>(query);
  return Number(result.rows[0]?.deleted_count ?? 0);
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "Cron secret is not configured." }, { status: 503 });
  }

  const expected = Buffer.from(`Bearer ${secret}`);
  const authorization = Buffer.from(request.headers.get("authorization") ?? "");
  if (authorization.length !== expected.length || !timingSafeEqual(authorization, expected)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const now = Date.now();
  const auditCutoff = new Date(now - RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const webhookCutoff = new Date(now - WEBHOOK_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const rateLimitCutoff = new Date(now - RATE_LIMIT_RETENTION_HOURS * 60 * 60 * 1000);
  const blacklistCutoff = new Date(now - BLACKLIST_EXPIRED_GRACE_DAYS * 24 * 60 * 60 * 1000);

  const deletedAuditLogs = await batchDelete(sql`
    WITH deleted AS (
      DELETE FROM audit_logs
      WHERE ctid IN (
        SELECT ctid FROM audit_logs WHERE created_at < ${auditCutoff} LIMIT ${BATCH_SIZE}
      )
      RETURNING 1
    )
    SELECT count(*)::int AS deleted_count FROM deleted
  `);

  const deletedRateLimits = await batchDelete(sql`
    WITH deleted AS (
      DELETE FROM rate_limits
      WHERE ctid IN (
        SELECT ctid FROM rate_limits WHERE window_start < ${rateLimitCutoff} LIMIT ${BATCH_SIZE}
      )
      RETURNING 1
    )
    SELECT count(*)::int AS deleted_count FROM deleted
  `);

  const deletedWebhooks = await batchDelete(sql`
    WITH deleted AS (
      DELETE FROM webhook_deliveries
      WHERE ctid IN (
        SELECT ctid FROM webhook_deliveries WHERE created_at < ${webhookCutoff} LIMIT ${BATCH_SIZE}
      )
      RETURNING 1
    )
    SELECT count(*)::int AS deleted_count FROM deleted
  `);

  const deletedBlacklistEntries = await batchDelete(sql`
    WITH deleted AS (
      DELETE FROM blacklist_entries
      WHERE ctid IN (
        SELECT ctid FROM blacklist_entries
        WHERE expires_at IS NOT NULL AND expires_at < ${blacklistCutoff}
        LIMIT ${BATCH_SIZE}
      )
      RETURNING 1
    )
    SELECT count(*)::int AS deleted_count FROM deleted
  `);

  return NextResponse.json({
    deletedCount: deletedAuditLogs,
    deletedAuditLogs,
    deletedRateLimits,
    deletedWebhooks,
    deletedBlacklistEntries,
    retentionDays: RETENTION_DAYS,
  });
}
