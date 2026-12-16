import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { dbRead } from "@/lib/db";
import { DEFAULT_WORKSPACE_ID } from "@/lib/db/schema";
import { getPublicApiMode, type PublicApiMode } from "@/lib/public-api-guard";

let cached: { ok: boolean; apiMode: PublicApiMode; expiresAt: number; checkedAt: string } | null = null;

export async function GET() {
  const now = Date.now();
  if (cached && cached.expiresAt > now) {
    return NextResponse.json(
      {
        ok: cached.ok,
        db: cached.ok ? "up" : "down",
        apiMode: cached.apiMode,
        time: cached.checkedAt,
        cached: true,
      },
      { status: cached.ok ? 200 : 503, headers: { "cache-control": "no-store" } },
    );
  }

  let ok = false;
  try {
    await dbRead.execute(sql`select 1`);
    ok = true;
  } catch {
    ok = false;
  }
  let apiMode: PublicApiMode = "normal";
  try {
    apiMode = await getPublicApiMode(DEFAULT_WORKSPACE_ID);
  } catch {
    apiMode = ok ? "normal" : "shed";
  }
  const checkedAt = new Date().toISOString();
  cached = { ok, apiMode, expiresAt: now + 10_000, checkedAt };
  return NextResponse.json(
    { ok, db: ok ? "up" : "down", apiMode, time: checkedAt, cached: false },
    { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
