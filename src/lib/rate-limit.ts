import { and, lt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { rateLimits } from "@/lib/db/schema";

export type RateLimitResult = {
  allowed: boolean;
  count: number;
  limit: number;
  resetAt: Date;
};

/**
 * Fixed-window rate limiter backed by Postgres so it works across serverless instances.
 */
export async function rateLimit(
  bucket: string,
  limit: number,
  windowSeconds = 60,
): Promise<RateLimitResult> {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  const windowStart = new Date(Math.floor(now / windowMs) * windowMs);
  const resetAt = new Date(windowStart.getTime() + windowMs);

  const [row] = await db
    .insert(rateLimits)
    .values({ bucket, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: [rateLimits.bucket, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + 1` },
    })
    .returning({ count: rateLimits.count });

  if (Math.random() < 0.02) {
    const cutoff = new Date(now - 3_600_000);
    void db
      .delete(rateLimits)
      .where(and(lt(rateLimits.windowStart, cutoff)))
      .catch(() => undefined);
  }

  const count = row?.count ?? limit + 1;
  return { allowed: count <= limit, count, limit, resetAt };
}
