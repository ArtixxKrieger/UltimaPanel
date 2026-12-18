# Ultima Panel

An internal application and license control panel built with Next.js, React, TypeScript, Neon
Postgres, and Neon Managed Auth. The panel supports Owner, Admin, and Reseller accounts. There is
no customer login or customer dashboard: customer apps validate license keys through the HTTP API.

## Features

- Owner/admin/reseller access with verified-email account invitations, one active panel session per account, password reset/change, QR-based TOTP 2FA with one-time recovery codes, and 2FA-gated bulk/destructive actions.
- Separate owner workspaces with isolated applications, licenses, settings, audit history, and application-specific API URLs.
- Owner, admin, and reseller management with role-specific credits and per-application license duration/credit options.
- Role-specific analytics pages for owners, admins, and resellers covering keys, validations, devices, application performance, credit usage, issuer performance, and reseller leaderboards.
- Application service status, version gates, heartbeat settings, remote config, HMAC request signing, optional AES-GCM payload encryption, optional per-application SDK endpoint string encryption, credential previews with audited on-demand copy, and owner-only per-application secret rotation.
- Reusable client libraries for Java/Android (Maven/Gradle) and C++ (CMake), plus Android and C++ sample apps; the in-panel generator can also emit standalone single-file clients.
- Random or custom key generation, bulk CSV export, reveal-on-demand, and encrypted key recovery.
- Single-key and owner-only bulk reset, extend (hours or days), edit-duration, delete, revoke, and enable/disable actions. Extensions on expired keys continue from the current time.
- Owner/admin referral attribution for invited admins and resellers; manual reseller credit rewards.
- Configurable panel name and owner-selected accent color, 30-day audit-log retention, per-key device limits (1–10,000 devices), paginated HWID/IP activation history, and expiry on activation.
- Workspace-wide IP and device-HWID blacklist with temporary or permanent blocks.
- Public license validation API; resellers use the panel and have no API access.
- Installable PWA for Android, iOS, Linux, and Windows with manifest icons, install button, and offline fallback page.

## Setup and owner guide

See the complete [Owner Guide](./docs/OWNER_GUIDE.md) for Neon setup, environment variables,
first-owner claim, team invitations, Vercel deployment, role permissions, key operations, API examples, application setup, and SDK integration guidance.

Quick start after setting `.env.local`:

```bash
npm install
npx drizzle-kit migrate
npm run dev
```

Set the environment using [.env.example](./.env.example). Keep database credentials and key
encryption secrets on the server; never bundle them into a client app.

## Validation API

Each workspace has its own public project identifier. Application-bound licenses should use the
application-scoped endpoints:

```http
POST /api/v1/projects/{projectId}/applications/{applicationSlug}/validate
content-type: application/json

{ "key": "YOUR-GENERATED-LICENSE-KEY", "hwid": "stable-install-id", "appVersion": "1.0.0" }
```

HMAC-SHA256 request signatures are mandatory for all API v1 application endpoints; optional
AES-256-GCM encrypts and authenticates request and response bodies. The SDK generator builds the
selected application's endpoint and includes validation and heartbeat helpers for C++, Java, and signed
cURL scripts (when AES is disabled). By default, generated C++ and Java SDKs store endpoint URLs and
signing paths as AES-256-GCM encrypted strings using a unique per-owner/application protection profile
(independent key shares, mask, rotation, KDF, and decoder shape) and decrypt them at runtime. This makes
basic static inspection less straightforward. The URL remains recoverable from a distributed client because the
decoder and profile are included. You can disable **Encrypt SDK endpoints and signing paths** per
application; changing the option or rotating secrets requires regenerating SDK clients. For dependency-based integration, use
the packaged libraries in [`sdk/java`](./sdk/java) (Maven/Gradle) and [`sdk/cpp`](./sdk/cpp)
(CMake) with the config values shown under **SDK & API → Generic SDK config**; samples live in
[`examples/android`](./examples/android) and [`examples/cpp`](./examples/cpp). The Java
client uses only the JDK (Java 8+ / Android), enforces HTTPS, disables redirects, caps response size,
includes HMAC-SHA256 and AES-256-GCM support, and retries once on server clock skew. The C++ SDK
caps response/header sizes and JSON nesting depth and verifies signed responses. Heartbeat is periodic
revalidation, not a server session or remote process-termination feature. Embedded client key
material can be extracted; these controls deter tampering but are not an uncrackable security
boundary. Embedded HMAC/AES keys are extractable, and HMAC does not prove a request came from the
official or untampered client. Successful API responses are signed with a per-application ECDSA P-256 key (DER,
base64url) over the path, timestamp, request nonce, and raw body hash; the C++ and Java SDKs verify
the signature before trusting or decrypting the response. That protection depends on an unpatched
client with an intact verifier; a determined user can patch client-side checks. Server-side license
authorization remains authoritative. Rotate application secrets and regenerate SDK clients if one leaks.

The matching heartbeat endpoint is
`POST /api/v1/projects/{projectId}/applications/{applicationSlug}/heartbeat`. Older
`/products/{productSlug}/...` paths remain aliases. Unsigned `POST /api/v1/validate` and
`POST /api/v1/projects/{projectId}/validate` are retired (`410 hmac_required`). The generated legacy
`/connect` route uses the Kuro-compatible MD5 protocol and is compatibility-only; applications
default to disabled and it can be re-enabled per application if needed.

Successful checks return `valid: true` and `code: "valid"`, plus `license.deviceLimit` and
`license.activeDevices`. The endpoint enforces application scope, version minimums, service state,
per-key device limits, expiry, and workspace IP/HWID blocks. A key with a device limit of 1 behaves
as a single-device key; keys can be generated with limits from 1 to 10,000. Revalidating the same
HWID does not consume another device slot. The key prefix is customizable and is not hardcoded by
the API; clients must submit the exact generated key.

## Reseller credits

Owners have unlimited key generation. Admins and resellers pay the selected application's
configured license option price (duration + credits); application creation and key
extensions/duration changes are free. Owners can assign starting credits and adjust admin/reseller
balances; admins can create resellers but only the owner can mint or change reseller credits.
Charges and balance adjustments are recorded in role-specific ledgers and key issuance uses a single
atomic database operation.

## Development checks

```bash
npm run dev
npm run lint
npx tsc --noEmit
npm run build
npx drizzle-kit check
./scripts/check-sdks.sh --allow-missing
```

Database migrations are consolidated into a single idempotent baseline,
`drizzle/0000_init.sql` (with `drizzle/meta/0000_snapshot.json`). Custom SQL functions, trigram
indexes, and seed rows live at the bottom of that file. Add future schema changes as new migrations
with `npx drizzle-kit generate --name <change>`; put custom SQL changes in a new migration too so
existing databases receive them.

Keys are SHA-256 hashed for lookups and encrypted with AES-256-GCM for authorized reveal. Expiry
starts on first successful activation; `durationDays: 0` means lifetime and is owner-only to generate or change. Each license records its
own device limit. Applications store multiple license duration/credit options (`products.license_options`). Audit records are retained for 30 days, and a scheduled Vercel Cron job (daily on Hobby-compatible plans) prunes audit
logs, stale rate-limit rows, and expired blacklist entries in bounded
batches; configure `CRON_SECRET` in the Vercel project for the cleanup endpoint to authenticate.
Public API endpoints use per-application quotas, mandatory HMAC, fast in-memory/Redis rate limits
(no Postgres amplification on flood traffic), sampled rejection audit logs, and an owner load-shedding
switch in Settings. For distributed rate limiting and nonce replay protection at high traffic,
configure `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`; without it public hot paths use
per-instance memory and only low-volume 2FA limits fall back to Postgres. See
[docs/ATTACK_PLAYBOOK.md](./docs/ATTACK_PLAYBOOK.md) for Vercel Firewall rules and the incident runbook.
