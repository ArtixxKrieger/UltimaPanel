import { relations, sql } from "drizzle-orm";
import type { PriceUnit } from "@/lib/pricing";
import type { LicenseOption } from "@/lib/license-options";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const licenseStatus = pgEnum("license_status", ["active", "disabled", "revoked"]);
export const actorType = pgEnum("actor_type", ["admin", "system", "reseller", "user", "api"]);
export const resellerTxType = pgEnum("reseller_tx_type", ["topup", "debit", "refund", "adjustment"]);
export const adminTxType = pgEnum("admin_tx_type", ["topup", "debit", "adjustment"]);
export const adminRole = pgEnum("admin_role", ["owner", "admin"]);
export const blacklistType = pgEnum("blacklist_type", ["ip", "hwid"]);
export const applicationStatus = pgEnum("application_status", ["online", "maintenance", "offline"]);
export type BlacklistType = (typeof blacklistType.enumValues)[number];

export const workspaces = pgTable(
  "workspaces",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    publicId: uuid("public_id").notNull().defaultRandom().unique(),
    name: text("name").notNull().default("Ultima"),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("workspaces_default_idx").on(t.isDefault).where(sql`${t.isDefault} = true`)],
);

export const products = pgTable("products", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  description: text("description"),
  active: boolean("active").notNull().default(true),
  serviceStatus: applicationStatus("service_status").notNull().default("online"),
  currentVersion: text("current_version").notNull().default("1.0.0"),
  minimumVersion: text("minimum_version").notNull().default("1.0.0"),
  heartbeatIntervalSeconds: integer("heartbeat_interval_seconds").notNull().default(60),
  forceUpdateUrl: text("force_update_url"),
  maintenanceMessage: text("maintenance_message").notNull().default("Server is under maintenance. Please try again later."),
  requireHmac: boolean("require_hmac").notNull().default(true),
  requireEncryption: boolean("require_encryption").notNull().default(false),
  allowLegacyConnect: boolean("allow_legacy_connect").notNull().default(false),
  remoteConfig: jsonb("remote_config").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  defaultDurationDays: integer("default_duration_days").notNull().default(30),
  licenseOptions: jsonb("license_options").$type<LicenseOption[]>().notNull().default(sql`'[]'::jsonb`),
  apiQuotaPerMinute: integer("api_quota_per_minute").notNull().default(1200),
  priceCredits: integer("price_credits").notNull().default(0),
  priceUnit: text("price_unit").$type<PriceUnit>().notNull().default("day"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("products_workspace_slug_idx").on(t.workspaceId, t.slug),
  check("products_price_credits_check", sql`${t.priceCredits} >= 0`),
  check("products_price_unit_check", sql`${t.priceUnit} in ('hour', 'day')`),
  check("products_default_duration_days_check", sql`${t.defaultDurationDays} >= 0`),
  check("products_api_quota_per_minute_check", sql`${t.apiQuotaPerMinute} >= 60 and ${t.apiQuotaPerMinute} <= 100000`),
]);

export const admins = pgTable(
  "admins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").unique(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name"), 
    email: text("email").notNull().unique(),
    role: adminRole("role").notNull().default("admin"),
    creditBalance: integer("credit_balance").notNull().default(0),
    referrerEmail: text("referrer_email"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("admins_single_owner_idx")
      .on(t.workspaceId, t.role)
      .where(sql`${t.role} = 'owner'`),
    index("admins_workspace_created_idx").on(t.workspaceId, t.createdAt),
    check("admins_credit_balance_check", sql`${t.creditBalance} >= 0`),
  ],
);

export const appUsers = pgTable(
  "app_users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    name: text("name"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("app_users_email_idx").on(t.email)],
);

export const resellers = pgTable("resellers", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id").unique(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  creditBalance: integer("credit_balance").notNull().default(0),
  referrerEmail: text("referrer_email"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("resellers_workspace_created_idx").on(t.workspaceId, t.createdAt),
  check("resellers_credit_balance_check", sql`${t.creditBalance} >= 0`),
]);

export const licenses = pgTable(
  "licenses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
    keyHash: text("key_hash").notNull().unique(),
    keyCipher: text("key_cipher").notNull(),
    keyPreview: text("key_preview").notNull(),
    status: licenseStatus("status").notNull().default("active"),
    durationDays: integer("duration_days").notNull(),
    deviceLimit: integer("device_limit").notNull().default(1),
    pendingExtensionMinutes: integer("pending_extension_minutes").notNull().default(0),
    salePriceCredits: integer("sale_price_credits").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    hwid: text("hwid"),
    hwidLockedAt: timestamp("hwid_locked_at", { withTimezone: true }),
    ownerUserId: text("owner_user_id"),
    ownerEmail: text("owner_email"),
    createdByName: text("created_by_name"),
    resellerId: uuid("reseller_id").references(() => resellers.id, { onDelete: "set null" }),
    note: text("note"),
    createdBy: text("created_by").notNull(),
    lastValidatedAt: timestamp("last_validated_at", { withTimezone: true }),
    lastValidatedIp: text("last_validated_ip"),
    validationCount: integer("validation_count").notNull().default(0),
    hwidResets: integer("hwid_resets").notNull().default(0),
    lastHwidResetAt: timestamp("last_hwid_reset_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("licenses_device_limit_check", sql`${t.deviceLimit} between 1 and 10000`),
    check("licenses_duration_days_check", sql`${t.durationDays} >= 0`),
    index("licenses_status_idx").on(t.status),
    index("licenses_expires_idx").on(t.expiresAt),
    index("licenses_owner_idx").on(t.ownerUserId),
    index("licenses_product_idx").on(t.productId),
    index("licenses_workspace_created_idx").on(t.workspaceId, t.createdAt),
    index("licenses_workspace_status_expires_idx").on(t.workspaceId, t.status, t.expiresAt),
    index("licenses_workspace_product_idx").on(t.workspaceId, t.productId, t.createdAt),
    index("licenses_workspace_reseller_idx").on(t.workspaceId, t.resellerId, t.createdAt),
  ],
);

export const activations = pgTable(
  "activations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    licenseId: uuid("license_id")
      .notNull()
      .references(() => licenses.id, { onDelete: "cascade" }),
    hwid: text("hwid").notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    isActive: boolean("is_active").notNull().default(true),
    deactivatedAt: timestamp("deactivated_at", { withTimezone: true }),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("activations_license_hwid_idx").on(t.licenseId, t.hwid),
    index("activations_license_active_idx").on(t.licenseId, t.isActive),
    index("activations_license_seen_idx").on(t.licenseId, t.isActive, t.lastSeenAt),
    index("activations_hwid_idx").on(t.hwid),
  ],
);

export const adminTransactions = pgTable(
  "admin_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    adminId: uuid("admin_id")
      .notNull()
      .references(() => admins.id, { onDelete: "cascade" }),
    type: adminTxType("type").notNull(),
    amount: integer("amount").notNull(),
    balanceAfter: integer("balance_after").notNull(),
    reason: text("reason"),
    licenseId: uuid("license_id").references(() => licenses.id, { onDelete: "set null" }),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("admin_tx_admin_idx").on(t.adminId),
    index("admin_tx_workspace_created_idx").on(t.workspaceId, t.createdAt),
  ],
);

export const resellerTransactions = pgTable(
  "reseller_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    resellerId: uuid("reseller_id")
      .notNull()
      .references(() => resellers.id, { onDelete: "cascade" }),
    type: resellerTxType("type").notNull(),
    amount: integer("amount").notNull(),
    balanceAfter: integer("balance_after").notNull(),
    reason: text("reason"),
    licenseId: uuid("license_id").references(() => licenses.id, { onDelete: "set null" }),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("reseller_tx_reseller_idx").on(t.resellerId),
    index("reseller_tx_workspace_created_idx").on(t.workspaceId, t.createdAt),
  ],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    actorType: actorType("actor_type").notNull(),
    actorId: text("actor_id"),
    actorLabel: text("actor_label").notNull(),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    ip: text("ip"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("audit_created_idx").on(t.createdAt),
    index("audit_action_idx").on(t.action),
    index("audit_workspace_created_idx").on(t.workspaceId, t.createdAt),
    index("audit_workspace_action_created_idx").on(t.workspaceId, t.action, t.createdAt),
  ],
);

export const appSettings = pgTable(
  "app_settings",
  {
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    value: jsonb("value").$type<unknown>().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.key] })],
);

export const rateLimits = pgTable(
  "rate_limits",
  {
    bucket: text("bucket").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.bucket, t.windowStart] }), index("rate_limits_window_idx").on(t.windowStart)],
);

export const panelSessions = pgTable("panel_sessions", {
  userId: text("user_id").primaryKey(),
  sessionId: text("session_id").notNull(),
  twoFactorVerifiedAt: timestamp("two_factor_verified_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const panelTwoFactor = pgTable("panel_two_factor", {
  userId: text("user_id").primaryKey(),
  secretCipher: text("secret_cipher").notNull(),
  enabledAt: timestamp("enabled_at", { withTimezone: true }),
  lastUsedStep: bigint("last_used_step", { mode: "number" }),
  recoveryCodeHashes: text("recovery_code_hashes").array(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const blacklistEntries = pgTable(
  "blacklist_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    type: blacklistType("type").notNull(),
    targetValue: text("target_value").notNull(),
    reason: text("reason").notNull(),
    createdBy: text("created_by").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("blacklist_workspace_target_idx").on(t.workspaceId, t.type, t.targetValue),
    index("blacklist_workspace_expiry_idx").on(t.workspaceId, t.expiresAt),
  ],
);

export const contributors = pgTable(
  "contributors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    telegramHandle: text("telegram_handle").notNull(),
    roles: text("roles").array().notNull().default(sql`'{}'::text[]`),
    bio: text("bio"),
    avatarUrl: text("avatar_url"),
    featured: boolean("featured").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("contributors_workspace_handle_idx").on(t.workspaceId, sql`lower(${t.telegramHandle})`),
    index("contributors_workspace_created_idx").on(t.workspaceId, t.createdAt),
  ],
);

export const licensesRelations = relations(licenses, ({ one, many }) => ({
  product: one(products, { fields: [licenses.productId], references: [products.id] }),
  reseller: one(resellers, { fields: [licenses.resellerId], references: [resellers.id] }),
  activations: many(activations),
}));

export const activationsRelations = relations(activations, ({ one }) => ({
  license: one(licenses, { fields: [activations.licenseId], references: [licenses.id] }),
}));

export type Workspace = typeof workspaces.$inferSelect;
export type Product = typeof products.$inferSelect;
export type Admin = typeof admins.$inferSelect;
export type Reseller = typeof resellers.$inferSelect;
export type License = typeof licenses.$inferSelect;
export type Activation = typeof activations.$inferSelect;
export type AuditLog = typeof auditLogs.$inferSelect;
export type AdminTransaction = typeof adminTransactions.$inferSelect;
export type ResellerTransaction = typeof resellerTransactions.$inferSelect;
export type BlacklistEntry = typeof blacklistEntries.$inferSelect;
export type PanelSession = typeof panelSessions.$inferSelect;
export type PanelTwoFactor = typeof panelTwoFactor.$inferSelect;
export type Contributor = typeof contributors.$inferSelect;
export type LicenseStatus = (typeof licenseStatus.enumValues)[number];

export const DEFAULT_WORKSPACE_ID = "00000000-0000-0000-0000-000000000001";
export const DEFAULT_PRODUCT_SLUG = "default";
