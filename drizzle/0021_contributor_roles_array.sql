ALTER TABLE "contributors" ADD COLUMN "roles" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
UPDATE "contributors"
SET "roles" = ARRAY["role"]
WHERE "role" IS NOT NULL AND btrim("role") <> '' AND cardinality("roles") = 0;