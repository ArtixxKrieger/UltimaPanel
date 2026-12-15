import { and, eq, sql } from "drizzle-orm";
import { after } from "next/server";
import { logAudit } from "@/lib/audit";
import { findActiveBlacklistEntry } from "@/lib/blacklist";
import { db } from "@/lib/db";
import { licenses, type Product } from "@/lib/db/schema";
import { notifyDiscord } from "@/lib/discord";
import { encryptSecret, generateLicenseKey, hashKey, keyPreview } from "@/lib/keys";
import { addDays } from "@/lib/utils";

export type IssuedKey = {
  id: string;
  key: string;
  preview: string;
  durationDays: number;
};

export type IssueInput = {
  workspaceId: string;
  productId: string | null;
  quantity: number;
  /** 0 means lifetime */
  durationDays: number;
  note?: string | null;
  resellerId?: string | null;
  createdBy: string;
  prefix?: string;
  customKeys?: string[];
  salePriceCredits?: number;
  deviceLimit?: number;
  ownerUserId?: string | null;
};

/**
 * Creates keys and returns their plaintext exactly once. Only a hash and an
 * AES-GCM ciphertext are persisted.
 */
export async function issueLicenses(input: IssueInput): Promise<IssuedKey[]> {
  const quantity = Math.max(1, Math.min(input.quantity, 500));
  const durationDays = Math.max(0, Math.min(input.durationDays, 36_500));
  const deviceLimit = Math.max(1, Math.min(input.deviceLimit ?? 1, 10_000));

  const keys = input.customKeys?.length
    ? input.customKeys.map((key) => key.trim().toUpperCase())
    : Array.from({ length: quantity }, () => generateLicenseKey(input.prefix));
  if (keys.some((key) => key.length < 12 || key.length > 72 || !/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(key))) {
    throw new Error("Custom keys must be 12–72 letters, numbers, or hyphens.");
  }
  const generated = keys.map((key) => ({ key, keyHash: hashKey(key) }));
  if (new Set(generated.map((entry) => entry.keyHash)).size !== generated.length) {
    throw new Error("Custom keys must be unique.");
  }
  const plaintextByHash = new Map(generated.map((entry) => [entry.keyHash, entry.key]));

  const inserted = await db
    .insert(licenses)
    .values(
      generated.map(({ key, keyHash }) => ({
        workspaceId: input.workspaceId,
        productId: input.productId,
        keyHash,
        keyCipher: encryptSecret(key),
        keyPreview: keyPreview(key),
        durationDays,
        deviceLimit,
        salePriceCredits: input.salePriceCredits ?? 0,
        expiresAt: null,
        ownerUserId: input.ownerUserId ?? null,
        ownerEmail: input.createdBy,
        resellerId: input.resellerId ?? null,
        note: input.note?.trim() || null,
        createdBy: input.createdBy,
      })),
    )
    .returning({ id: licenses.id, keyHash: licenses.keyHash, keyPreview: licenses.keyPreview });

  return inserted.map((row) => ({
    id: row.id,
    key: plaintextByHash.get(row.keyHash) ?? "",
    preview: row.keyPreview,
    durationDays,
  }));
}

export type ValidationCode =
  | "valid"
  | "invalid_key"
  | "expired"
  | "disabled"
  | "revoked"
  | "product_disabled"
  | "product_mismatch"
  | "application_required"
  | "hwid_required"
  | "device_limit_reached"
  | "blocked_ip"
  | "blocked_hwid";

export type ValidationResponse = {
  valid: boolean;
  code: ValidationCode;
  message: string;
  license?: {
    preview: string;
    product: string | null;
    planDays: number;
    expiresAt: string | null;
    deviceLimit: number;
    activeDevices: number;
  };
};

type ValidateArgs = {
  workspaceId: string;
  key: string;
  hwid?: string | null;
  productSlug?: string;
  ip?: string | null;
  userAgent?: string | null;
};

const MESSAGES: Record<ValidationCode, string> = {
  valid: "License valid.",
  invalid_key: "License key not found.",
  expired: "License has expired.",
  disabled: "License is disabled.",
  revoked: "License has been revoked.",
  product_disabled: "This product is no longer available.",
  product_mismatch: "This key does not belong to the selected product.",
  application_required: "This license must be validated through its application endpoint.",
  hwid_required: "This license requires a hardware ID.",
  device_limit_reached: "This license has reached its device limit.",
  blocked_ip: "This IP address is blocked.",
  blocked_hwid: "This device is blocked.",
};

async function reject(
  code: ValidationCode,
  args: ValidateArgs,
  targetId?: string,
  targetType = "license",
): Promise<ValidationResponse> {
  await logAudit({
    workspaceId: args.workspaceId,
    actorType: "api",
    actorLabel: "license-api",
    action: `license.validate.${code}`,
    targetType,
    targetId: targetId ?? null,
    metadata: { hwid: args.hwid ?? null },
    ip: args.ip ?? null,
  });
  return { valid: false, code, message: MESSAGES[code] };
}

export async function validateLicense(args: ValidateArgs): Promise<ValidationResponse> {
  const trimmedKey = args.key?.trim();
  if (!trimmedKey) return { valid: false, code: "invalid_key", message: "License key is required." };

  const blockedEntry = await findActiveBlacklistEntry(args);
  if (blockedEntry) {
    const code = blockedEntry.type === "ip" ? "blocked_ip" : "blocked_hwid";
    return await reject(code, args, blockedEntry.id, "blacklist_entry");
  }

  const license = await db.query.licenses.findFirst({
    where: and(eq(licenses.keyHash, hashKey(trimmedKey)), eq(licenses.workspaceId, args.workspaceId)),
    with: { product: true },
  });

  if (!license) return await reject("invalid_key", args);
  if (license.product && !args.productSlug) {
    return await reject("application_required", args, license.id);
  }
  if (args.productSlug && license.product?.slug !== args.productSlug) {
    return await reject("product_mismatch", args, license.id);
  }
  if (license.status === "revoked") return await reject("revoked", args, license.id);
  if (license.status === "disabled") return await reject("disabled", args, license.id);

  const product: Product | null = license.product;
  if (product && !product.active) return await reject("product_disabled", args, license.id);

  if (license.expiresAt && license.expiresAt.getTime() <= Date.now()) {
    return await reject("expired", args, license.id);
  }

  const hwid = args.hwid?.trim() || null;
  if (!hwid) return await reject("hwid_required", args, license.id);

  const now = new Date();
  const startsNow = license.expiresAt === null && license.durationDays > 0;
  const expiresAt = startsNow
    ? new Date(addDays(now, license.durationDays).getTime() + license.pendingExtensionMinutes * 60_000)
    : license.expiresAt;
  const normalizedIp = args.ip && args.ip !== "unknown" ? args.ip : null;
  const claimResult = await db.execute<{
    outcome: string;
    is_new: boolean | string;
    active_devices: number | string;
  }>(sql`
    SELECT outcome, is_new, active_devices
    FROM public.claim_license_device(
      ${license.id}::uuid,
      ${hwid}::text,
      ${normalizedIp}::text,
      ${args.userAgent?.slice(0, 400) ?? null}::text
    )
  `);
  const claim = claimResult.rows[0];
  if (!claim || claim.outcome === "missing") return await reject("invalid_key", args);
  if (claim.outcome === "limit_reached") {
    return await reject("device_limit_reached", args, license.id);
  }

  await db
    .update(licenses)
    .set({
      expiresAt: startsNow ? sql`coalesce(${licenses.expiresAt}, ${expiresAt})` : license.expiresAt,
      pendingExtensionMinutes: startsNow
        ? sql`case when ${licenses.expiresAt} is null then 0 else ${licenses.pendingExtensionMinutes} end`
        : license.pendingExtensionMinutes,
      lastValidatedAt: now,
      ...(normalizedIp ? { lastValidatedIp: normalizedIp } : {}),
      validationCount: sql`${licenses.validationCount} + 1`,
      updatedAt: now,
    })
    .where(eq(licenses.id, license.id));

  const isNewDevice = claim.is_new === true || claim.is_new === "t";
  if (isNewDevice) {
    await logAudit({
      workspaceId: args.workspaceId,
      actorType: "api",
      actorLabel: "license-api",
      action: "license.activated",
      targetType: "license",
      targetId: license.id,
      metadata: { preview: license.keyPreview, hwid },
      ip: args.ip ?? null,
    });
    after(() =>
      notifyDiscord({
        workspaceId: args.workspaceId,
        event: "license.activated",
        title: "License activated",
        description: `${license.keyPreview} bound to a device (${claim.active_devices}/${license.deviceLimit}).`,
        fields: [
          { name: "Product", value: product?.name ?? "—", inline: true },
          { name: "HWID", value: hwid.slice(0, 40), inline: true },
        ],
      }),
    );
  }

  return {
    valid: true,
    code: "valid",
    message: MESSAGES.valid,
    license: {
      preview: license.keyPreview,
      product: product?.name ?? null,
      planDays: license.durationDays,
      expiresAt: expiresAt ? expiresAt.toISOString() : null,
      deviceLimit: license.deviceLimit,
      activeDevices: Number(claim.active_devices) || 0,
    },
  };
}

export async function findLicenseByKey(rawKey: string, workspaceId: string) {
  return db.query.licenses.findFirst({
    where: and(eq(licenses.keyHash, hashKey(rawKey.trim())), eq(licenses.workspaceId, workspaceId)),
    with: { product: true },
  });
}
