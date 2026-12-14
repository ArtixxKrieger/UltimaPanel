# Ultima Panel Owner Guide

This guide covers setup, team access, key management, deployment, and connecting desktop or web
apps to the license API.

## What this panel is

Ultima Panel is an **internal control panel** for the owner, admins, and resellers who issue and
manage product licenses. There is no customer account or customer dashboard. Your customers receive
a license key; your app validates that key through the public validation endpoint.

The panel is built with Next.js, React, TypeScript, Neon Postgres, and Neon Managed Auth. The app
server talks to the database. Client apps must never connect to Neon Postgres directly or contain
`DATABASE_URL`, `KEY_ENCRYPTION_SECRET`, or auth server secrets.

## Roles

| Role | Access |
| --- | --- |
| Owner | Full access, adds admins, manages team, products, key batches, panel name, settings, and all reseller balances. Owner-only bulk key operations. |
| Admin | Manages products and prices, all licenses (including key reveal), reseller accounts, and balances. Admins cannot manage admins, change panel settings, run bulk license operations, or view the audit log. |
| Reseller | Works inside the inviting owner's workspace to generate, reveal, and manage only their own keys. Resellers have no API access and cannot see other resellers' data. |

Each new, uninvited signup creates an isolated owner workspace. If an owner or admin has invited
that email as an admin or reseller, signing in with that exact email joins the inviting owner's
workspace instead. An account can belong to one panel workspace; a reseller cannot use another
owner's products or keys.
Invitations are recorded in the panel but are not emailed automatically; share the sign-in URL and
email address with the person yourself.

The app enforces one active panel session per account. Signing in on another device replaces the
previous panel session; the old session can no longer use protected panel routes or actions.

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
| `KEY_ENCRYPTION_SECRET` | Independent random secret used to encrypt recoverable license keys. |
| `CRON_SECRET` | Header-safe random secret used to authenticate Vercel's daily audit-log cleanup request. |
| `NEXT_PUBLIC_APP_URL` | Local or deployed app origin, without a trailing slash. |
| `ADMIN_EMAILS` | Optional comma-separated owner email allowlist for recovery/bootstrap. |
| `DISCORD_WEBHOOK_URL` | Optional fallback Discord webhook. |

Generate the secrets separately:

```bash
openssl rand -base64 32
openssl rand -base64 32
openssl rand -hex 32
```

Use the third value as `CRON_SECRET` in Vercel's Production environment variables. Redeploy after
adding it so the daily `/api/cron/prune-audit-logs` job can authenticate. The job removes audit-log
records older than 30 days; cleanup runs daily at 03:15 UTC. Do not commit `.env.local` or copy server
secrets into a client app.

### 3. Apply the database schema

```bash
npx drizzle-kit migrate
npm run dev
```

When upgrading an existing deployment, apply pending migrations against the same Neon branch before
using the updated app. The workspace migration (`0003_purple_shatterstar`) creates the default
workspace and backfills existing admins, products, licenses, settings, audit entries, resellers,
transactions, and webhook records into it. Existing license and reseller data is preserved.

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

- **Owner:** open **Team → Add an admin**, enter their email, then tell them to sign up or sign in
  using that exact email.
- **Admin or owner:** open **Resellers → New reseller**, enter the reseller's name, email, and
  starting credits.
- **Reseller:** signs up or signs in with the email on the reseller record. They land in their
  inviting owner's workspace and can use their balance to issue and manage only their own keys.
  Reseller access is tied to the exact invited email.

Removing a panel member removes their panel role/access. It does not delete the identity from Neon
Auth; that identity can no longer access the panel unless invited again.

## Managing keys and products

1. Add a product under **Products**. Set its default duration, HWID policy, and key price in
   credits. A price of `0` means reseller generation is free for that product.
2. Open **Licenses → Generate keys**.
3. Select a product, quantity, duration, and optional note/prefix.
4. To use your own key strings, enter one custom key per line instead of leaving the custom-key
   field blank. Custom keys must contain 12–72 uppercase letters, digits, or hyphens and be unique.
5. Copy or download the result immediately. Plaintext is only returned at generation time.

Each license has controls to reveal its key, enable/disable/revoke it, reset its device, extend it,
change its duration (including lifetime), or delete it. Revealing a key is audited. Resellers can
use these controls only on keys they issued.
The **License actions** dialog can copy the last known HWID (including the most recent prior
activation if the binding was reset) and, for owners/admins, the IP from the last successful
validation. Keys without a device lock can still show their last successful-validation IP.

Owners can use the bulk controls on the Licenses page:

- **Extend all** extends active, non-lifetime licenses by the selected number of hours or days.
  Extensions on unactivated keys are included when their expiry starts on first validation.
- **Reset all devices** clears every bound HWID so each key binds on its next valid check.
- **Delete all keys** permanently removes all license rows and activation history.

These are owner-only operations and require confirmation. Review the impact before proceeding.

Reseller credit balances are managed in **Resellers**. The selected product's price is charged per
issued key. A product price of `0` is free; generating a key without a product costs one credit.
Each license stores the price originally charged. Reseller extensions and duration changes deduct
that stored price once per action and fail if the balance is too low. Device resets, enable/disable,
revoke, and delete actions are free. Charges and manual balance adjustments are recorded in the
reseller transaction ledger.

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

This feature requires the `0004_add_blacklist` database migration. Apply pending migrations using
the direct `DATABASE_URL_UNPOOLED` connection before deploying the updated app:

```bash
npx drizzle-kit migrate
```

## Owner and admin referrals

New admin and reseller accounts record the panel member who added them. The Team page shows
owner-attributed and admin-attributed referrals. Reseller rewards are manual: adjust a reseller's
balance in the Resellers page and add a reason. The app does not make cash payouts or calculate a
commission percentage.

## Connecting an app to licensing

The panel login is for staff only. A customer's app does **not** sign in to the panel and must not
use Neon Auth or the database credentials. It sends a license key and a stable per-install device
identifier to the validation endpoint:

```http
POST https://YOUR-APP-DOMAIN/api/v1/projects/YOUR-PROJECT-ID/validate
content-type: application/json

{"key":"YOUR-GENERATED-LICENSE-KEY","hwid":"your-stable-device-id"}
```

Successful response:

```json
{
  "valid": true,
  "code": "valid",
  "message": "License valid.",
  "license": {
    "preview": "CUSTOM-ABCDE…FGHIJ",
    "product": "Pro Suite",
    "planDays": 30,
    "expiresAt": "2027-01-13T07:53:22.563Z",
    "hwidLocked": true
  }
}
```

Copy the exact endpoint shown in **Settings → Your validation endpoint** or generate client code on
**SDK & API**. Choose an active product and SDK type; the generated endpoint changes with the product
and is scoped to it on the server. A key generated for another product will fail validation before
activation or device binding. The general workspace endpoint above remains available for integrations
that send a product slug in the JSON body. The key prefix is not fixed: replace the example placeholder
with the exact key generated in the panel. The `YOUR-PROJECT-ID` value is a public workspace identifier,
not a secret or an authorization token.
Validation queries are still scoped to the matching workspace. The legacy `/api/v1/validate`
endpoint remains available only for data in the migrated default workspace.
For a client app, store the full URL as `NEXT_PUBLIC_LICENSE_API` (or your app's equivalent) and
send requests directly to it; do not append another `/api/v1/validate` path.

Invalid, expired, disabled, revoked, product-disabled, missing-HWID, and HWID-mismatch responses
have `valid: false` and a machine-readable `code`. Treat every response other than
`{ "valid": true, "code": "valid" }` as a failed check. The endpoint is rate-limited to 60
requests/minute per IP and 20/minute per key.

### Kuro-compatible legacy clients

The SDK page can generate a legacy-compatible C++/ImGui request for:

```http
POST https://YOUR-APP-DOMAIN/api/v1/projects/YOUR-PROJECT-ID/products/YOUR-PRODUCT-SLUG/connect
content-type: application/x-www-form-urlencoded

game=YOUR_PRODUCT_SLUG&user_key=YOUR_LICENSE_KEY&serial=YOUR_STABLE_DEVICE_ID
```

`game` must match the product slug in the URL (uppercase in the generated example). The response
contains `status` and `data.token`, using the legacy MD5 formula. This route validates the key against
the selected workspace and product, applies the normal HWID/expiry checks, and is rate-limited.

This mode exists only for compatibility: MD5 is not a modern signature, and its generated shared
secret is embedded in the client binary and can be extracted. Use the HTTPS/JSON API for new apps.
The compatibility secret is derived from `KEY_ENCRYPTION_SECRET`; keep that server secret stable or
previously generated Kuro clients will stop verifying responses. The HMAC/RSA session-auth and
heartbeat routes from the supplied sample are not implemented.

### JavaScript / TypeScript

```ts
type Validation = { valid: boolean; code: string; message: string };

export async function validateLicense(key: string, hwid: string): Promise<Validation> {
  const response = await fetch(process.env.NEXT_PUBLIC_LICENSE_API!, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key, hwid }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`License service returned HTTP ${response.status}`);
  return response.json() as Promise<Validation>;
}
```

### C# (.NET)

```csharp
using System.Net.Http.Json;

using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(8) };
var response = await http.PostAsJsonAsync(
    "https://YOUR-APP-DOMAIN/api/v1/projects/YOUR-PROJECT-ID/validate",
    new { key = licenseKey, hwid = stableInstallId });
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
    "https://YOUR-APP-DOMAIN/api/v1/projects/YOUR-PROJECT-ID/validate",
    json={"key": license_key, "hwid": stable_install_id},
    timeout=8,
)
response.raise_for_status()
result = response.json()
if result.get("valid") is not True or result.get("code") != "valid":
    raise RuntimeError(f"License check failed: {result.get('code', 'unknown')}")
```

### C++ with libcurl

```cpp
#include <curl/curl.h>
#include <string>

const std::string body =
    R"({"key":"YOUR-LICENSE-KEY","hwid":"YOUR-STABLE-INSTALL-ID"})";
CURL* curl = curl_easy_init();
if (!curl) throw std::runtime_error("Could not initialize libcurl");

struct curl_slist* headers = nullptr;
headers = curl_slist_append(headers, "content-type: application/json");
curl_easy_setopt(curl, CURLOPT_URL, "https://YOUR-APP-DOMAIN/api/v1/projects/YOUR-PROJECT-ID/validate");
curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);
curl_easy_setopt(curl, CURLOPT_POSTFIELDS, body.c_str());
curl_easy_setopt(curl, CURLOPT_TIMEOUT, 8L);
CURLcode code = curl_easy_perform(curl);
long status = 0;
curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &status);
curl_slist_free_all(headers);
curl_easy_cleanup(curl);
if (code != CURLE_OK || status < 200 || status >= 300)
    throw std::runtime_error("License service request failed");
// Parse the JSON response with your JSON library; require valid == true and code == "valid".
```

In production code, use a JSON serializer instead of assembling JSON manually, parse the response
body, and show a useful offline/service error when the request times out.

### Device ID guidance

Create a random installation identifier on first run, store it in the app's local settings, and
send that same value on each validation. If you derive an identifier, hash it before sending. Avoid
raw hardware serial numbers: they are sensitive, can be unavailable, and can change. A client-side
identifier is not a cryptographic proof of a physical device; a modified client can spoof it.

### Security boundary

The validation endpoint is public by design. Do not embed a private API token in a desktop/mobile
client: an attacker can extract it. Do not connect a client directly to Neon. A local check can be
patched by a determined user, so keep valuable operations or data server-side if you need stronger
enforcement. The panel validates a license and binds an HWID; it does not protect your application
from reverse engineering by itself.

### Test with curl

```bash
curl -sS -X POST "https://YOUR-APP-DOMAIN/api/v1/projects/YOUR-PROJECT-ID/validate" \
  -H "content-type: application/json" \
  -d '{"key":"PASTE-A-KEY-HERE","hwid":"test-install-001"}'
```

Use a real test key from the panel. The first valid check binds the key to the supplied HWID when
that product has device locking enabled. A different HWID should receive `hwid_mismatch`.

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

Never run a migration against the wrong branch. Keep `KEY_ENCRYPTION_SECRET` stable: changing it
without re-encrypting existing keys makes stored key copies impossible to reveal, although hash-based
validation still works.

## Troubleshooting

- **Invited user cannot access the panel:** verify the invitation email exactly matches the account
  email and that the reseller is active.
- **Workspace migration error:** apply pending Drizzle migrations to the intended Neon branch, then
  retry sign-in.
- **Auth reports an invalid domain:** add the exact app origin, including `https://`, to Neon Auth
  trusted domains.
- **Reseller cannot sign in:** verify an active reseller record exists for the exact email and the
  user has completed sign-up.
- **Reseller has insufficient credits:** an admin can adjust balance; the selected product's key
  price is charged per key.
- **Key cannot be revealed after rotating encryption secret:** restore the previous
  `KEY_ENCRYPTION_SECRET`; do not rotate it casually.
