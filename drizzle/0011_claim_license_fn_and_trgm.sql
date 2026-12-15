DROP FUNCTION IF EXISTS public.claim_license_device(uuid, text, text, text);--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.claim_license_device(
  p_license_id uuid,
  p_hwid text,
  p_ip text,
  p_user_agent text
)
RETURNS TABLE (outcome text, is_new boolean, active_devices integer, expires_at timestamptz)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_limit integer;
  v_existing_id uuid;
  v_existing_active boolean;
  v_active integer;
  v_now timestamptz := now();
  v_duration integer;
  v_pending integer;
  v_expires timestamptz;
  v_outcome text;
  v_is_new boolean := false;
BEGIN
  IF p_hwid IS NULL OR btrim(p_hwid) = '' THEN
    RETURN QUERY SELECT 'missing'::text, false, 0, NULL::timestamptz;
    RETURN;
  END IF;

  SELECT l.device_limit, l.duration_days, l.pending_extension_minutes, l.expires_at
    INTO v_limit, v_duration, v_pending, v_expires
  FROM licenses l
  WHERE l.id = p_license_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'missing'::text, false, 0, NULL::timestamptz;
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
        RETURN QUERY SELECT 'limit_reached'::text, false, v_active, v_expires;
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
      v_outcome := 'reactivated';
      v_is_new := true;
    ELSE
      UPDATE activations a
      SET last_seen_at = v_now,
          ip = COALESCE(p_ip, a.ip),
          user_agent = COALESCE(p_user_agent, a.user_agent)
      WHERE a.id = v_existing_id;

      SELECT count(*)::integer INTO v_active
      FROM activations a
      WHERE a.license_id = p_license_id AND a.is_active = true;
      v_outcome := 'existing';
    END IF;
  ELSE
    SELECT count(*)::integer INTO v_active
    FROM activations a
    WHERE a.license_id = p_license_id AND a.is_active = true;

    IF v_active >= v_limit THEN
      RETURN QUERY SELECT 'limit_reached'::text, false, v_active, v_expires;
      RETURN;
    END IF;

    INSERT INTO activations (license_id, hwid, ip, user_agent, is_active, first_seen_at, last_seen_at)
    VALUES (p_license_id, p_hwid, p_ip, p_user_agent, true, v_now, v_now);

    v_active := v_active + 1;
    v_outcome := 'activated';
    v_is_new := true;
  END IF;

  IF v_expires IS NULL AND v_duration > 0 THEN
    v_expires := v_now + (v_duration * interval '1 day') + (v_pending * interval '1 minute');
    v_pending := 0;
  END IF;

  UPDATE licenses l
  SET hwid = p_hwid,
      hwid_locked_at = COALESCE(l.hwid_locked_at, v_now),
      expires_at = v_expires,
      pending_extension_minutes = v_pending,
      last_validated_at = v_now,
      last_validated_ip = COALESCE(p_ip, l.last_validated_ip),
      validation_count = l.validation_count + 1,
      updated_at = v_now
  WHERE l.id = p_license_id;

  RETURN QUERY SELECT v_outcome, v_is_new, v_active, v_expires;
END;
$$;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS licenses_key_preview_trgm_idx ON licenses USING gin (key_preview gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS licenses_owner_email_trgm_idx ON licenses USING gin (owner_email gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS licenses_note_trgm_idx ON licenses USING gin (note gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS licenses_hwid_trgm_idx ON licenses USING gin (hwid gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS activations_hwid_trgm_idx ON activations USING gin (hwid gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS audit_action_trgm_idx ON audit_logs USING gin (action gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS audit_actor_trgm_idx ON audit_logs USING gin (actor_label gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS audit_target_trgm_idx ON audit_logs USING gin (target_id gin_trgm_ops);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.reset_license_devices_batch(
  p_workspace_id uuid,
  p_limit integer DEFAULT 1000
)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ids uuid[];
  v_count integer;
BEGIN
  WITH candidates AS MATERIALIZED (
    SELECT l.id
    FROM licenses l
    WHERE l.workspace_id = p_workspace_id
      AND (
        l.hwid IS NOT NULL
        OR EXISTS (
          SELECT 1 FROM activations a
          WHERE a.license_id = l.id AND a.is_active = true
        )
      )
    ORDER BY l.id
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 1000), 5000))
    FOR UPDATE SKIP LOCKED
  )
  SELECT array_agg(id) INTO v_ids FROM candidates;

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
  WHERE l.id = ANY(v_ids) AND l.workspace_id = p_workspace_id;

  RETURN v_count;
END;
$$;
