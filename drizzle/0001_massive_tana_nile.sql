CREATE TYPE "public"."admin_role" AS ENUM('owner', 'admin');--> statement-breakpoint
CREATE TABLE "panel_sessions" (
	"user_id" text PRIMARY KEY NOT NULL,
	"session_id" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "admins" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "admins" ADD COLUMN "role" "admin_role" DEFAULT 'admin' NOT NULL;--> statement-breakpoint
ALTER TABLE "admins" ADD COLUMN "referrer_email" text;--> statement-breakpoint
ALTER TABLE "licenses" ADD COLUMN "sale_price_credits" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "key_price_credits" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "resellers" ADD COLUMN "user_id" text;--> statement-breakpoint
ALTER TABLE "resellers" ADD COLUMN "referrer_email" text;--> statement-breakpoint
CREATE UNIQUE INDEX "admins_single_owner_idx" ON "admins" USING btree ("role") WHERE "admins"."role" = 'owner';--> statement-breakpoint
ALTER TABLE "resellers" ADD CONSTRAINT "resellers_user_id_unique" UNIQUE("user_id");