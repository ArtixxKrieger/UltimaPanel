import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { logAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { licenses, products, resellers, resellerTransactions } from "@/lib/db/schema";
import { hashApiKey } from "@/lib/keys";
import { issueLicenses, type IssuedKey } from "@/lib/license";
import { rateLimit } from "@/lib/rate-limit";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, authorization",
};

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

async function authenticate(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token) return { error: "Missing bearer API key." as const, status: 401 as const };

  const reseller = await db.query.resellers.findFirst({ where: eq(resellers.apiKeyHash, hashApiKey(token)) });
  if (!reseller) return { error: "Invalid API key." as const, status: 401 as const };
  if (!reseller.active) return { error: "Reseller account is disabled." as const, status: 403 as const };
  return { reseller };
}

const createSchema = z.object({
  quantity: z.coerce.number().int().min(1).max(100),
  durationDays: z.coerce.number().int().min(0).max(36_500),
  productId: z.string().uuid().nullable().optional(),
  note: z.string().max(200).optional(),
});

export async function GET(request: Request) {
  const auth = await authenticate(request);
  if ("error" in auth) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status, headers: CORS });
  }

  const rows = await db
    .select({
      id: licenses.id,
      preview: licenses.keyPreview,
      status: licenses.status,
      durationDays: licenses.durationDays,
      expiresAt: licenses.expiresAt,
      hwid: licenses.hwid,
      createdAt: licenses.createdAt,
    })
    .from(licenses)
    .where(eq(licenses.resellerId, auth.reseller.id))
    .orderBy(desc(licenses.createdAt))
    .limit(100);

  return NextResponse.json(
    {
      ok: true,
      reseller: {
        name: auth.reseller.name,
        creditBalance: auth.reseller.creditBalance,
        apiKeyPreview: auth.reseller.apiKeyPreview,
      },
      licenses: rows,
    },
    { headers: CORS },
  );
}

export async function POST(request: Request) {
  const auth = await authenticate(request);
  if ("error" in auth) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status, headers: CORS });
  }

  const limit = await rateLimit(`reseller:${auth.reseller.id}`, 30, 60);
  if (!limit.allowed) {
    return NextResponse.json({ ok: false, error: "Rate limit exceeded." }, { status: 429, headers: CORS });
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Expected a JSON body." }, { status: 400, headers: CORS });
  }

  const parsed = createSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid body." },
      { status: 400, headers: CORS },
    );
  }

  const { quantity, durationDays, productId, note } = parsed.data;
  let pricePerKey = 1;
  if (productId) {
    const product = await db.query.products.findFirst({
      where: eq(products.id, productId),
      columns: { id: true, active: true, keyPriceCredits: true },
    });
    if (!product) {
      return NextResponse.json({ ok: false, error: "Product not found." }, { status: 404, headers: CORS });
    }
    if (!product.active) {
      return NextResponse.json({ ok: false, error: "Product is disabled." }, { status: 400, headers: CORS });
    }
    pricePerKey = product.keyPriceCredits;
  }
  const cost = pricePerKey * quantity;

  const [debited] = await db
    .update(resellers)
    .set({
      creditBalance: sql`${resellers.creditBalance} - ${cost}`,
      updatedAt: new Date(),
    })
    .where(and(eq(resellers.id, auth.reseller.id), gte(resellers.creditBalance, cost)))
    .returning({ creditBalance: resellers.creditBalance });

  if (!debited) {
    return NextResponse.json(
      { ok: false, error: "Insufficient credits." },
      { status: 402, headers: CORS },
    );
  }

  let keys: IssuedKey[] = [];
  let transactionId: string | null = null;
  try {
    keys = await issueLicenses({
      productId: productId ?? null,
      quantity,
      durationDays,
      salePriceCredits: pricePerKey,
      note,
      resellerId: auth.reseller.id,
      createdBy: `reseller:${auth.reseller.name}`,
    });
    const [transaction] = await db
      .insert(resellerTransactions)
      .values({
        resellerId: auth.reseller.id,
        type: "debit",
        amount: -cost,
        balanceAfter: debited.creditBalance,
        reason: `${quantity} key(s) at ${pricePerKey} credits each`,
        createdBy: `reseller:${auth.reseller.email}`,
      })
      .returning({ id: resellerTransactions.id });
    transactionId = transaction?.id ?? null;
    if (!transaction) throw new Error("Could not record reseller credit usage.");

    await logAudit({
      actorType: "reseller",
      actorId: auth.reseller.id,
      actorLabel: auth.reseller.email,
      action: "reseller.keys.generated",
      targetType: "license_batch",
      metadata: { quantity, durationDays, productId: productId ?? null, cost },
    });
  } catch (error) {
    console.error("[reseller] key generation failed, refunding credits", error);
    if (keys.length) {
      await db.delete(licenses).where(inArray(licenses.id, keys.map((key) => key.id)));
    }
    if (transactionId) {
      await db.delete(resellerTransactions).where(eq(resellerTransactions.id, transactionId));
    }
    await db
      .update(resellers)
      .set({ creditBalance: sql`${resellers.creditBalance} + ${cost}`, updatedAt: new Date() })
      .where(eq(resellers.id, auth.reseller.id));
    return NextResponse.json(
      { ok: false, error: "Key generation failed. Credits were refunded." },
      { status: 500, headers: CORS },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      creditBalance: debited.creditBalance,
      keys: keys.map((key) => ({ key: key.key, preview: key.preview })),
    },
    { status: 201, headers: CORS },
  );
}
