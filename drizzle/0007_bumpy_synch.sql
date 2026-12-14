CREATE TYPE "public"."admin_tx_type" AS ENUM('topup', 'debit', 'adjustment');--> statement-breakpoint
CREATE TYPE "public"."application_status" AS ENUM('online', 'maintenance', 'offline');--> statement-breakpoint
CREATE TABLE "admin_transactions" (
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
ALTER TABLE "admins" ADD COLUMN "credit_balance" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "service_status" "application_status" DEFAULT 'online' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "current_version" text DEFAULT '1.0.0' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "minimum_version" text DEFAULT '1.0.0' NOT NULL;--> statement-breakpoint
UPDATE "products" SET "minimum_version" = '0.0.0';--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "heartbeat_interval_seconds" integer DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "force_update_url" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "maintenance_message" text DEFAULT 'Server is under maintenance. Please try again later.' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "require_hmac" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "require_encryption" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "allow_legacy_connect" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "remote_config" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_transactions" ADD CONSTRAINT "admin_transactions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_transactions" ADD CONSTRAINT "admin_transactions_admin_id_admins_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."admins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_transactions" ADD CONSTRAINT "admin_transactions_license_id_licenses_id_fk" FOREIGN KEY ("license_id") REFERENCES "public"."licenses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_tx_admin_idx" ON "admin_transactions" USING btree ("admin_id");