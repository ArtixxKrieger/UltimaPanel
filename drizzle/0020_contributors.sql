CREATE TABLE "contributors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"telegram_handle" text NOT NULL,
	"role" text DEFAULT 'Contributor' NOT NULL,
	"bio" text,
	"avatar_url" text,
	"featured" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "contributors" ADD CONSTRAINT "contributors_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contributors_workspace_handle_idx" ON "contributors" USING btree ("workspace_id",lower("telegram_handle"));--> statement-breakpoint
CREATE INDEX "contributors_workspace_created_idx" ON "contributors" USING btree ("workspace_id","created_at");--> statement-breakpoint
INSERT INTO "contributors" ("workspace_id", "name", "telegram_handle", "role", "bio", "avatar_url", "featured")
SELECT '00000000-0000-0000-0000-000000000001', 'Artix Krieger', 'ArtixKrieger', 'Founder & Lead Developer', 'ウルティマの創設者', '/contributors/artix-krieger.jpg', true
WHERE EXISTS (SELECT 1 FROM "workspaces" WHERE "id" = '00000000-0000-0000-0000-000000000001')
  AND NOT EXISTS (
    SELECT 1 FROM "contributors"
    WHERE "workspace_id" = '00000000-0000-0000-0000-000000000001'
      AND lower("telegram_handle") = 'artixkrieger'
  );