CREATE TABLE "workspaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"public_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text DEFAULT 'Ultima' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspaces_public_id_unique" UNIQUE("public_id")
);
--> statement-breakpoint
INSERT INTO "workspaces" ("id", "name", "is_default")
VALUES ('00000000-0000-0000-0000-000000000001', 'Ultima', true);
--> statement-breakpoint
ALTER TABLE "products" DROP CONSTRAINT "products_slug_unique";--> statement-breakpoint
DROP INDEX "admins_single_owner_idx";--> statement-breakpoint
ALTER TABLE "admins" ADD COLUMN "workspace_id" uuid;--> statement-breakpoint
ALTER TABLE "app_settings" ADD COLUMN "workspace_id" uuid;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN "workspace_id" uuid;--> statement-breakpoint
ALTER TABLE "licenses" ADD COLUMN "workspace_id" uuid;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "workspace_id" uuid;--> statement-breakpoint
ALTER TABLE "reseller_transactions" ADD COLUMN "workspace_id" uuid;--> statement-breakpoint
ALTER TABLE "resellers" ADD COLUMN "workspace_id" uuid;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD COLUMN "workspace_id" uuid;--> statement-breakpoint
UPDATE "admins" SET "workspace_id" = '00000000-0000-0000-0000-000000000001';--> statement-breakpoint
UPDATE "app_settings" SET "workspace_id" = '00000000-0000-0000-0000-000000000001';--> statement-breakpoint
UPDATE "audit_logs" SET "workspace_id" = '00000000-0000-0000-0000-000000000001';--> statement-breakpoint
UPDATE "licenses" SET "workspace_id" = '00000000-0000-0000-0000-000000000001';--> statement-breakpoint
UPDATE "products" SET "workspace_id" = '00000000-0000-0000-0000-000000000001';--> statement-breakpoint
UPDATE "reseller_transactions" SET "workspace_id" = '00000000-0000-0000-0000-000000000001';--> statement-breakpoint
UPDATE "resellers" SET "workspace_id" = '00000000-0000-0000-0000-000000000001';--> statement-breakpoint
UPDATE "webhook_deliveries" SET "workspace_id" = '00000000-0000-0000-0000-000000000001';--> statement-breakpoint
ALTER TABLE "admins" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "app_settings" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_logs" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "licenses" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "reseller_transactions" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "resellers" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "app_settings" DROP CONSTRAINT "app_settings_pkey";--> statement-breakpoint
ALTER TABLE "app_settings" ADD CONSTRAINT "app_settings_workspace_id_key_pk" PRIMARY KEY("workspace_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "workspaces_default_idx" ON "workspaces" USING btree ("is_default") WHERE "workspaces"."is_default" = true;--> statement-breakpoint
ALTER TABLE "admins" ADD CONSTRAINT "admins_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_settings" ADD CONSTRAINT "app_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reseller_transactions" ADD CONSTRAINT "reseller_transactions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resellers" ADD CONSTRAINT "resellers_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "products_workspace_slug_idx" ON "products" USING btree ("workspace_id","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "admins_single_owner_idx" ON "admins" USING btree ("workspace_id","role") WHERE "admins"."role" = 'owner';