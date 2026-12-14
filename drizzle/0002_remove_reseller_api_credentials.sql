ALTER TABLE "resellers" DROP CONSTRAINT "resellers_api_key_hash_unique";--> statement-breakpoint
ALTER TABLE "resellers" DROP COLUMN "api_key_hash";--> statement-breakpoint
ALTER TABLE "resellers" DROP COLUMN "api_key_preview";