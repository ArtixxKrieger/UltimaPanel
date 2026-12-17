# Ultima Panel Owner Guide

This guide covers setup, team access, key management, deployment, and connecting desktop or web
apps to the license API.

## What this panel is

Ultima Panel is an **internal control panel** for the owner, admins, and resellers who issue and
manage product licenses. There is no customer account or customer dashboard. Your customers receive
a license key; your app validates that key through the public validation endpoint.

The panel is built with Next.js, React, TypeScript, Neon Postgres, and Neon Managed Auth. The app
server talks to the database. Client apps must never connect to Neon Postgres directly or contain
`DATABASE_URL`, `LICENSE_KEY_ENCRYPTION_SECRET`/`APPLICATION_API_SECRET`, or auth server secrets.

## Roles

| Role | Access |
| --- | --- |
| Owner | Full access, adds admins, manages team, applications, key batches, panel name, accent color, settings, and admin/reseller balances. Owner-only bulk key operations. |
| Admin | Manages applications and their key pricing (cannot lower the effective daily rate), all licenses (including key reveal), and reseller accounts. Admins cannot mint reseller credits, manage admins, change panel settings, run bulk license operations, or view the audit log. |
| Reseller | Works inside the inviting owner's workspace to generate, reveal, and manage only their own keys. Resellers have no API access and cannot see other resellers' data. |

Each new, uninvited signup creates an isolated owner workspace. If an owner or admin has invited
that email as an admin or reseller, signing in with that exact email joins the inviting owner's
workspace instead. An account can belong to one panel workspace; a reseller cannot use another
owner's products or keys.
Invitations are recorded in the panel but are not emailed automatically; share the sign-in URL and
email address with the person yourself.

The app enforces one active panel session per account. Signing in on another device replaces the
previous panel session; the old session can no longer use protected panel routes or actions.

## Panel appearance and analytics

Owners control branding in **Settings**:

- **Panel name** changes the name displayed in the admin and reseller sidebar.
- **Accent color** changes the accent used by buttons, active navigation, charts, focus rings, badges, and highlights. Choose a preset or pick any six-digit hex color. The setting applies to the owner, admin, and reseller console for that workspace.

Every role gets a dedicated **Analytics** page:

- **Owner analytics:** workspace-wide active keys, validation calls, active devices, expiring keys, application performance, issuer performance, validation failures, reseller leaderboard, and reseller/admin credit flow.
- **Admin analytics:** workspace key and application performance plus personal issued keys, credits spent, and admin wallet history.
- **Reseller analytics:** keys issued, active/expired/expiring health, active devices, validations, credit balance, spending, and recent reseller wallet transactions scoped to that reseller account.

## Install the panel as an app (PWA)

Ultima Panel is installable as a Progressive Web App on Android, iOS, Linux, and Windows. It uses
the browser engine available on that platform; there is no separate app-store build.

- **Android (Chrome/Edge):** open the panel, tap the browser menu, then **Install app** or **Add to Home screen**. An **Install app** button also appears in the panel header when the browser supports it.
- **iOS/iPadOS (Safari):** open the panel, tap **Share**, then **Add to Home Screen**.
- **Windows (Edge/Chrome):** open the panel, click the install icon in the address bar or menu, then **Install**.
- **Linux (Chrome/Chromium/Edge):** use the install icon in the address bar or menu, then **Install**.

The installed app opens directly to the admin console. Static assets and an offline fallback page are
cached for resilience, but license data, API responses, and authenticated admin pages are never
stored in the offline cache; the panel requires a network connection for real license operations.

## Profile and account security

Every panel member can open **Profile** to:

- View their account email. Email is immutable from the panel and cannot be changed through the profile form or auth proxy.
- Change their password using the current password.
- Set up TOTP two-factor authentication with Google Authenticator, Aegis, or another compatible authenticator app. Click **Set Up 2FA**, scan the QR code (or copy the generated secret), click **I've scanned the QR code**, then enter the 6-digit code and click **Verify & Enable**. Scanning happens inside the authenticator app, so the panel cannot see the scan itself; it confirms setup as soon as you enter a valid code. Pending setup survives a page refresh and can be cancelled explicitly. Once enabled, signing in requires a current 6-digit code or a one-time recovery code; each TOTP step can only be used once. Save the recovery codes shown after enabling. Disabling 2FA requires a current code or recovery code.
- Use **Forgot password?** on the sign-in page to request a 6-digit email code and choose a new password.

The panel implements the TOTP challenge itself alongside Neon Managed Auth. The 2FA secret is encrypted with
`LICENSE_KEY_ENCRYPTION_SECRET` (or the legacy `KEY_ENCRYPTION_SECRET` fallback), so keep that secret stable and keep a backup of your authenticator entry and recovery codes.

Major actions require 2FA to be enabled on the acting account. This includes deleting all keys, resetting all devices, extending all keys by more than 3 days, generating large batches (100+ keys), deleting an application, and removing a panel member. Enable 2FA in **Profile** first; otherwise these actions are rejected (and the bulk/key-generation controls show a warning).

## Local setup

### 1. Create and configure Neon

1. Create a Neon project in an AWS region supported by Neon Managed Auth.
2. Keep the project's default database branch for initial setup.
3. Enable **Managed Auth** for that branch in the Neon Console.
4. Do not use Managed Auth on a project with IP Allow or Private Networking enabled.
5. Copy the branch's pooled Postgres connection string and the Neon Auth base URL.

### 2. Configure the app

```bash
npm install
cp .env.example .env.local
```

Set these values in `.env.local`:

| Variable | Description |
| --- | --- |
| `DATABASE_URL` | Neon pooled Postgres connection string. Keep it server-side. |
| `DATABASE_URL_UNPOOLED` | Optional direct connection string for schema migrations; use the hostname without `-pooler`. |
| `NEON_AUTH_BASE_URL` | Managed Auth URL for the same branch, including its database/auth path. |
| `NEON_AUTH_COOKIE_SECRET` | Random secret of at least 32 characters. |
| `LICENSE_KEY_ENCRYPTION_SECRET` | Independent random secret used to encrypt recoverable license keys and TOTP secrets. Legacy `KEY_ENCRYPTION_SECRET` is still accepted as a fallback. |
| `APPLICATION_API_SECRET` | Optional separate secret used to derive application HMAC/AES-GCM and legacy Kuro credentials. Falls back to `KEY_ENCRYPTION_SECRET`. |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Optional Upstash Redis REST credentials for distributed rate limits and nonce replay protection. |
| `PUBLIC_API_MODE` | Optional emergency override (`shed`) that pauses public API traffic while keeping the panel online. Normally controlled from Settings. |
| `PUBLIC_API_BREAKER_PER_10S` | Per-instance global public API burst ceiling before load shedding (default 800). |
| `PUBLIC_API_WORKSPACE_BREAKER_PER_10S` | Optional per-workspace burst threshold (defaults to max(50, global ceiling / 4)). |
| `TRUST_PROXY_IP_HEADERS` | Set `true` only when a reverse proxy overwrites `x-forwarded-for` / `x-real-ip`; Vercel uses `x-vercel-forwarded-for` automatically. |
| `AUDIT_REJECTION_LIMIT` | Maximum rejected-validation audit rows per instance per minute (default 300). |
| `CRON_SECRET` | Header-safe random secret used to authenticate the housekeeping cron request. |
| `NEXT_PUBLIC_APP_URL` | Local or deployed app origin, without a trailing slash. |
| `ADMIN_EMAILS` | Optional comma-separated owner email allowlist for recovery/bootstrap. |

Generate the secrets separately:

```bash
openssl rand -base64 32  # LICENSE_KEY_ENCRYPTION_SECRET
openssl rand -base64 32  # APPLICATION_API_SECRET (optional separate app secret)
openssl rand -base64 32  # NEON_AUTH_COOKIE_SECRET
openssl rand -hex 32     # CRON_SECRET
```

Use the third value as `CRON_SECRET` in Vercel's Production environment variables. Redeploy after
adding it so the `/api/cron/prune-audit-logs` housekeeping job can authenticate. `vercel.json` schedules it daily (`0 3 * * *`) for Hobby compatibility; an external scheduler can call it more often with the same bearer secret. The job removes
audit-log records older than 30 days, stale rate-limit rows, and expired
blacklist entries in bounded batches. Do not commit `.env.local` or copy server
secrets into a client app.

### 3. Apply the database schema

```bash
npx drizzle-kit migrate
npm run dev
```

When upgrading an existing deployment, apply pending migrations against the same Neon branch before
using the updated app. The schema is consolidated into one idempotent baseline,
`drizzle/0000_init.sql`, which replaces the previous incremental `0000`–`0022` migration chain.
It creates the default workspace, all tables/indexes/constraints, the billing/device SQL functions,
trigram search indexes, and the optional contributor seed row. Statements are safe to re-run, so
the baseline can be applied to a database that was migrated from the old chain without changing
existing license or reseller data. Future schema changes should be added as separate
`drizzle-kit generate` migrations.

Open `http://localhost:3000/auth/sign-up` and create an account. A new account gets its own owner
workspace; invited accounts join the workspace that invited them.

If the database already contains rows in `admins`, inspect them before changing the owner account:

```sql
SELECT email, role, created_at FROM admins ORDER BY created_at;
```

Only remove a row after verifying it is a stale test account and not an intended owner. Each
workspace has one owner; different owners have separate workspaces. Never run a broad delete against
a database containing real accounts.

### 4. Add team members

- **Owner:** open **Team → Add an admin**, enter their email and starting credits, then tell them to
  sign up or sign in using that exact email. The owner can adjust an admin's balance later.
- **Owner:** open **Resellers → New reseller**, enter the reseller's name, email, and starting
  credits. Admins can create a reseller with 0 credits; only the owner can assign or adjust reseller
  credits.
- **Reseller:** signs up or signs in with the email on the reseller record. They land in their
  inviting owner's workspace and can use their balance to issue and manage only their own keys.
  Reseller access is tied to the exact invited email.

Removing a panel member removes their panel role/access. It does not delete the identity from Neon
Auth; that identity can no longer access the panel unless invited again.

## Managing applications, keys, and credits

1. Add an application under **Applications**. Creating an application does not cost credits.
   Configure its API slug, status, version requirements, heartbeat interval, security options,
   remote config, and multiple license duration/credit options. Each option sets how many days a key lasts and how many credits it costs; only owners can generate lifetime keys. GameGuardian Lua scripts support HMAC signatures but
   cannot use AES-256-GCM; enabling **Require AES-256-GCM request and response encryption** disables
   the Lua (GameGuardian) SDK format for that application.
2. Add one or more **License options** in Application settings: each row is a duration in days and
   the credits one key costs (for example, 3 days = 15 credits, 30 days = 60 credits). A price of `0`
   makes that option free for admins and resellers. Only owners can generate lifetime keys.
3. Open **Licenses → Generate keys**.
4. Select an application, one of its configured **License options** (duration and credit price), quantity, devices per key (1–10,000), and optional note/prefix. Only owners can select a lifetime key.
5. To use your own key strings, enter one custom key per line instead of leaving the custom-key
   field blank. Custom keys must contain 12–72 uppercase letters, digits, or hyphens and be unique.
6. Copy or download the result immediately. Plaintext is only returned at generation time.

Each license has controls to reveal its key, enable/disable/revoke it, reset its device bindings,
extend it, change its duration (including lifetime), or delete it. Revealing a key is audited.
Resellers can use these controls only on keys they issued. Extending or changing the duration of paid keys is owner-only so admins and resellers cannot bypass time-based pricing.
The **License actions** dialog lists activation records for that license with server-side pagination
(50 per page). It shows each HWID, whether the device is active or inactive, first/last seen times,
and (for owners/admins) the latest IP recorded for that device. HWID and IP values have copy buttons.
Reset devices deactivates all current bindings for that key while preserving activation history. The
latest IP is updated whenever that HWID validates; the panel does not keep a separate per-IP event
history. Single-key extension supports hours or days and extends expired keys from the current time;
lifetime keys are unchanged.

Owners can use the bulk controls on the Licenses page:

- **Extend all** extends active, non-lifetime licenses by the selected number of hours or days; expired keys continue from the current time. Lifetime generation and changing a key to lifetime are owner-only.
  Extensions on unactivated keys are included when their expiry starts on first validation.
- **Reset all devices** clears every active device binding so each key can bind up to its device
  limit again on future validations. Activation history is kept.
- **Delete all keys** permanently removes all license rows and activation history.

These are owner-only operations and require confirmation. Review the impact before proceeding.

Owners have unlimited key generation. Admins and resellers pay the selected application option's
credit price per key, including custom keys. Lifetime keys are owner-only to generate and change for
every application. Application creation,
extending a key, changing its duration, device resets, enable/disable, revoke, and delete actions do
not consume credits. When no application exists, an unscoped key costs one credit for admins and
resellers; once an application exists, key generation requires selecting one. Each license stores
its original sale price.
Reseller charges and balance adjustments are recorded in the reseller ledger; admin charges and
owner balance adjustments are recorded in the admin ledger. Removing a panel member disables their
access without deleting ledger history. Key generation, credit debit, and ledger insertion happen
atomically in one database operation.

## Blocking IP addresses and devices

Owners and admins can open **Security** to block an exact IP address or device HWID across every
product in their workspace. Enter a reason and optionally set a duration in minutes, hours, or days;
leaving the duration empty creates a permanent block. Timed entries stop blocking after their expiry, and
**Unblock** removes an entry immediately. IPs must be individual IPv4 or IPv6 addresses (CIDR ranges
are not supported).

The API rejects a matching request with `blocked_ip` or `blocked_hwid` before checking or binding the
license. The Security page shows recent validation denials and blacklist changes, not a complete log
of every successful API request. Device IDs are client supplied and can be spoofed by a modified
client; IP blocks can affect multiple people behind the same network or VPN.
On Vercel, blocks use Vercel's client-IP header. If you put another proxy in front of Vercel, its
address may be used unless your deployment has trusted-proxy support configured.

This feature is part of the consolidated baseline schema. Apply pending migrations using the direct
`DATABASE_URL_UNPOOLED` connection before deploying the updated app:

```bash
npx drizzle-kit migrate
```

## Owner and admin referrals

New admin and reseller accounts record the panel member who added them. The Team page shows
owner-attributed and admin-attributed referrals. Reseller rewards are manual: adjust a reseller's
balance in the Resellers page and add a reason. The app does not make cash payouts or calculate a
commission percentage.

## Connecting an app to licensing

The panel login is for staff only. A customer app does **not** sign in to the panel and must not
use Neon Auth or database credentials. It validates a key against the selected application:

```http
POST https://YOUR-APP-DOMAIN/api/v1/projects/YOUR-PROJECT-ID/applications/YOUR-APPLICATION-SLUG/validate
content-type: application/json

{"key":"YOUR-GENERATED-LICENSE-KEY","hwid":"stable-install-id","appVersion":"1.0.0"}
```

In **SDK & API**, select the application and SDK type, then copy or download the generated client.
For dependency-based apps, use the packaged Java/Android Maven library (`sdk/java`) or C++ CMake
library (`sdk/cpp`) and copy the values from **Generic SDK config**; the
[`examples/android`](../examples/android) and [`examples/cpp`](../examples/cpp) sample projects show
the wiring. Changing the application changes both endpoint paths; the server scopes every check to that
application, so a key generated for another application will fail before activation or device
binding. Each key stores its own device limit and record of active devices. The key prefix is not fixed: the client must send the exact key entered/generated in the
panel, not assume a prefix such as `ULTA`. `YOUR-PROJECT-ID` is a public workspace identifier, not
an authorization token.

The modern endpoints are:

- `POST /api/v1/projects/{projectId}/applications/{applicationSlug}/validate`
- `POST /api/v1/projects/{projectId}/applications/{applicationSlug}/heartbeat`

For compatibility, the older `/products/{productSlug}/validate` and `/products/{productSlug}/heartbeat`
paths remain aliases. Application-bound keys must use their application's endpoint. Unsigned
`/api/v1/validate` and `/api/v1/projects/{projectId}/validate` are retired and return
`410 hmac_required`.

HMAC-SHA256 signatures are mandatory for all API v1 application endpoints. The SDK generator includes the current
application URL and request-signing logic. It signs the HTTP method, request path, timestamp, nonce,
and SHA-256 hash of the transmitted body using the application's derived HMAC key. The server
rejects stale timestamps, invalid signatures, and replayed requests. If AES-256-GCM is enabled, the
request and response bodies use authenticated encrypted envelopes too. Keep HTTPS enabled.

For the generated modern C++ header, the client project needs libcurl, OpenSSL, and
`nlohmann/json`. Include the downloaded header, call `curl_global_init(CURL_GLOBAL_DEFAULT)` once
at startup, and call `ultima::validateLicense(key, stableHwid)`. Check `result.valid` and
`result.code`; schedule `ultima::heartbeatLicense(key, stableHwid)` at the returned
`result.heartbeatIntervalSeconds`. These helpers perform blocking network calls, so do not call
them on an ImGui/render thread. Call `curl_global_cleanup()` when the process shuts down. Regenerate
the header after changing the application slug, protocol settings, or client version.

For Java, choose the **Java** format and save `UltimaLicenseClient.java` (or `UltimaKuroClient.java`
for legacy mode). It uses only the JDK (Java 8+ / Android) with no third-party dependencies.
`UltimaLicenseClient.validateLicense(key, stableHwid)` and `heartbeatLicense(key, stableHwid)` perform
blocking network calls off the UI thread, enforce HTTPS, disable redirects, cap response size, and
verify/decrypt encrypted responses when required. Regenerate the Java file after changing the
application slug, protocol settings, or client version.

### GameGuardian Lua SDK

For Android GameGuardian scripts, open **SDK & API**, select the application and SDK type, choose
**Lua (GameGuardian)**, then copy or download the `.lua` file and paste it at the top of your script.

1. Select **Ultima API · HTTPS / JSON** for HMAC-signed requests. HMAC signing is generated
   automatically when the application requires it.
2. Select **Kuro-compatible legacy** if the application allows `/connect` and you want the legacy
   form protocol.
3. The generated script opens a license prompt on every run with the previously saved key
   pre-filled. The user confirms the pre-filled key or replaces it with another key. A key is saved
   only after the server accepts it. If validation fails (for example invalid, expired, disabled,
   revoked, blacklisted, or device limit reached), the script shows the server message and opens the
   prompt again so the user can enter a different key or cancel to exit. Leave `ULTIMA_LICENSE_KEY`
   empty unless you want a default key pre-filled when no saved key exists.
4. The script creates a stable device ID on the first run and sends it as `hwid`. It does not read
   Android UUIDs, so it works on rooted and virtual devices where UUID access can be restricted.
   It stores the generated ID in GameGuardian's files directory (`FILES_DIR`, with `EXT_FILES_DIR`
   and the selected target package/install time as fallbacks). Keep the GameGuardian files
   directory intact so the same device keeps the same ID; a key reset in the panel is needed if the
   user clears that data or reinstalls.
5. The generated start-up block calls `validateUltimaLicense(key, hwid)` and exits the script when
   the key is invalid. It also provides `heartbeatUltimaLicense(key, hwid)` for periodic checks in
   long-running scripts. Remove the start-up check block if you want to control timing yourself.
6. If you generated a Lua script before this update and see `signature_required`, regenerate and
   replace the block from **SDK & API**. The current client retries after a device clock mismatch,
   falls back to sending the signed timestamp, nonce, and signature as query parameters
   (`ultima_timestamp`, `ultima_nonce`, `ultima_signature`) when GameGuardian drops the custom
   `x-ultima-*` headers, and finally sends the signature as JSON body fields
   (`ultimaTimestamp`, `ultimaNonce`, `ultimaSignature`) if headers and query parameters are both
   unavailable.

GameGuardian Lua cannot perform AES-256-GCM decryption, so the Lua format is disabled when
**Require AES-256-GCM** is enabled for the application. Use the generated C++ or Java SDK or disable
AES for Lua integrations. The HMAC Lua client targets modern GameGuardian versions with Lua 5.3 bitwise
support. It automatically synchronizes its signing timestamp with the server if the device clock is
skewed, so a wrong phone clock does not cause `signature_required` errors. If GameGuardian does not
forward the custom `x-ultima-*` headers, the client re-signs the same request and sends the signed
fields in the URL query string, then in signed JSON body fields if needed; the server accepts any of
the three locations. GameGuardian's Lua HTTP client does not validate HTTPS certificates, so keep
the endpoint on HTTPS and treat the client as a licensing deterrent rather than a secure transport
boundary. Embedded client material can be extracted, so this client is not a secure secret store.

These controls raise the cost of casual tampering but are not a secret store: any key or credential
embedded in a distributed client can be extracted from a determined attacker. Do not claim that
HMAC or AES makes a client uncrackable.

Application API responses are also signed with a per-application ECDSA P-256 key derived from the
server master secret. The panel keeps the private key server-side and exposes only the public key
in the SDK generator and API docs; C++ and Java SDK clients verify the ECDSA-SHA256 signature over
the response timestamp, echoed request nonce, path, and raw body hash before trusting or decrypting
the response. GameGuardian Lua and the legacy MD5 `/connect` route do not verify these signatures.

### Application behavior and heartbeat

- **Service status:** Online accepts checks; Maintenance returns the configured message; Offline
  rejects requests.
- **Versions:** versions use `major.minor.patch`. Clients below Minimum version receive
  `update_required` (HTTP 426) and the optional force-update URL. New applications default to
  `1.0.0`; send `appVersion` on every validation.
- **Heartbeat:** the SDK should repeat validation at the configured interval (15–3,600 seconds)
  using the heartbeat endpoint and the same key/device/version. It is stateless revalidation, not a
  server session or remote kill switch. Your app must stop protected features itself when a
  heartbeat response is invalid.
- **Remote config:** the configured JSON object is returned only after a successful license check.
- **Device limits:** each key accepts up to its configured number of active unique HWIDs (1–10,000).
  The same HWID can revalidate repeatedly without consuming another slot; a new HWID beyond the
  limit receives `device_limit_reached`. An HWID is required for validation.
- **Legacy MD5 `/connect`:** enabled by default for compatibility and can be disabled per
  application. Prefer the modern JSON API for new integrations.

Only `{ "valid": true, "code": "valid" }` is a successful check. Treat every other response as
failure; API requests are rate-limited by IP and by key.

### Kuro-compatible legacy clients

The SDK page can generate a legacy-compatible C++/ImGui, Java, or GameGuardian Lua request for:

```http
POST https://YOUR-APP-DOMAIN/api/v1/projects/YOUR-PROJECT-ID/applications/YOUR-APPLICATION-SLUG/connect
content-type: application/x-www-form-urlencoded

game=YOUR_APPLICATION_SLUG&user_key=YOUR_LICENSE_KEY&serial=YOUR_STABLE_DEVICE_ID
```

`game` must match the application slug in the URL (uppercase in the generated example). The response
contains `status` and `data.token`, using the legacy MD5 formula. This route validates the key against
the selected workspace and application, applies the normal HWID/expiry checks, and is rate-limited.

This mode exists only for compatibility: MD5 is not a modern signature, and its generated shared
secret is embedded in the client binary and can be extracted. Use the HTTPS/JSON API for new apps.
The compatibility secret is derived from `APPLICATION_API_SECRET` (falling back to `KEY_ENCRYPTION_SECRET`); keep that server secret stable or
previously generated Kuro clients will stop verifying responses. The legacy route is controlled by
the application's **Allow legacy MD5 /connect** setting (off by default for new applications and
disabled by default); it does not use HMAC, AES-GCM, or ECDSA response signatures.

### Plain JSON examples (body shape only)

The following minimal examples show the request body shape but omit the mandatory HMAC-SHA256
signature headers; live API v1 requests without a valid signature are rejected. Use the generated
modern C++ or Java SDK (or the GameGuardian Lua SDK), which include signing, validation, and
heartbeat helpers. The legacy selection generates the Kuro-compatible C++/ImGui, Java, or Lua protocol.

```ts
type Validation = { valid: boolean; code: string; message: string };

export async function validateLicense(key: string, hwid: string): Promise<Validation> {
  const response = await fetch(
    "https://YOUR-APP-DOMAIN/api/v1/projects/YOUR-PROJECT-ID/applications/YOUR-APPLICATION-SLUG/validate",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key, hwid, appVersion: "1.0.0" }),
      signal: AbortSignal.timeout(8_000),
    },
  );
  if (!response.ok) throw new Error(`License service returned HTTP ${response.status}`);
  return response.json() as Promise<Validation>;
}
```

### C# (.NET)

```csharp
using System.Net.Http.Json;

using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(8) };
var response = await http.PostAsJsonAsync(
    "https://YOUR-APP-DOMAIN/api/v1/projects/YOUR-PROJECT-ID/applications/YOUR-APPLICATION-SLUG/validate",
    new { key = licenseKey, hwid = stableInstallId, appVersion = "1.0.0" });
response.EnsureSuccessStatusCode();
var result = await response.Content.ReadFromJsonAsync<ValidationResult>();
if (result is null || !result.valid || result.code != "valid")
    throw new InvalidOperationException("License check failed.");

public sealed record ValidationResult(bool valid, string code, string message);
```

### Python

```python
import requests

response = requests.post(
    "https://YOUR-APP-DOMAIN/api/v1/projects/YOUR-PROJECT-ID/applications/YOUR-APPLICATION-SLUG/validate",
    json={"key": license_key, "hwid": stable_install_id, "appVersion": "1.0.0"},
    timeout=8,
)
response.raise_for_status()
result = response.json()
if result.get("valid") is not True or result.get("code") != "valid":
    raise RuntimeError(f"License check failed: {result.get('code', 'unknown')}")
```

### Device ID guidance

Create a random installation identifier on first run, store it in the app's local settings, and
send that same value on each validation. If you derive an identifier, hash it before sending. Avoid
raw hardware serial numbers: they are sensitive, can be unavailable, and can change. A client-side
identifier is not a cryptographic proof of a physical device; a modified client can spoof it.
Each key accepts the number of active device identifiers selected at generation time (1–10,000).

### Security boundary

The validation endpoint is public by design. Do not embed a private API token in a desktop/mobile
client: an attacker can extract it. Do not connect a client directly to Neon. A local check can be
patched by a determined user, so keep valuable operations or data server-side if you need stronger
enforcement. The panel validates a license and binds an HWID; it does not protect your application
from reverse engineering by itself.

### Test an unprotected application with curl

```bash
curl -sS -X POST "https://YOUR-APP-DOMAIN/api/v1/projects/YOUR-PROJECT-ID/applications/YOUR-APPLICATION-SLUG/validate" \
  -H "content-type: application/json" \
  -d '{"key":"PASTE-A-KEY-HERE","hwid":"test-install-001","appVersion":"1.0.0"}'
```

This simplistic curl example omits HMAC and will be rejected (`signature_required`). Use the SDK
generator's API tester or generated client for signed requests; the generated cURL script signs
requests automatically when the application does not require AES-256-GCM. Use a real test key from the
panel. Every key requires an HWID. The first valid check activates the supplied device; additional
unique devices are accepted until the key's device limit is reached. A new HWID beyond the limit
receives `device_limit_reached`.

## Security hardening

The panel applies several defense layers:

- **Security headers:** CSP, frame denial, MIME sniffing protection, referrer policy, permissions policy, HSTS, and disabled X-Powered-By. Panel and API responses are marked noindex.
- **Edge request throttling:** middleware limits requests per IP for pages, auth, API, admin, health, and cron routes, and blocks common scanner paths such as `.env`, `.git`, and PHP probes.
- **Rate limits and quotas:** public validation/heartbeat and legacy `/connect` use fast in-memory/Redis limits plus per-application quotas (default 1200 requests/minute, configurable in Applications) and mandatory HMAC, keeping Postgres out of flood hot paths. Auth proxy mutations use fast limits; only low-volume 2FA limits fall back to Postgres when Redis is not configured. Rejected-validation audit rows are deduplicated/capped per instance.
- **Emergency load shedding:** owner can pause public API traffic from **Settings → Public API load shedding** (or set `PUBLIC_API_MODE=shed`), returning fast `503 api_load_shedding` while admin/login stay available. `PUBLIC_API_WORKSPACE_BREAKER_PER_10S` bounds each workspace's burst and `PUBLIC_API_BREAKER_PER_10S` is the higher per-instance ceiling.
- **Payload limits:** public API routes reject wrong content types and oversized bodies before parsing.
- **CSRF/origin checks:** cookie-authenticated mutation requests must match the panel host; public API endpoints remain CORS-enabled for client apps.
- **XSS/input safety:** React escapes rendered values, no raw HTML sinks are used, free-text inputs are sanitized, output URLs are restricted to http(s), JSON config strings have control characters stripped, and IDs are UUID-validated.
- **Account controls:** verified email required for panel access, one active panel session per account, encrypted TOTP secrets with replay protection and recovery codes, 2FA required for major actions, and email changes blocked at the auth proxy.
- **Headers:** scripts use a per-request nonce CSP with `strict-dynamic`; style-src still permits inline styles required by the UI.
- **Housekeeping:** the scheduled cron removes audit logs older than 30 days, stale rate-limit rows, and expired blacklist entries in bounded batches.

For production on Vercel, enable Vercel Firewall/WAF rules: challenge `/admin` and `/auth`, rate limit `/api/auth/*` and `/api/v1/*`, and block junk paths. Keep `LICENSE_KEY_ENCRYPTION_SECRET`, `APPLICATION_API_SECRET`, `NEON_AUTH_COOKIE_SECRET`, and `CRON_SECRET` long and secret, and never expose `DATABASE_URL` to the browser. See [ATTACK_PLAYBOOK.md](./ATTACK_PLAYBOOK.md) for the full Vercel setup, monitoring, and incident checklist.

## Deploy to Vercel

1. Push the project to a Git provider and import it into Vercel as a Next.js project.
2. Add the production values from `.env.example` in Vercel's environment settings. Use the
   production Neon branch's pooled `DATABASE_URL` and Managed Auth base URL.
3. Add the production origin and any preview origins to Neon Auth's trusted domains. Example:

   ```bash
   neon neon-auth domain add https://your-app.vercel.app
   ```

4. Apply migrations against the intended production branch:

   ```bash
   npx drizzle-kit migrate
   ```

5. Deploy, create/sign into the owner account, add team members, create a product, generate a test
   key, and validate it from an app or with curl.

Never run a migration against the wrong branch. Keep `LICENSE_KEY_ENCRYPTION_SECRET` (or the legacy
`KEY_ENCRYPTION_SECRET` fallback) stable: changing it without re-encrypting existing keys makes stored
key copies impossible to reveal, although hash-based validation still works, and prevents existing
TOTP 2FA records from being decrypted. Application HMAC/AES-GCM credentials are derived separately
from `APPLICATION_API_SECRET` (falling back to `KEY_ENCRYPTION_SECRET`), so rotating application
secrets does not require re-encrypting stored license keys or 2FA secrets when that variable is set.

## Troubleshooting

- **Invited user cannot access the panel:** verify the invitation email exactly matches the account
  email, the account has completed email verification, and the reseller is active.
- **Database schema error:** apply pending Drizzle migrations to the intended Neon branch, then
  retry sign-in.
- **Auth reports an invalid domain:** add the exact app origin, including `https://`, to Neon Auth
  trusted domains.
- **Reseller cannot sign in:** verify an active reseller record exists for the exact email and the
  user has completed sign-up.
- **Reseller has insufficient credits:** the owner can adjust the balance; the selected application
  license option's fixed credit price is charged per key.
- **Key cannot be revealed after rotating encryption secret:** restore the previous
  `LICENSE_KEY_ENCRYPTION_SECRET` (or legacy `KEY_ENCRYPTION_SECRET`); do not rotate it casually.
  Keep `APPLICATION_API_SECRET` separate so rotating app API credentials does not affect stored keys.
- **2FA code is rejected:** make sure the device clock is correct and the same 30-second window is used; enter a fresh 6-digit code.
