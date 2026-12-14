ALTER TABLE "licenses" ADD COLUMN "last_validated_ip" text;
UPDATE "licenses" AS license
SET "last_validated_ip" = latest."ip"
FROM (
  SELECT DISTINCT ON ("license_id") "license_id", "ip"
  FROM "activations"
  WHERE "ip" IS NOT NULL
  ORDER BY "license_id", "last_seen_at" DESC, "id" DESC
) AS latest
WHERE license."id" = latest."license_id";