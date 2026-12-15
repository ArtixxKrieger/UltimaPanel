ALTER TABLE "products" RENAME COLUMN "key_price_credits" TO "price_credits";--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "price_unit" text DEFAULT 'day' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_key_price_credits_check";--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_price_credits_check" CHECK ("products"."price_credits" >= 0);--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_price_unit_check" CHECK ("products"."price_unit" IN ('hour', 'day'));
