ALTER TABLE "admins" ADD COLUMN "active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "panel_two_factor" ADD COLUMN "last_used_step" bigint;--> statement-breakpoint
ALTER TABLE "panel_two_factor" ADD COLUMN "recovery_code_hashes" text[];--> statement-breakpoint
CREATE INDEX "activations_license_seen_idx" ON "activations" USING btree ("license_id","is_active","last_seen_at");--> statement-breakpoint
CREATE INDEX "admin_tx_workspace_created_idx" ON "admin_transactions" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "admins_workspace_created_idx" ON "admins" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_workspace_created_idx" ON "audit_logs" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_workspace_action_created_idx" ON "audit_logs" USING btree ("workspace_id","action","created_at");--> statement-breakpoint
CREATE INDEX "licenses_workspace_created_idx" ON "licenses" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "licenses_workspace_status_expires_idx" ON "licenses" USING btree ("workspace_id","status","expires_at");--> statement-breakpoint
CREATE INDEX "licenses_workspace_product_idx" ON "licenses" USING btree ("workspace_id","product_id","created_at");--> statement-breakpoint
CREATE INDEX "licenses_workspace_reseller_idx" ON "licenses" USING btree ("workspace_id","reseller_id","created_at");--> statement-breakpoint
CREATE INDEX "reseller_tx_workspace_created_idx" ON "reseller_transactions" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "resellers_workspace_created_idx" ON "resellers" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "webhook_workspace_created_idx" ON "webhook_deliveries" USING btree ("workspace_id","created_at");--> statement-breakpoint
ALTER TABLE "admins" ADD CONSTRAINT "admins_credit_balance_check" CHECK ("admins"."credit_balance" >= 0);--> statement-breakpoint
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_duration_days_check" CHECK ("licenses"."duration_days" >= 0);--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_key_price_credits_check" CHECK ("products"."key_price_credits" >= 0);--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_default_duration_days_check" CHECK ("products"."default_duration_days" >= 0);--> statement-breakpoint
ALTER TABLE "resellers" ADD CONSTRAINT "resellers_credit_balance_check" CHECK ("resellers"."credit_balance" >= 0);