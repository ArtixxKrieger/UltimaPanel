CREATE TYPE "public"."blacklist_type" AS ENUM('ip', 'hwid');--> statement-breakpoint
CREATE TABLE "blacklist_entries" (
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
ALTER TABLE "blacklist_entries" ADD CONSTRAINT "blacklist_entries_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "blacklist_workspace_target_idx" ON "blacklist_entries" USING btree ("workspace_id","type","target_value");--> statement-breakpoint
CREATE INDEX "blacklist_workspace_expiry_idx" ON "blacklist_entries" USING btree ("workspace_id","expires_at");