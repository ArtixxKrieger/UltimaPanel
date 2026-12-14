# Ultima Panel

An admin-only product and license control panel built with Next.js, React, TypeScript, Neon
Postgres, and Neon Managed Auth. The panel supports Owner, Admin, and Reseller accounts. There is
no customer login or customer dashboard: customer apps validate license keys through the HTTP API.

## Features

- Owner/admin/reseller access with email-based account invitations and one active panel session per account.
- Separate owner workspaces with isolated products, licenses, settings, audit history, and project-specific validation URLs.
- Product and reseller management, balances, and per-product reseller key pricing.
- Random or custom key generation, bulk CSV export, reveal-on-demand, and encrypted key recovery.
- Single-key and owner-only bulk reset, extend, edit-duration, delete, revoke, and enable/disable actions.
- Owner/admin referral attribution for invited admins and resellers; manual reseller credit rewards.
- Configurable panel name, 30-day audit-log retention, optional Discord notifications, HWID binding, and expiry on activation.
- Workspace-wide IP and device-HWID blacklist with temporary or permanent blocks.
- Public license validation API; resellers use the panel and have no API access.

## Setup and owner guide

See the complete [Owner Guide](./docs/OWNER_GUIDE.md) for Neon setup, environment variables,
first-owner claim, team invitations, Vercel deployment, role permissions, key operations, API
examples, and JavaScript/C# / Python / C++ app integration.

Quick start after setting `.env.local`:

```bash
npm install
npx drizzle-kit migrate
npm run dev
```

Set the environment using [.env.example](./.env.example). Keep database credentials and key
encryption secrets on the server; never bundle them into a client app.

## Validation API

Each workspace has its own public project identifier. The workspace-wide endpoint accepts an
optional product constraint:

```http
POST /api/v1/projects/{projectId}/validate
content-type: application/json

{ "key": "YOUR-GENERATED-LICENSE-KEY", "hwid": "stable-install-id", "product": "optional-product-slug" }
```

Successful checks return `valid: true` and `code: "valid"`. Failure codes include `invalid_key`,
`expired`, `disabled`, `revoked`, `product_disabled`, `product_mismatch`, `hwid_required`, and
`hwid_mismatch`, `blocked_ip`, and `blocked_hwid`. When supplied, `product` must match the key's
product slug. Replace the key placeholder with the exact key from the panel; the API accepts custom
prefixes and does not require `ULTA`.
The SDK generator uses product-scoped URLs so changing its product selection changes the endpoint:
`POST /api/v1/projects/{projectId}/products/{productSlug}/validate` and, for legacy compatibility,
`POST /api/v1/projects/{projectId}/products/{productSlug}/connect`. These routes enforce the product
in the URL on the server. The Kuro MD5 token and embedded client secret are compatibility-only and
not secure against reverse engineering. The old `POST /api/v1/projects/{projectId}/connect` route
remains available for existing clients.
The old `POST /api/v1/validate` route is restricted to the migrated default workspace.

## Reseller credits

Resellers generate keys in the panel. The selected product's credit price is charged per generated
key; generating without a product costs one credit. Extending a key or changing its duration also
deducts that license's recorded sale price once per action, and is rejected if the reseller has
insufficient credits. Device resets, status changes, revoking, and deleting do not cost credits.
Admins can adjust reseller balances; each charge and adjustment is recorded in the ledger.

## Development checks

```bash
npm run dev
npm run lint
npx tsc --noEmit
npm run build
npx drizzle-kit generate
```

Keys are SHA-256 hashed for lookups and encrypted with AES-256-GCM for authorized reveal. Expiry
starts on first successful activation; `durationDays: 0` means lifetime. Audit records are immutable
in the app and automatically pruned after 30 days by a daily Vercel Cron job; configure `CRON_SECRET`
in the Vercel project for the cleanup endpoint to authenticate.
