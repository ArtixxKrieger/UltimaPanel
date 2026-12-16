ALTER TABLE "products" ADD COLUMN "license_options" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
UPDATE "products"
SET "license_options" = jsonb_build_array(
  jsonb_build_object(
    'days', CASE WHEN "default_duration_days" > 0 THEN "default_duration_days" ELSE 30 END,
    'priceCredits', LEAST(
      1000000000::bigint,
      "price_credits"::bigint
        * (CASE WHEN "default_duration_days" > 0 THEN "default_duration_days" ELSE 30 END)
        * (CASE WHEN "price_unit" = 'hour' THEN 24 ELSE 1 END)
    )
  )
)
WHERE jsonb_array_length("license_options") = 0;
