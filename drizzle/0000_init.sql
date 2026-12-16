-- Ultima Panel baseline schema.
-- This single file replaces the previous incremental 0000-0022 migration chain.
-- Statements are idempotent so the baseline can also be applied to a database
-- that was migrated from the old chain; new schema changes should be added as
-- separate drizzle-kit generated migrations.
DO $$ BEGIN
  CREATE TYPE "public"."actor_type" AS ENUM('admin', 'system', 'reseller', 'user', 'api');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  CREATE TYPE "public"."admin_role" AS ENUM('owner', 'admin');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  CREATE TYPE "public"."admin_tx_type" AS ENUM('topup', 'debit', 'adjustment');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  CREATE TYPE "public"."application_status" AS ENUM('online', 'maintenance', 'offline');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  CREATE TYPE "public"."blacklist_type" AS ENUM('ip', 'hwid');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  CREATE TYPE "public"."license_status" AS ENUM('active', 'disabled', 'revoked');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  CREATE TYPE "public"."reseller_tx_type" AS ENUM('topup', 'debit', 'refund', 'adjustment');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "activations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"license_id" uuid NOT NULL,
	"hwid" text NOT NULL,
	"ip" text,
	"user_agent" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"deactivated_at" timestamp with time zone,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "admin_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"admin_id" uuid NOT NULL,
	"type" "admin_tx_type" NOT NULL,
	"amount" integer NOT NULL,
	"balance_after" integer NOT NULL,
	"reason" text,
	"license_id" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "admins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text,
	"workspace_id" uuid NOT NULL,
	"name" text,
	"email" text NOT NULL,
	"role" "admin_role" DEFAULT 'admin' NOT NULL,
	"credit_balance" integer DEFAULT 0 NOT NULL,
	"referrer_email" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admins_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "admins_email_unique" UNIQUE("email"),
	CONSTRAINT "admins_credit_balance_check" CHECK ("admins"."credit_balance" >= 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app_settings" (
	"workspace_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_settings_workspace_id_key_pk" PRIMARY KEY("workspace_id","key")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"actor_type" "actor_type" NOT NULL,
	"actor_id" text,
	"actor_label" text NOT NULL,
	"action" text NOT NULL,
	"target_type" text,
	"target_id" text,
	"metadata" jsonb,
	"ip" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "blacklist_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"type" "blacklist_type" NOT NULL,
	"target_value" text NOT NULL,
	"reason" text NOT NULL,
	"created_by" text NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "contributors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"telegram_handle" text NOT NULL,
	"roles" text[] DEFAULT '{}'::text[] NOT NULL,
	"bio" text,
	"avatar_url" text,
	"featured" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "licenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"product_id" uuid,
	"key_hash" text NOT NULL,
	"key_cipher" text NOT NULL,
	"key_preview" text NOT NULL,
	"status" "license_status" DEFAULT 'active' NOT NULL,
	"duration_days" integer NOT NULL,
	"device_limit" integer DEFAULT 1 NOT NULL,
	"pending_extension_minutes" integer DEFAULT 0 NOT NULL,
	"sale_price_credits" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone,
	"hwid" text,
	"hwid_locked_at" timestamp with time zone,
	"owner_user_id" text,
	"owner_email" text,
	"created_by_name" text,
	"reseller_id" uuid,
	"note" text,
	"created_by" text NOT NULL,
	"last_validated_at" timestamp with time zone,
	"last_validated_ip" text,
	"validation_count" integer DEFAULT 0 NOT NULL,
	"hwid_resets" integer DEFAULT 0 NOT NULL,
	"last_hwid_reset_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "licenses_key_hash_unique" UNIQUE("key_hash"),
	CONSTRAINT "licenses_device_limit_check" CHECK ("licenses"."device_limit" between 1 and 10000),
	CONSTRAINT "licenses_duration_days_check" CHECK ("licenses"."duration_days" >= 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "panel_sessions" (
	"user_id" text PRIMARY KEY NOT NULL,
	"session_id" text NOT NULL,
	"two_factor_verified_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "panel_two_factor" (
	"user_id" text PRIMARY KEY NOT NULL,
	"secret_cipher" text NOT NULL,
	"enabled_at" timestamp with time zone,
	"last_used_step" bigint,
	"recovery_code_hashes" text[],
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"active" boolean DEFAULT true NOT NULL,
	"service_status" "application_status" DEFAULT 'online' NOT NULL,
	"current_version" text DEFAULT '1.0.0' NOT NULL,
	"minimum_version" text DEFAULT '1.0.0' NOT NULL,
	"heartbeat_interval_seconds" integer DEFAULT 60 NOT NULL,
	"force_update_url" text,
	"maintenance_message" text DEFAULT 'Server is under maintenance. Please try again later.' NOT NULL,
	"require_hmac" boolean DEFAULT true NOT NULL,
	"require_encryption" boolean DEFAULT false NOT NULL,
	"allow_legacy_connect" boolean DEFAULT false NOT NULL,
	"remote_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"default_duration_days" integer DEFAULT 30 NOT NULL,
	"license_options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"api_quota_per_minute" integer DEFAULT 1200 NOT NULL,
	"price_credits" integer DEFAULT 0 NOT NULL,
	"price_unit" text DEFAULT 'day' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_price_credits_check" CHECK ("products"."price_credits" >= 0),
	CONSTRAINT "products_price_unit_check" CHECK ("products"."price_unit" in ('hour', 'day')),
	CONSTRAINT "products_default_duration_days_check" CHECK ("products"."default_duration_days" >= 0),
	CONSTRAINT "products_api_quota_per_minute_check" CHECK ("products"."api_quota_per_minute" >= 60 and "products"."api_quota_per_minute" <= 100000)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "rate_limits" (
	"bucket" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "rate_limits_bucket_window_start_pk" PRIMARY KEY("bucket","window_start")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "reseller_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"reseller_id" uuid NOT NULL,
	"type" "reseller_tx_type" NOT NULL,
	"amount" integer NOT NULL,
	"balance_after" integer NOT NULL,
	"reason" text,
	"license_id" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "resellers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"credit_balance" integer DEFAULT 0 NOT NULL,
	"referrer_email" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "resellers_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "resellers_email_unique" UNIQUE("email"),
	CONSTRAINT "resellers_credit_balance_check" CHECK ("resellers"."credit_balance" >= 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "workspaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"public_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text DEFAULT 'Ultima' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspaces_public_id_unique" UNIQUE("public_id")
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "activations" ADD CONSTRAINT "activations_license_id_licenses_id_fk" FOREIGN KEY ("license_id") REFERENCES "public"."licenses"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "admin_transactions" ADD CONSTRAINT "admin_transactions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "admin_transactions" ADD CONSTRAINT "admin_transactions_admin_id_admins_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."admins"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "admin_transactions" ADD CONSTRAINT "admin_transactions_license_id_licenses_id_fk" FOREIGN KEY ("license_id") REFERENCES "public"."licenses"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "admins" ADD CONSTRAINT "admins_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app_settings" ADD CONSTRAINT "app_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "blacklist_entries" ADD CONSTRAINT "blacklist_entries_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "contributors" ADD CONSTRAINT "contributors_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "licenses" ADD CONSTRAINT "licenses_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "licenses" ADD CONSTRAINT "licenses_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "licenses" ADD CONSTRAINT "licenses_reseller_id_resellers_id_fk" FOREIGN KEY ("reseller_id") REFERENCES "public"."resellers"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "products" ADD CONSTRAINT "products_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "reseller_transactions" ADD CONSTRAINT "reseller_transactions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "reseller_transactions" ADD CONSTRAINT "reseller_transactions_reseller_id_resellers_id_fk" FOREIGN KEY ("reseller_id") REFERENCES "public"."resellers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "reseller_transactions" ADD CONSTRAINT "reseller_transactions_license_id_licenses_id_fk" FOREIGN KEY ("license_id") REFERENCES "public"."licenses"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "resellers" ADD CONSTRAINT "resellers_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "activations_license_hwid_idx" ON "activations" USING btree ("license_id","hwid");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "activations_license_active_idx" ON "activations" USING btree ("license_id","is_active");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "activations_license_seen_idx" ON "activations" USING btree ("license_id","is_active","last_seen_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "activations_hwid_idx" ON "activations" USING btree ("hwid");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "admin_tx_admin_idx" ON "admin_transactions" USING btree ("admin_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "admin_tx_workspace_created_idx" ON "admin_transactions" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "admins_single_owner_idx" ON "admins" USING btree ("workspace_id","role") WHERE "admins"."role" = 'owner';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "admins_workspace_created_idx" ON "admins" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_created_idx" ON "audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_action_idx" ON "audit_logs" USING btree ("action");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_workspace_created_idx" ON "audit_logs" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_workspace_action_created_idx" ON "audit_logs" USING btree ("workspace_id","action","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "blacklist_workspace_target_idx" ON "blacklist_entries" USING btree ("workspace_id","type","target_value");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "blacklist_workspace_expiry_idx" ON "blacklist_entries" USING btree ("workspace_id","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "contributors_workspace_handle_idx" ON "contributors" USING btree ("workspace_id",lower("telegram_handle"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contributors_workspace_created_idx" ON "contributors" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "licenses_status_idx" ON "licenses" USING btree ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "licenses_expires_idx" ON "licenses" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "licenses_owner_idx" ON "licenses" USING btree ("owner_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "licenses_product_idx" ON "licenses" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "licenses_workspace_created_idx" ON "licenses" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "licenses_workspace_status_expires_idx" ON "licenses" USING btree ("workspace_id","status","expires_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "licenses_workspace_product_idx" ON "licenses" USING btree ("workspace_id","product_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "licenses_workspace_reseller_idx" ON "licenses" USING btree ("workspace_id","reseller_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "products_workspace_slug_idx" ON "products" USING btree ("workspace_id","slug");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rate_limits_window_idx" ON "rate_limits" USING btree ("window_start");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reseller_tx_reseller_idx" ON "reseller_transactions" USING btree ("reseller_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reseller_tx_workspace_created_idx" ON "reseller_transactions" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resellers_workspace_created_idx" ON "resellers" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "workspaces_default_idx" ON "workspaces" USING btree ("is_default") WHERE "workspaces"."is_default" = true;
--> statement-breakpoint
-- Custom database functions and indexes (not represented by Drizzle schema.ts).
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS licenses_key_preview_trgm_idx ON licenses USING gin (key_preview gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS licenses_owner_email_trgm_idx ON licenses USING gin (owner_email gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS licenses_created_by_name_trgm_idx ON licenses USING gin (created_by_name gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS licenses_note_trgm_idx ON licenses USING gin (note gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS licenses_hwid_trgm_idx ON licenses USING gin (hwid gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS activations_hwid_trgm_idx ON activations USING gin (hwid gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS audit_action_trgm_idx ON audit_logs USING gin (action gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS audit_actor_trgm_idx ON audit_logs USING gin (actor_label gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS audit_target_trgm_idx ON audit_logs USING gin (target_id gin_trgm_ops);--> statement-breakpoint
DROP FUNCTION IF EXISTS public.claim_license_device(uuid, text, text, text);--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.claim_license_device(
  p_license_id uuid,
  p_hwid text,
  p_ip text,
  p_user_agent text
)
RETURNS TABLE (outcome text, is_new boolean, active_devices integer, expires_at timestamptz)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_limit integer;
  v_existing_id uuid;
  v_existing_active boolean;
  v_active integer;
  v_now timestamptz := now();
  v_duration integer;
  v_pending integer;
  v_expires timestamptz;
  v_outcome text;
  v_is_new boolean := false;
BEGIN
  IF p_hwid IS NULL OR btrim(p_hwid) = '' THEN
    RETURN QUERY SELECT 'missing'::text, false, 0, NULL::timestamptz;
    RETURN;
  END IF;

  SELECT l.device_limit, l.duration_days, l.pending_extension_minutes, l.expires_at
    INTO v_limit, v_duration, v_pending, v_expires
  FROM licenses l
  WHERE l.id = p_license_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'missing'::text, false, 0, NULL::timestamptz;
    RETURN;
  END IF;

  SELECT a.id, a.is_active INTO v_existing_id, v_existing_active
  FROM activations a
  WHERE a.license_id = p_license_id AND a.hwid = p_hwid
  FOR UPDATE;

  IF FOUND THEN
    IF NOT v_existing_active THEN
      SELECT count(*)::integer INTO v_active
      FROM activations a
      WHERE a.license_id = p_license_id AND a.is_active = true;

      IF v_active >= v_limit THEN
        RETURN QUERY SELECT 'limit_reached'::text, false, v_active, v_expires;
        RETURN;
      END IF;

      UPDATE activations a
      SET is_active = true,
          deactivated_at = NULL,
          last_seen_at = v_now,
          ip = COALESCE(p_ip, a.ip),
          user_agent = COALESCE(p_user_agent, a.user_agent)
      WHERE a.id = v_existing_id;

      v_active := v_active + 1;
      v_outcome := 'reactivated';
      v_is_new := true;
    ELSE
      UPDATE activations a
      SET last_seen_at = v_now,
          ip = COALESCE(p_ip, a.ip),
          user_agent = COALESCE(p_user_agent, a.user_agent)
      WHERE a.id = v_existing_id;

      SELECT count(*)::integer INTO v_active
      FROM activations a
      WHERE a.license_id = p_license_id AND a.is_active = true;
      v_outcome := 'existing';
    END IF;
  ELSE
    SELECT count(*)::integer INTO v_active
    FROM activations a
    WHERE a.license_id = p_license_id AND a.is_active = true;

    IF v_active >= v_limit THEN
      RETURN QUERY SELECT 'limit_reached'::text, false, v_active, v_expires;
      RETURN;
    END IF;

    INSERT INTO activations (license_id, hwid, ip, user_agent, is_active, first_seen_at, last_seen_at)
    VALUES (p_license_id, p_hwid, p_ip, p_user_agent, true, v_now, v_now);

    v_active := v_active + 1;
    v_outcome := 'activated';
    v_is_new := true;
  END IF;

  IF v_expires IS NULL AND v_duration > 0 THEN
    v_expires := v_now + (v_duration * interval '1 day') + (v_pending * interval '1 minute');
    v_pending := 0;
  END IF;

  UPDATE licenses l
  SET hwid = p_hwid,
      hwid_locked_at = COALESCE(l.hwid_locked_at, v_now),
      expires_at = v_expires,
      pending_extension_minutes = v_pending,
      last_validated_at = v_now,
      last_validated_ip = COALESCE(p_ip, l.last_validated_ip),
      validation_count = l.validation_count + 1,
      updated_at = v_now
  WHERE l.id = p_license_id;

  RETURN QUERY SELECT v_outcome, v_is_new, v_active, v_expires;
END;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.reset_license_devices(
  p_workspace_id uuid,
  p_license_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ids uuid[];
  v_count integer;
BEGIN
  IF p_license_id IS NOT NULL THEN
    PERFORM 1 FROM licenses l
    WHERE l.id = p_license_id AND l.workspace_id = p_workspace_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN 0;
    END IF;

    UPDATE activations a
    SET is_active = false, deactivated_at = now()
    WHERE a.license_id = p_license_id AND a.is_active = true;

    UPDATE licenses l
    SET hwid = NULL,
        hwid_locked_at = NULL,
        hwid_resets = l.hwid_resets + 1,
        last_hwid_reset_at = now(),
        updated_at = now()
    WHERE l.id = p_license_id AND l.workspace_id = p_workspace_id;
    RETURN 1;
  END IF;

  PERFORM 1 FROM licenses l
  WHERE l.workspace_id = p_workspace_id
  ORDER BY l.id
  FOR UPDATE;

  SELECT array_agg(l.id) INTO v_ids
  FROM licenses l
  WHERE l.workspace_id = p_workspace_id
    AND (
      l.hwid IS NOT NULL
      OR EXISTS (
        SELECT 1 FROM activations a
        WHERE a.license_id = l.id AND a.is_active = true
      )
    );

  IF v_ids IS NULL THEN
    RETURN 0;
  END IF;

  v_count := cardinality(v_ids);

  UPDATE activations a
  SET is_active = false, deactivated_at = now()
  WHERE a.license_id = ANY(v_ids) AND a.is_active = true;

  UPDATE licenses l
  SET hwid = NULL,
      hwid_locked_at = NULL,
      hwid_resets = l.hwid_resets + 1,
      last_hwid_reset_at = now(),
      updated_at = now()
  WHERE l.id = ANY(v_ids);

  RETURN v_count;
END;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.reset_license_devices_batch(
  p_workspace_id uuid,
  p_limit integer DEFAULT 1000
)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ids uuid[];
  v_count integer;
BEGIN
  WITH candidates AS MATERIALIZED (
    SELECT l.id
    FROM licenses l
    WHERE l.workspace_id = p_workspace_id
      AND (
        l.hwid IS NOT NULL
        OR EXISTS (
          SELECT 1 FROM activations a
          WHERE a.license_id = l.id AND a.is_active = true
        )
      )
    ORDER BY l.id
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 1000), 5000))
    FOR UPDATE SKIP LOCKED
  )
  SELECT array_agg(id) INTO v_ids FROM candidates;

  IF v_ids IS NULL THEN
    RETURN 0;
  END IF;

  v_count := cardinality(v_ids);

  UPDATE activations a
  SET is_active = false, deactivated_at = now()
  WHERE a.license_id = ANY(v_ids) AND a.is_active = true;

  UPDATE licenses l
  SET hwid = NULL,
      hwid_locked_at = NULL,
      hwid_resets = l.hwid_resets + 1,
      last_hwid_reset_at = now(),
      updated_at = now()
  WHERE l.id = ANY(v_ids) AND l.workspace_id = p_workspace_id;

  RETURN v_count;
END;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.issue_licenses_charged(
  p_workspace_id uuid,
  p_wallet_type text,
  p_wallet_id uuid,
  p_cost integer,
  p_created_by text,
  p_rows jsonb
)
RETURNS TABLE (outcome text, balance_after integer, inserted_count integer)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_balance integer;
  v_count integer;
  v_row_count integer := jsonb_array_length(p_rows);
  v_cost integer := GREATEST(COALESCE(p_cost, 0), 0);
BEGIN
  IF v_row_count = 0 THEN
    RETURN QUERY SELECT 'empty'::text, NULL::integer, 0;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_rows) AS x(key_hash text)
    JOIN licenses l ON l.key_hash = x.key_hash
  ) THEN
    RETURN QUERY SELECT 'duplicate_key'::text, NULL::integer, 0;
    RETURN;
  END IF;

  IF v_cost > 0 THEN
    IF p_wallet_type = 'reseller' THEN
      UPDATE resellers r
      SET credit_balance = r.credit_balance - v_cost,
          updated_at = now()
      WHERE r.id = p_wallet_id
        AND r.workspace_id = p_workspace_id
        AND r.active = true
        AND r.credit_balance >= v_cost
      RETURNING r.credit_balance INTO v_balance;

      IF NOT FOUND THEN
        RETURN QUERY SELECT 'insufficient_credits'::text, NULL::integer, 0;
        RETURN;
      END IF;

      INSERT INTO reseller_transactions (
        workspace_id, reseller_id, type, amount, balance_after, reason, created_by
      )
      VALUES (
        p_workspace_id, p_wallet_id, 'debit', -v_cost, v_balance, v_row_count || ' key(s)', p_created_by
      );
    ELSIF p_wallet_type = 'admin' THEN
      UPDATE admins a
      SET credit_balance = a.credit_balance - v_cost
      WHERE a.id = p_wallet_id
        AND a.workspace_id = p_workspace_id
        AND a.role = 'admin'
        AND a.active = true
        AND a.credit_balance >= v_cost
      RETURNING a.credit_balance INTO v_balance;

      IF NOT FOUND THEN
        RETURN QUERY SELECT 'insufficient_credits'::text, NULL::integer, 0;
        RETURN;
      END IF;

      INSERT INTO admin_transactions (
        workspace_id, admin_id, type, amount, balance_after, reason, created_by
      )
      VALUES (
        p_workspace_id, p_wallet_id, 'debit', -v_cost, v_balance, v_row_count || ' key(s)', p_created_by
      );
    ELSE
      RETURN QUERY SELECT 'invalid_wallet'::text, NULL::integer, 0;
      RETURN;
    END IF;
  ELSIF p_wallet_type = 'reseller' THEN
    SELECT r.credit_balance INTO v_balance
    FROM resellers r
    WHERE r.id = p_wallet_id AND r.workspace_id = p_workspace_id AND r.active = true;
    IF NOT FOUND THEN
      RETURN QUERY SELECT 'insufficient_credits'::text, NULL::integer, 0;
      RETURN;
    END IF;
  ELSIF p_wallet_type = 'admin' THEN
    SELECT a.credit_balance INTO v_balance
    FROM admins a
    WHERE a.id = p_wallet_id
      AND a.workspace_id = p_workspace_id
      AND a.role = 'admin'
      AND a.active = true;
    IF NOT FOUND THEN
      RETURN QUERY SELECT 'insufficient_credits'::text, NULL::integer, 0;
      RETURN;
    END IF;
  END IF;

  INSERT INTO licenses (
    id, workspace_id, product_id, key_hash, key_cipher, key_preview,
    duration_days, device_limit, sale_price_credits, owner_user_id, owner_email,
    created_by_name, reseller_id, note, created_by
  )
  SELECT
    x.id, p_workspace_id, x.product_id, x.key_hash, x.key_cipher, x.key_preview,
    x.duration_days, x.device_limit, x.sale_price_credits, x.owner_user_id, x.owner_email,
    x.created_by_name, x.reseller_id, x.note, p_created_by
  FROM jsonb_to_recordset(p_rows) AS x(
    id uuid,
    product_id uuid,
    key_hash text,
    key_cipher text,
    key_preview text,
    duration_days integer,
    device_limit integer,
    sale_price_credits integer,
    owner_user_id text,
    owner_email text,
    created_by_name text,
    reseller_id uuid,
    note text
  );

  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> v_row_count THEN
    RAISE EXCEPTION 'license_insert_count_mismatch';
  END IF;

  RETURN QUERY SELECT 'ok'::text, v_balance, v_count;
END;
$$;--> statement-breakpoint
INSERT INTO "workspaces" ("id", "name", "is_default")
VALUES ('00000000-0000-0000-0000-000000000001', 'Ultima', true)
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "contributors" ("workspace_id", "name", "telegram_handle", "roles", "bio", "avatar_url", "featured")
SELECT '00000000-0000-0000-0000-000000000001', 'Artix Krieger', 'ArtixKrieger',
  ARRAY['Founder & Lead Developer'], 'ウルティマの創設者', '/contributors/artix-krieger.jpg', true
WHERE EXISTS (SELECT 1 FROM "workspaces" WHERE "id" = '00000000-0000-0000-0000-000000000001')
  AND NOT EXISTS (
    SELECT 1 FROM "contributors"
    WHERE "workspace_id" = '00000000-0000-0000-0000-000000000001'
      AND lower("telegram_handle") = 'artixkrieger'
  );
