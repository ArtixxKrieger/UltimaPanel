<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

# Ultima Panel — project map

This is a Next.js App Router app (React 19, TypeScript, Drizzle ORM, Neon Postgres, Neon Managed Auth).
It is an internal license-management panel for owner/admin/reseller staff. There is no customer
account area; client apps validate keys through the public HTTP API.

## Directory map

- `src/app/` — routes and pages.
  - `src/app/admin/` — authenticated staff console. Layout guards access through `requirePanelAccessPage`.
  - `src/app/auth/` — sign-in/sign-up and the TOTP challenge page `/auth/two-factor`.
  - `src/app/api/v1/` — public license validation, heartbeat, and legacy `/connect` endpoints.
  - `src/app/api/auth/[...path]/` — Neon Auth proxy. `change-email` paths and `update-user` email fields are blocked.
- `src/actions/` — server actions grouped by domain:
  - `license-actions.ts` — key generation, single license commands, bulk commands, device history, reveal.
  - `product-actions.ts` — application settings, pricing, enable/disable, delete.
  - `team-actions.ts` — admins/resellers, credits, access removal.
  - `settings-actions.ts` — panel name, Discord webhook, IP/HWID blacklist.
  - `account-actions.ts` — panel-session binding, passwordless account state, panel-level TOTP 2FA, owner claim.
  - Shared result type/helpers live in `src/lib/action-shared.ts` (safe to import types into client components).
- `src/lib/
  - `admin.ts` — verified-email, panel membership, active-session enforcement, 2FA-verified session check, role guards; request-cached with React `cache()`.
  - `license.ts` — atomic credit-charged key issuance (`issue_licenses_charged`) and validation; delegates device-slot claims, expiry start, and counters to `claim_license_device`.
  - `auth/server.ts` — request-cached Neon Auth session; `emailVerified` is required for panel access.
  - `rate-limit.ts` — Upstash Redis REST when configured, Postgres fallback for rate limits and one-time HMAC nonces.
  - `read-body.ts`, `ip.ts`, `user-error.ts`, `sanitize.ts` — bounded body reads, IP normalization, safe user errors, input sanitization.
  - `application-api.ts`, `application-security.ts`, `license-api.ts`, `kuro-connect-api.ts` — public API handlers and HMAC/AES helpers.
  - `totp.ts`, `two-factor-policy.ts` — RFC 6238 TOTP step verification (replay-protected), recovery codes, and which actions require 2FA.
  - `db/schema.ts` — single Drizzle schema file and inferred row types. Migrations are in `drizzle/`.
  - `sdk-templates.ts` — generated C++/cURL SDK templates (pure string builders); UI lives in `src/components/admin/sdk-generator.tsx`.
- `src/components/admin/` — client-side admin UI. Server pages fetch data/auth props and pass them down.
- `src/components/ui/` — small shared UI primitives.

## Data model conventions

- All tenant data carries `workspace_id` and is always queried with the authenticated workspace.
- `licenses` stores the hashed key (`key_hash`), encrypted recoverable copy (`key_cipher`), per-key `device_limit` (1–10,000), and vanity fields.
- `activations` stores one row per `(license_id, hwid)` with `is_active` (currently bound) and `deactivated_at` (reset history). Resets deactivate rows instead of deleting history.
- Credit movements are append-only in `admin_transactions` and `reseller_transactions`; balances are stored on `admins`/`resellers`.
- `panel_sessions` enforces one active session per user and tracks whether 2FA was verified for that session. `panel_two_factor` stores an AES-GCM-encrypted TOTP secret.
- `audit_logs` are append-only and pruned after 30 days by the hourly housekeeping cron, which also prunes stale rate limits, old webhook deliveries, and expired blacklist entries. Migrations `0010`–`0012` add indexes/checks, TOTP recovery columns, and the atomic SQL functions.

## Sensitive actions (require 2FA enabled)

`requireTwoFactorEnabled(userId)` is enforced server-side for:

- bulk delete of all keys and bulk device reset;
- bulk extension beyond 72 hours (`TWO_FACTOR_EXTENSION_LIMIT_MINUTES`);
- generating a batch of `TWO_FACTOR_LARGE_BATCH_THRESHOLD` (100) or more keys;
- deleting an application; removing an admin/reseller.

Keep this list and `src/lib/two-factor-policy.ts` in sync when adding destructive admin operations.

## Checks

```bash
npm run lint
npx tsc --noEmit
npm run build
npx drizzle-kit check
```
