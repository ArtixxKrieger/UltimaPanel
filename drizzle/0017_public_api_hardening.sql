ALTER TABLE "products" ALTER COLUMN "require_hmac" SET DEFAULT true;--> statement-breakpoint
UPDATE "products" SET "require_hmac" = true WHERE "require_hmac" = false;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "allow_legacy_connect" SET DEFAULT false;--> statement-breakpoint
UPDATE "products" SET "allow_legacy_connect" = false;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "api_quota_per_minute" integer DEFAULT 1200 NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_api_quota_per_minute_check" CHECK ("products"."api_quota_per_minute" >= 60 and "products"."api_quota_per_minute" <= 100000);
