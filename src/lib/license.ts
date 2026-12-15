import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { logAudit } from "@/lib/audit";
import { findActiveBlacklistEntry } from "@/lib/blacklist";
import { databaseErrorText, db, dbRead } from "@/lib/db";
import { licenses, type Product } from "@/lib/db/schema";
import { notifyDiscord } from "@/lib/discord";
import { normalizeIpAddress } from "@/lib/ip";
import { encryptSecret, generateLicenseKey, hashKey, keyPreview } from "@/lib/keys";
import { UserError } from "@/lib/user-error";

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
  wallet?: { type: "admin" | "reseller"; id: string; cost: number } | null;
};

export type IssueResult = {
  keys: IssuedKey[];
  balanceAfter: number | null;
};

/**
 * Creates keys and returns their plaintext exactly once. Only a hash and an
 * AES-GCM ciphertext are persisted. Wallet debit, ledger row, and license
 * inserts happen in one PostgreSQL function call so a partial failure cannot
 * charge a customer without issuing keys.
 */
export async function issueLicenses(input: IssueInput): Promise<IssueResult> {
  const quantity = Math.max(1, Math.min(input.quantity, 500));
  const durationDays = Math.max(0, Math.min(input.durationDays, 36_500));
  const deviceLimit = Math.max(1, Math.min(input.deviceLimit ?? 1, 10_000));

  const keys = input.customKeys?.length
    ? input.customKeys.map((key) => key.trim().toUpperCase())
    : Array.from({ length: quantity }, () => generateLicenseKey(input.prefix));
  if (keys.length > 500) {
    throw new UserError("A key batch is limited to 500 keys.");
  }
  if (keys.some((key) => key.length < 12 || key.length > 72 || !/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(key))) {
    throw new UserError("Custom keys must be 12–72 letters, numbers, or hyphens.");
  }
  const generated = keys.map((key) => ({ id: randomUUID(), key, keyHash: hashKey(key) }));
  if (new Set(generated.map((entry) => entry.keyHash)).size !== generated.length) {
    throw new UserError("Custom keys must be unique.");
  }

  const rows = generated.map(({ id, key, keyHash }) => ({
    id,
    product_id: input.productId,
    key_hash: keyHash,
    key_cipher: encryptSecret(key),
    key_preview: keyPreview(key),
    duration_days: durationDays,
    device_limit: deviceLimit,
    sale_price_credits: input.salePriceCredits ?? 0,
    owner_user_id: input.ownerUserId ?? null,
    owner_email: input.createdBy,
    reseller_id: input.resellerId ?? null,
    note: input.note?.trim() || null,
  }));

  const walletType = input.wallet?.type ?? "owner";
  const walletId = input.wallet?.id ?? null;
  const cost = input.wallet?.cost ?? 0;

  let resultRow: { outcome: string; balance_after: number | string | null; inserted_count: number | string } | undefined;
  try {
    const result = await db.execute<{
      outcome: string;
      balance_after: number | string | null;
      inserted_count: number | string;
    }>(sql`
      SELECT outcome, balance_after, inserted_count
      FROM public.issue_licenses_charged(
        ${input.workspaceId}::uuid,
        ${walletType}::text,
        ${walletId}::uuid,
        ${cost}::integer,
        ${input.createdBy}::text,
        ${JSON.stringify(rows)}::jsonb
      )
    `);
    resultRow = result.rows[0];
  } catch (error) {
    if (/duplicate key|license_insert_count_mismatch/i.test(databaseErrorText(error))) {
      throw new UserError("One or more keys already exist. Retry with different custom keys.");
    }
    throw error;
  }

  if (!resultRow) throw new Error("Key issuance returned no result.");
  if (resultRow.outcome === "insufficient_credits") {
    throw new UserError("Insufficient credits for this batch.");
  }
  if (resultRow.outcome === "duplicate_key") {
    throw new UserError("One or more keys already exist. Retry with different custom keys.");
  }
  if (resultRow.outcome === "invalid_wallet") {
    throw new UserError("Your panel account could not be charged for this batch.");
  }
  if (resultRow.outcome !== "ok") {
    throw new Error(`Key issuance failed: ${resultRow.outcome}`);
  }

  return {
    keys: generated.map((entry) => ({
      id: entry.id,
      key: entry.key,
      preview: keyPreview(entry.key),
      durationDays,
    })),
    balanceAfter: resultRow.balance_after === null ? null : Number(resultRow.balance_after),
  };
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
  | "application_offline"
  | "application_maintenance"
  | "app_version_required"
  | "update_required"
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
  appVersion?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  allowLegacyVersionBypass?: boolean;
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
  application_offline: "This application is currently offline.",
  application_maintenance: "This application is under maintenance.",
  app_version_required: "Send appVersion to use this application endpoint.",
  update_required: "Update the application before validating this license.",
  hwid_required: "This license requires a hardware ID.",
  device_limit_reached: "This license has reached its device limit.",
  blocked_ip: "This IP address is blocked.",
  blocked_hwid: "This device is blocked.",
};

function compareVersions(left: string, right: string) {
  const leftParts = left.split(".").map(Number);
  const rightParts = right.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function normalizeHwid(raw: string | null | undefined): string | null {
  return raw ? raw.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 200) || null : null;
}

async function reject(
  code: ValidationCode,
  args: ValidateArgs,
  targetId?: string,
  targetType = "license",
  message?: string,
): Promise<ValidationResponse> {
  after(() =>
    logAudit({
      workspaceId: args.workspaceId,
      actorType: "api",
      actorLabel: "license-api",
      action: `license.validate.${code}`,
      targetType,
      targetId: targetId ?? null,
      metadata: { hwid: normalizeHwid(args.hwid) },
      ip: normalizeIpAddress(args.ip),
    }),
  );
  return { valid: false, code, message: message ?? MESSAGES[code] };
}

export async function validateLicense(args: ValidateArgs): Promise<ValidationResponse> {
  const trimmedKey = args.key?.trim();
  if (!trimmedKey || /[\u0000-\u001F\u007F]/.test(trimmedKey)) {
    return { valid: false, code: "invalid_key", message: "License key is required." };
  }

  const normalizedIp = normalizeIpAddress(args.ip);
  const hwid = normalizeHwid(args.hwid);
  const userAgent = args.userAgent
    ? args.userAgent.replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, 400) || null
    : null;

  const blockedEntry = await findActiveBlacklistEntry({
    workspaceId: args.workspaceId,
    ip: normalizedIp,
    hwid,
  });
  if (blockedEntry) {
    const code = blockedEntry.type === "ip" ? "blocked_ip" : "blocked_hwid";
    return await reject(code, args, blockedEntry.id, "blacklist_entry");
  }

  const license = await dbRead.query.licenses.findFirst({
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
  if (product) {
    if (!product.active) return await reject("product_disabled", args, license.id);
    if (product.serviceStatus === "offline") {
      return await reject("application_offline", args, license.id);
    }
    if (product.serviceStatus === "maintenance") {
      return await reject(
        "application_maintenance",
        args,
        license.id,
        "license",
        product.maintenanceMessage || MESSAGES.application_maintenance,
      );
    }
    if (!args.allowLegacyVersionBypass) {
      if (product.minimumVersion !== "0.0.0" && !args.appVersion) {
        return await reject("app_version_required", args, license.id);
      }
      if (args.appVersion && compareVersions(args.appVersion, product.minimumVersion) < 0) {
        return await reject("update_required", args, license.id);
      }
    }
  }

  if (license.expiresAt && license.expiresAt.getTime() <= Date.now()) {
    return await reject("expired", args, license.id);
  }

  if (!hwid) return await reject("hwid_required", args, license.id);

  const claimResult = await db.execute<{
    outcome: string;
    is_new: boolean | string;
    active_devices: number | string;
    expires_at: Date | string | null;
  }>(sql`
    SELECT outcome, is_new, active_devices, expires_at
    FROM public.claim_license_device(
      ${license.id}::uuid,
      ${hwid}::text,
      ${normalizedIp}::text,
      ${userAgent}::text
    )
  `);
  const claim = claimResult.rows[0];
  if (!claim || claim.outcome === "missing") return await reject("invalid_key", args);
  if (claim.outcome === "limit_reached") {
    return await reject("device_limit_reached", args, license.id);
  }

  const claimsExpiresAt = claim.expires_at ? new Date(claim.expires_at) : null;
  const expiresAt = claimsExpiresAt && !Number.isNaN(claimsExpiresAt.getTime()) ? claimsExpiresAt : license.expiresAt;
  if (expiresAt && expiresAt.getTime() <= Date.now()) {
    return await reject("expired", args, license.id);
  }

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
      ip: normalizedIp,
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
  return dbRead.query.licenses.findFirst({
    where: and(eq(licenses.keyHash, hashKey(rawKey.trim())), eq(licenses.workspaceId, workspaceId)),
    with: { product: true },
  });
}
