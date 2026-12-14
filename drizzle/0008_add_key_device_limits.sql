ALTER TABLE "activations" ADD COLUMN "is_active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "activations" ADD COLUMN "deactivated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "licenses" ADD COLUMN "device_limit" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
INSERT INTO "activations" ("license_id", "hwid", "ip", "user_agent", "is_active", "first_seen_at", "last_seen_at")
SELECT l."id", l."hwid", l."last_validated_ip", NULL, true,
  COALESCE(l."hwid_locked_at", l."last_validated_at", l."created_at"),
  COALESCE(l."last_validated_at", l."hwid_locked_at", l."created_at")
FROM "licenses" l
WHERE l."hwid" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "activations" a WHERE a."license_id" = l."id" AND a."hwid" = l."hwid"
  );--> statement-breakpoint
UPDATE "activations" a
SET "is_active" = (l."hwid" IS NOT NULL AND a."hwid" = l."hwid"),
    "deactivated_at" = CASE
      WHEN l."hwid" IS NOT NULL AND a."hwid" = l."hwid" THEN NULL
      ELSE COALESCE(a."last_seen_at", now())
    END
FROM "licenses" l
WHERE l."id" = a."license_id";--> statement-breakpoint
CREATE INDEX "activations_license_active_idx" ON "activations" USING btree ("license_id","is_active");--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.claim_license_device(
  p_license_id uuid,
  p_hwid text,
  p_ip text,
  p_user_agent text
)
RETURNS TABLE (outcome text, is_new boolean, active_devices integer)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_limit integer;
  v_existing_id uuid;
  v_existing_active boolean;
  v_active integer;
  v_now timestamptz := now();
BEGIN
  IF p_hwid IS NULL OR btrim(p_hwid) = '' THEN
    RETURN QUERY SELECT 'missing'::text, false, 0;
    RETURN;
  END IF;

  SELECT l.device_limit INTO v_limit
  FROM licenses l
  WHERE l.id = p_license_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'missing'::text, false, 0;
    RETURN;
  END IF;

  SELECT a.id, a.is_active INTO v_existing_id, v_existing_active
  FROM activations a
  WHERE a.license_id = p_license_id AND a.hwid = p_hwid
  FOR UPDATE;

  IF FOUND THEN
    IF NOT v_existing_active THEN
      SELECT count(*)::integer INTO v_active
      FROM activations a
      WHERE a.license_id = p_license_id AND a.is_active = true;

      IF v_active >= v_limit THEN
        RETURN QUERY SELECT 'limit_reached'::text, false, v_active;
        RETURN;
      END IF;

      UPDATE activations a
      SET is_active = true,
          deactivated_at = NULL,
          last_seen_at = v_now,
          ip = COALESCE(p_ip, a.ip),
          user_agent = COALESCE(p_user_agent, a.user_agent)
      WHERE a.id = v_existing_id;

      v_active := v_active + 1;
      UPDATE licenses l
      SET hwid = p_hwid,
          hwid_locked_at = COALESCE(l.hwid_locked_at, v_now),
          updated_at = v_now
      WHERE l.id = p_license_id;
      RETURN QUERY SELECT 'reactivated'::text, true, v_active;
      RETURN;
    END IF;

    UPDATE activations a
    SET last_seen_at = v_now,
        ip = COALESCE(p_ip, a.ip),
        user_agent = COALESCE(p_user_agent, a.user_agent)
    WHERE a.id = v_existing_id;

    SELECT count(*)::integer INTO v_active
    FROM activations a
    WHERE a.license_id = p_license_id AND a.is_active = true;

    UPDATE licenses l
    SET hwid = p_hwid,
        hwid_locked_at = COALESCE(l.hwid_locked_at, v_now),
        updated_at = v_now
    WHERE l.id = p_license_id;
    RETURN QUERY SELECT 'existing'::text, false, v_active;
    RETURN;
  END IF;

  SELECT count(*)::integer INTO v_active
  FROM activations a
  WHERE a.license_id = p_license_id AND a.is_active = true;

  IF v_active >= v_limit THEN
    RETURN QUERY SELECT 'limit_reached'::text, false, v_active;
    RETURN;
  END IF;

  INSERT INTO activations (license_id, hwid, ip, user_agent, is_active, first_seen_at, last_seen_at)
  VALUES (p_license_id, p_hwid, p_ip, p_user_agent, true, v_now, v_now);

  v_active := v_active + 1;
  UPDATE licenses l
  SET hwid = p_hwid,
      hwid_locked_at = COALESCE(l.hwid_locked_at, v_now),
      updated_at = v_now
  WHERE l.id = p_license_id;
  RETURN QUERY SELECT 'activated'::text, true, v_active;
  RETURN;
END;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.reset_license_devices(
  p_workspace_id uuid,
  p_license_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ids uuid[];
  v_count integer;
BEGIN
  IF p_license_id IS NOT NULL THEN
    PERFORM 1 FROM licenses l
    WHERE l.id = p_license_id AND l.workspace_id = p_workspace_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN 0;
    END IF;

    UPDATE activations a
    SET is_active = false, deactivated_at = now()
    WHERE a.license_id = p_license_id AND a.is_active = true;

    UPDATE licenses l
    SET hwid = NULL,
        hwid_locked_at = NULL,
        hwid_resets = l.hwid_resets + 1,
        last_hwid_reset_at = now(),
        updated_at = now()
    WHERE l.id = p_license_id AND l.workspace_id = p_workspace_id;
    RETURN 1;
  END IF;

  PERFORM 1 FROM licenses l
  WHERE l.workspace_id = p_workspace_id
  ORDER BY l.id
  FOR UPDATE;

  SELECT array_agg(l.id) INTO v_ids
  FROM licenses l
  WHERE l.workspace_id = p_workspace_id
    AND (
      l.hwid IS NOT NULL
      OR EXISTS (
        SELECT 1 FROM activations a
        WHERE a.license_id = l.id AND a.is_active = true
      )
    );

  IF v_ids IS NULL THEN
    RETURN 0;
  END IF;

  v_count := cardinality(v_ids);

  UPDATE activations a
  SET is_active = false, deactivated_at = now()
  WHERE a.license_id = ANY(v_ids) AND a.is_active = true;

  UPDATE licenses l
  SET hwid = NULL,
      hwid_locked_at = NULL,
      hwid_resets = l.hwid_resets + 1,
      last_hwid_reset_at = now(),
      updated_at = now()
  WHERE l.id = ANY(v_ids);

  RETURN v_count;
END;
$$;--> statement-breakpoint
ALTER TABLE "products" DROP COLUMN "hwid_lock";--> statement-breakpoint
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_device_limit_check" CHECK ("licenses"."device_limit" between 1 and 10000);
