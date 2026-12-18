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

Next.js 16 App Router app (React 19, TypeScript, Drizzle ORM, Neon Postgres, Neon Managed Auth).
Internal license-management panel for owner/admin/reseller staff. There is no customer account
area; customer apps validate keys through the public HTTP API.

Read this file before changing auth, billing, database schema, or public APIs. Keep this map current
when adding routes, actions, tables, settings keys, or shared modules.

## Quick map: where to change what

| Task | Start here |
| --- | --- |
| Panel auth, roles, sessions, 2FA guards | `src/lib/admin.ts`, `src/lib/auth/server.ts`, `src/proxy.ts` |
| Key generation, license commands, bulk actions | `src/actions/license-actions.ts`, `src/lib/license.ts`, `src/lib/pricing.ts` |
| Applications, pricing, API security settings | `src/actions/product-actions.ts`, `src/components/admin/product-dialog.tsx` |
| Team, admins, resellers, credits | `src/actions/team-actions.ts`, `src/app/admin/team/page.tsx`, `src/app/admin/resellers/page.tsx` |
| Panel name, accent color, blacklist | `src/actions/settings-actions.ts`, `src/lib/workspace-settings.ts`, `src/lib/accent.ts` |
| Application credential previews, copy, and per-app rotation | `src/app/admin/products/page.tsx`, `src/components/admin/product-secrets.tsx`, `src/actions/product-actions.ts` |
| Analytics | `src/lib/analytics.ts`, `src/app/admin/analytics/page.tsx`, `src/components/admin/analytics/` |
| SDK generator, endpoint string encryption | `src/lib/sdk-templates.ts`, `src/lib/sdk-string-protection.ts`, `src/components/admin/sdk-generator.tsx`, `src/app/admin/sdk/page.tsx` |
| PWA / install / offline | `src/app/manifest.ts`, `public/sw.js`, `src/app/offline/page.tsx`, `src/components/pwa-*.tsx` |
| Database schema and migrations | `src/lib/db/schema.ts`, `drizzle/` |
| Public validation API | `src/app/api/v1/`, `src/lib/application-api.ts`, `src/lib/kuro-connect-api.ts`, `src/lib/public-api-config.ts`, `src/lib/public-api-guard.ts` |
| Load shedding, quotas, attack response | `src/lib/public-api-guard.ts`, `src/actions/settings-actions.ts`, `src/app/admin/settings/page.tsx`, `docs/ATTACK_PLAYBOOK.md` |

## Directory map

- `src/app/` — routes and pages.
  - `src/app/admin/` — authenticated staff console. Layout and pages use the shared request-cached
    panel access state (`getPanelAccessState` in `src/lib/admin.ts`).
  - `src/app/admin/analytics/page.tsx` — role router only. Role views live in
    `src/components/admin/analytics/`; shared queries/types live in `src/lib/analytics.ts`.
  - `src/app/admin/loading.tsx` — route-level skeleton for instant navigation.
  - `src/app/admin/template.tsx` — short page-enter transition.
  - `src/app/admin/contributors/page.tsx` — DB-backed contributors (`contributors`) with Telegram links; owner uses a featured gold badge. Only `shyttyplays@gmail.com` can add contributors via `src/components/admin/contributor-manager.tsx`, which auto-fetches public name/bio/avatar from the Telegram `t.me` preview (`src/lib/telegram-profile.ts`).
  - `src/app/offline/page.tsx` — PWA offline fallback; kept public in `src/proxy.ts`.
  - `src/app/auth/` — sign-in/sign-up, forgot password, email verification, `/auth/two-factor`.
  - `src/app/api/v1/` — public license validation, heartbeat, and legacy `/connect` endpoints.
  - `src/app/api/auth/[...path]/` — Neon Auth proxy. `change-email` paths and `update-user` email fields are blocked.
  - `src/app/manifest.ts` — PWA manifest (Android, iOS, Linux, Windows install metadata).
- `src/actions/` — server actions grouped by domain:
  - `license-actions.ts` — key generation, single license commands, bulk commands, device history, reveal.
  - `product-actions.ts` — application settings, pricing, enable/disable, delete.
  - `team-actions.ts` — admins/resellers, credits, access removal.
  - `settings-actions.ts` — panel name, accent color, IP/HWID blacklist.
  - `account-actions.ts` — panel-session binding, panel-level TOTP 2FA, owner claim.
  - Shared result type/helpers: `src/lib/action-shared.ts` (safe to import types into client components).
- `src/lib/`
  - `admin.ts` — verified-email, panel membership, active-session enforcement, 2FA-verified session
    check, role guards. Request-cached with React `cache()`. `getPanelAccessState()` reads membership
    and panel session/2FA in one SQL query and is shared by layout and page; `PanelContext` includes
    `memberId`, `creditBalance`, `displayName`, and `twoFactorEnabled` so pages avoid extra lookups.
  - `auth/server.ts` — request-cached Neon Auth session; `emailVerified` is required for panel access.
  - `analytics.ts` — shared analytics types and `loadLicenseAnalytics()` parallel query helper.
  - `accent.ts` — accent validation, presets, and derived CSS tokens.
  - `workspace-settings.ts` — cached workspace appearance (`panel_name`, `accent_color` via
    `unstable_cache`). Revalidate `workspaceSettingsTag(workspaceId)` on every settings change.
  - `license.ts` — atomic credit-charged key issuance (`issue_licenses_charged`) and validation;
    delegates device-slot claims, expiry start, and counters to `claim_license_device`.
  - `pricing.ts` — `PriceUnit` type and `MAX_KEY_COST_CREDITS` cap.
  - `rate-limit.ts` — `fastRateLimit` (Redis or per-instance memory) for public/auth hot paths; durable Postgres fallback only for low-volume admin/2FA `rateLimit`; bounded memory nonce fallback when Redis is absent.
  - `read-body.ts`, `ip.ts`, `user-error.ts`, `sanitize.ts`, `version.ts` — bounded body reads, IP normalization, safe errors, sanitization, and shared semver comparison.
  - `application-api.ts`, `application-security.ts`, `license-api.ts`, `kuro-connect-api.ts` — public API handlers and mandatory HMAC/AES helpers.
  - `public-api-config.ts` — cached application config + negative cache invalidation tag.
  - `public-api-guard.ts` — owner load-shedding mode cache, env override, burst breaker, and throttled load-shed log.
  - `audit.ts` — audit writer plus rejected-validation audit sampling (`shouldAuditRejectedValidation`).
  - `totp.ts`, `two-factor-policy.ts` — RFC 6238 TOTP step verification (replay-protected), recovery codes, and 2FA-gated actions.
  - `db/index.ts` — `db` (non-retrying mutations) and `dbRead` (read-only retrying client); never retry mutations.
  - `db/schema.ts` — single Drizzle schema file and inferred row types. Migrations are consolidated
    into one idempotent baseline `drizzle/0000_init.sql` (+ `drizzle/meta/0000_snapshot.json`). Custom
    SQL at the bottom of that file owns the device/billing functions (`claim_license_device`,
    `reset_license_devices`, `reset_license_devices_batch`, `issue_licenses_charged`), `pg_trgm`
    search indexes, and seed rows. Add future schema changes as new files via
    `npx drizzle-kit generate --name <change>`; when custom SQL changes, also add the updated
    statement to a new migration so existing databases receive it. Keep the baseline idempotent.
  - `sdk-templates.ts` — generated C++ / Java / cURL SDK templates (pure string builders);
    UI lives in `src/components/admin/sdk-generator.tsx`.
  - `feature-catalog.ts` — landing-page feature copy.
- `src/components/admin/` — client/server admin UI. Server pages fetch data and pass props down.
  - `analytics/` — `owner-analytics.tsx`, `admin-analytics.tsx`, `reseller-analytics.tsx`, `analytics-widgets.tsx`.
  - `accent-color-form.tsx`, `panel-name-form.tsx`, `sdk-generator.tsx`, `product-dialog.tsx`, `product-secrets.tsx`, etc.
- `src/components/ui/` — small shared UI primitives.
- `sdk/` — reusable configurable client libraries: `sdk/java` (`com.ultimapanel:ultima-license-sdk`,
  Java 8+/Android, Maven) and `sdk/cpp` (C++17 CMake package exporting `ultima::license`). Keep
  these in sync with the standalone templates in `src/lib/sdk-templates.ts`.
- `examples/` — sample apps (`examples/android`, `examples/cpp`) consuming the packaged SDKs.
- `scripts/check-sdks.sh` + `.github/workflows/sdk-check.yml` — compile/test checks for the Java
  SDK, C++ SDK, and C++ example. Run with `--allow-missing` when a JDK/CMake is not installed.
- `src/components/pwa-register.tsx`, `pwa-install-button.tsx`, `navigation-progress.tsx`, `accent-theme.tsx`.
- `public/sw.js` — service worker; caches static assets and `/offline` only. Never cache `/api`, `/auth`, or admin HTML.
- `public/icons/` — generated PWA icons (192/512/maskable/apple/favicon).

## Auth, session, and performance rules

- `src/proxy.ts` is the Next 16 proxy/middleware. It sets nonce CSP, security headers, edge rate
  limits, origin checks, and Neon Auth middleware. Public routes are listed there; add new PWA/public
  assets there when needed.
- Every admin page must remain server-guarded through `requirePanelAccessPage` / `requireAdminPage` /
  `requireOwnerPage`. Never rely on client-side role checks for security.
- One active panel session per user (`panel_sessions`); existing panel-level TOTP (`panel_two_factor`)
  requires a verified session before protected pages/actions.
- Avoid sequential `await` chains on page loads. Run independent queries with `Promise.all`; use
  `getPanelAccessState()`/`requirePanelAccessPage()` once per request and reuse `memberId`,
  `creditBalance`, `displayName`, and `twoFactorEnabled`.
- `dbRead` is safe to retry because it runs `READ ONLY` transactions. `db` is for mutations and
  billing; never add retries to it.
- Keep animations transform/opacity-based and short (140–180ms). Avoid heavy blur/filter effects on
  repeated cards; respect `prefers-reduced-motion`.
- Do not cache auth/session/membership or mutation results. Workspace appearance is the only cached
  settings read; invalidate its tag in settings actions.

## PWA rules

- `src/app/manifest.ts` defines install metadata; `public/sw.js` handles static caching and offline
  navigation fallback; `PwaRegister` registers the worker in production only.
- Do not cache `/api/`, `/auth/`, admin HTML, or RSC payloads in the service worker. License data must
  not be available offline.
- Bump `CACHE_NAME` in `public/sw.js` when changing precached assets. Keep `/offline`, manifest, and
  icons public in `src/proxy.ts` and CSP `worker-src 'self'`.
- PWA works across Android, iOS (Safari Add to Home Screen), Linux, and Windows Chromium/Edge installs;
  there is no native store build.

## Data model conventions

- All tenant data carries `workspace_id` and is always queried with the authenticated workspace.
- `licenses` stores `key_hash`, encrypted recoverable `key_cipher`, `device_limit` (1–10,000), duration,
  pricing snapshot (`sale_price_credits`), owner/reseller attribution, and validation counters.
- `products` stores application protocol settings, `license_options`, `sdk_string_encryption` (default
  true), and `secret_version`; rotating application secrets increments `secret_version` and changes that
  application's derived HMAC/AES/ECDSA/legacy keys.
- `activations` stores one row per `(license_id, hwid)` with `is_active` and `deactivated_at`; resets
  deactivate rows instead of deleting history.
- Credit movements are append-only in `admin_transactions` and `reseller_transactions`; balances live on
  `admins`/`resellers`. `issue_licenses_charged` performs wallet debit + ledger + license insert atomically.
- `panel_sessions` enforces one active session per user; `panel_two_factor` stores an AES-GCM TOTP secret.
- `app_settings` is a per-workspace key/value table (`panel_name`, `accent_color`, `public_api_mode`).
  Legacy tables from removed features (`webhook_deliveries`, `automation_tokens`, `app_users`) are gone;
  do not reintroduce removed tables without a migration.
- `audit_logs` are append-only and pruned after 30 days by the housekeeping cron (`/api/cron/prune-audit-logs`),
  which also prunes stale rate limits and expired blacklist entries. `vercel.json` schedules it daily
  (`0 3 * * *`) so it works on Hobby; an external scheduler can invoke the endpoint more often with `CRON_SECRET`.
- Device activation history is paginated in the license modal; HWID/IP blocks are workspace-scoped.

## Pricing and exploit safeguards

- Application cost comes from the selected entry in `products.license_options` (`{ days, priceCredits }[]`), capped by `MAX_KEY_COST_CREDITS`. The product dialog manages multiple duration/credit tiers; generated keys choose a configured option rather than trusting client-supplied prices. Only owners can generate or change a key to lifetime (0 days); admins/resellers are blocked server-side, and admins cannot lower the minimum per-day option rate. `defaultDurationDays`/`priceCredits`/`priceUnit` are legacy compatibility columns synced from the primary option.
- Admins/resellers cannot extend/change duration of paid keys (owner-only). Admins cannot lower an
  application's effective daily rate. Keep these guards in actions server-side.
- Key generation cost, wallet identity, and total batch cost are computed server-side from the
  authenticated panel context; never trust client-supplied wallet/cost fields.

## Sensitive actions (require 2FA enabled)

`requireTwoFactorEnabled(userId)` is enforced server-side for:

- bulk delete of all keys and bulk device reset;
- bulk extension beyond 72 hours (`TWO_FACTOR_EXTENSION_LIMIT_MINUTES`);
- generating a batch of `TWO_FACTOR_LARGE_BATCH_THRESHOLD` (100) or more keys;
- deleting an application; rotating an application's API secrets; removing an admin/reseller.

Keep this list and `src/lib/two-factor-policy.ts` in sync when adding destructive admin operations.

## Public API hardening / DDoS rules

- API v1 application endpoints always require HMAC (`decodeApplicationRequest` passes `requireHmac: true`; products default/backfill `require_hmac = true`). Do not add an unsigned validation path. Legacy `/api/v1/validate` and `/api/v1/projects/{projectId}/validate` return `410 hmac_required`.
- Every application has `api_quota_per_minute` (default 1200, check 60–100000). Enforce it via `fastRateLimit` before license validation on API v1 and legacy `/connect`; expose it in product settings.
- License duration tiers live in `products.license_options` and are validated with `normalizeLicenseOptions` (`src/lib/license-options.ts`); update `licenseOptions` in product actions and keep the product config cache invalidation tag. Lifetime (0 days) is generated only for owners and is never stored as a product option.
- Public/auth hot paths must use `fastRateLimit` (never Postgres). Only low-volume 2FA `rateLimit` may use the Postgres fallback. Rejected-validation audit rows are deduplicated/capped; do not remove that guard.
- Application API responses are signed with a per-application ECDSA P-256 key derived from the server master secret (`deriveApplicationResponsePublicKey`); headers are `x-ultima-response-timestamp`, `x-ultima-response-nonce`, and `x-ultima-response-signature` over path + timestamp + request nonce + raw-body SHA-256. C++/Java SDKs verify responses; legacy `/connect` does not. Never expose the derived private key. Per-application credentials include `products.secret_version`; rotating secrets increments that column and requires regenerating that application's SDK clients. Pass `secretVersion` to every derivation call (`deriveApplicationCredentials`, `deriveApplicationResponsePublicKey`, `deriveLegacyKuroSecret`).
- `products.sdk_string_encryption` defaults true. When enabled, `deriveSdkStringProtectionProfile` (`src/lib/sdk-string-protection.ts`) derives a unique per-workspace/product/secret-version protection profile (two XOR key shares, label, 16-byte mask, rotation, KDF hash choice) from the server master secret, and `protectSdkString` emits AES-256-GCM payloads with a masked/rotated envelope and a `ultima-sdk-string:v2:<label>:<slug>:<purpose>` AAD. Generated C++/Java standalone clients embed the payloads and an additional transformed profile blob with app-specific private decoder identifiers; the packaged `decodeProtectedSdkString` / `decodeProtectedEndpoint` helpers take the unchanged profile token in the Generic SDK config snippet. Keep the server module, templates, and packaged SDK decoders in sync with that format. Disabling it emits plain endpoints. Changing the setting or rotating secrets requires regenerating SDK clients.
- Endpoint string protection is obfuscation, not a security boundary: the client contains what it needs to recover the endpoint. Embedded HMAC/AES keys are extractable, and HMAC does not attest an official client. ECDSA response verification protects only unpatched clients with an intact verifier; server-side authorization is authoritative. Do not claim a client is uncrackable.
- Public API handlers must call `publicApiShouldShed(workspaceId)` before product/license DB work and return `apiLoadSheddingResponse()` (503, `retry-after`). Owner switch is `app_settings.public_api_mode` (`normal`/`shed`) with tag invalidation; env override is `PUBLIC_API_MODE=shed`; each workspace has a burst budget (`PUBLIC_API_WORKSPACE_BREAKER_PER_10S`, default max(50, ceiling/4)) and `PUBLIC_API_BREAKER_PER_10S` is the higher per-instance ceiling.
- Client IP rate-limit and attribution keys come from `ipFromHeaders` in `src/lib/ip.ts`: on Vercel it trusts `x-vercel-forwarded-for`; elsewhere `TRUST_PROXY_IP_HEADERS=true` is required to trust `x-forwarded-for`/`x-real-ip`.
- Product config cache (`getPublicProductConfig`) is keyed per workspace; call `revalidateTag(publicProductConfigTag(workspaceId), { expire: 0 })` after product create/update/toggle/delete. Keep workspace public-id positive/negative cache bounded.
- See `docs/ATTACK_PLAYBOOK.md` for Vercel Firewall rules, monitoring, and incident steps. Vercel DDoS mitigation/WAF/Attack Mode/rate limits are available without Cloudflare; Attack Mode may block standalone API clients.

## Application API signature compatibility

- HMAC auth errors include `serverTime` so client SDKs can recover from device clock skew. Keep that
  field when editing `src/lib/application-security.ts` or `src/lib/application-api.ts`. HMAC verification
  accepts signature fields from `x-ultima-*` headers, query parameters, or signed JSON body fields;
  keep those paths working for backwards compatibility.
- Product settings show an AES-256-GCM warning; cURL generation is disabled for AES-protected applications.
  Keep this behavior when editing `product-dialog.tsx` or `sdk-generator.tsx`.

## Rust fast path

- `src/security/application-auth.ts` holds the pure request-authentication core (`verifyApplicationRequest`): HMAC verification, canonical field signing, AES-256-GCM decryption, and JSON parsing. Keep it free of UI/React imports so rust-anything keeps the unit portable.
- `verifyApplicationRequest` is ported to Rust in `rust/verify-application-request-rs` (napi-rs, `sha2`/`hmac`/`aes-gcm`) and enabled in place. Recorded differential cases live in `rust/verify-application-request-rs/cases.jsonl`; `rust/PORT_MAP.md` tracks the port.
- Rebuild the native module after changing Rust code: `npm run build:rust` (or `rust-anything build rust/verify-application-request-rs`). The built linux-x64 `.node` is tracked so deployments use Rust without a Rust toolchain; `next.config.ts` traces it into the public API functions. If the module cannot be loaded, the enabled block falls back to the TypeScript implementation; `RUST_ANYTHING_MODE=new` makes load failures fatal, and `RUST_ANYTHING_MODE=old` or `RUST_ANYTHING_UNIT_VERIFY_APPLICATION_REQUEST=original` runs the original TypeScript.

## Checks

```bash
npm run lint
npx tsc --noEmit
npm run build
npx drizzle-kit check
rust-anything gate rust/verify-application-request-rs
./scripts/check-sdks.sh
```

There is no automated test suite; verify auth/security changes manually and keep the change scoped.
