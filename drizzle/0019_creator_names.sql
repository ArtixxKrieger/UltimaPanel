ALTER TABLE "admins" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "licenses" ADD COLUMN "created_by_name" text;

--> statement-breakpoint
UPDATE "licenses" l
SET "created_by_name" = r."name"
FROM "resellers" r
WHERE r."id" = l."reseller_id" AND l."created_by_name" IS NULL;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.issue_licenses_charged(
  p_workspace_id uuid,
  p_wallet_type text,
  p_wallet_id uuid,
  p_cost integer,
  p_created_by text,
  p_rows jsonb
)
RETURNS TABLE (outcome text, balance_after integer, inserted_count integer)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_balance integer;
  v_count integer;
  v_row_count integer := jsonb_array_length(p_rows);
  v_cost integer := GREATEST(COALESCE(p_cost, 0), 0);
BEGIN
  IF v_row_count = 0 THEN
    RETURN QUERY SELECT 'empty'::text, NULL::integer, 0;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_rows) AS x(key_hash text)
    JOIN licenses l ON l.key_hash = x.key_hash
  ) THEN
    RETURN QUERY SELECT 'duplicate_key'::text, NULL::integer, 0;
    RETURN;
  END IF;

  IF v_cost > 0 THEN
    IF p_wallet_type = 'reseller' THEN
      UPDATE resellers r
      SET credit_balance = r.credit_balance - v_cost,
          updated_at = now()
      WHERE r.id = p_wallet_id
        AND r.workspace_id = p_workspace_id
        AND r.active = true
        AND r.credit_balance >= v_cost
      RETURNING r.credit_balance INTO v_balance;

      IF NOT FOUND THEN
        RETURN QUERY SELECT 'insufficient_credits'::text, NULL::integer, 0;
        RETURN;
      END IF;

      INSERT INTO reseller_transactions (
        workspace_id, reseller_id, type, amount, balance_after, reason, created_by
      )
      VALUES (
        p_workspace_id, p_wallet_id, 'debit', -v_cost, v_balance, v_row_count || ' key(s)', p_created_by
      );
    ELSIF p_wallet_type = 'admin' THEN
      UPDATE admins a
      SET credit_balance = a.credit_balance - v_cost
      WHERE a.id = p_wallet_id
        AND a.workspace_id = p_workspace_id
        AND a.role = 'admin'
        AND a.active = true
        AND a.credit_balance >= v_cost
      RETURNING a.credit_balance INTO v_balance;

      IF NOT FOUND THEN
        RETURN QUERY SELECT 'insufficient_credits'::text, NULL::integer, 0;
        RETURN;
      END IF;

      INSERT INTO admin_transactions (
        workspace_id, admin_id, type, amount, balance_after, reason, created_by
      )
      VALUES (
        p_workspace_id, p_wallet_id, 'debit', -v_cost, v_balance, v_row_count || ' key(s)', p_created_by
      );
    ELSE
      RETURN QUERY SELECT 'invalid_wallet'::text, NULL::integer, 0;
      RETURN;
    END IF;
  ELSIF p_wallet_type = 'reseller' THEN
    SELECT r.credit_balance INTO v_balance
    FROM resellers r
    WHERE r.id = p_wallet_id AND r.workspace_id = p_workspace_id AND r.active = true;
    IF NOT FOUND THEN
      RETURN QUERY SELECT 'insufficient_credits'::text, NULL::integer, 0;
      RETURN;
    END IF;
  ELSIF p_wallet_type = 'admin' THEN
    SELECT a.credit_balance INTO v_balance
    FROM admins a
    WHERE a.id = p_wallet_id
      AND a.workspace_id = p_workspace_id
      AND a.role = 'admin'
      AND a.active = true;
    IF NOT FOUND THEN
      RETURN QUERY SELECT 'insufficient_credits'::text, NULL::integer, 0;
      RETURN;
    END IF;
  END IF;

  INSERT INTO licenses (
    id, workspace_id, product_id, key_hash, key_cipher, key_preview,
    duration_days, device_limit, sale_price_credits, owner_user_id, owner_email,
    created_by_name, reseller_id, note, created_by
  )
  SELECT
    x.id, p_workspace_id, x.product_id, x.key_hash, x.key_cipher, x.key_preview,
    x.duration_days, x.device_limit, x.sale_price_credits, x.owner_user_id, x.owner_email,
    x.created_by_name, x.reseller_id, x.note, p_created_by
  FROM jsonb_to_recordset(p_rows) AS x(
    id uuid,
    product_id uuid,
    key_hash text,
    key_cipher text,
    key_preview text,
    duration_days integer,
    device_limit integer,
    sale_price_credits integer,
    owner_user_id text,
    owner_email text,
    created_by_name text,
    reseller_id uuid,
    note text
  );

  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> v_row_count THEN
    RAISE EXCEPTION 'license_insert_count_mismatch';
  END IF;

  RETURN QUERY SELECT 'ok'::text, v_balance, v_count;
END;
$$;
