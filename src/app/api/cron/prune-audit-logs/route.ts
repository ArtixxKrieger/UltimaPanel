import { timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";

const RETENTION_DAYS = 30;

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

  const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const result = await db.execute<{ deleted_count: number }>(sql`
    WITH deleted AS (
      DELETE FROM audit_logs
      WHERE created_at < ${cutoff}
      RETURNING 1
    )
    SELECT count(*)::int AS deleted_count
    FROM deleted
  `);

  return NextResponse.json({
    deletedCount: Number(result.rows[0]?.deleted_count ?? 0),
    retentionDays: RETENTION_DAYS,
  });
}
