# Ultima Panel — DDoS / Public API Attack Playbook

This document covers the application-level protections and the Vercel-side controls for a
distributed flood against the website, admin panel, auth routes, or public license API.

## What the app now does

- **HMAC is mandatory for API v1 application endpoints** (`requireHmac` is always true). Unsigned
  legacy `/api/v1/validate` and
  `/api/v1/projects/{projectId}/validate` endpoints return `410 hmac_required`. Use
  `/api/v1/projects/{projectId}/applications/{applicationSlug}/validate` and the generated SDK.
- **Per-application quota**: each application has `apiQuotaPerMinute` (default 1200, range
  60–100000). It applies to API v1 validate/heartbeat and legacy `/connect`, before license lookup.
- **Fast rate limiting**: public API, auth proxy, and legacy `/connect` use in-memory/Redis
  limiting (`fastRateLimit`), not Postgres. Only low-volume security-sensitive admin/2FA actions
  use the durable Postgres fallback.
- **Rejected-validation audit sampling**: invalid/rejected validations are deduped per
  workspace/code/IP/HWID/key for 60 seconds and capped per serverless instance
  (`AUDIT_REJECTION_LIMIT`, default 300/min), preventing audit-log write amplification.
- **Config/negative caches**: workspace public IDs and product configs are cached with short TTLs;
  product settings changes invalidate the product config tag. Config cache is in
  `src/lib/public-api-config.ts`.
- **Global public API load-shedding switch**: owner can pause public API traffic in
  **Settings → Public API load shedding** (`public_api_mode` in `app_settings`, cached for 15s).
  Shed responses are fast `503 api_load_shedding` with `Retry-After`, and admin/login remain
  available. `PUBLIC_API_MODE=shed` is an environment override.
- **Per-instance burst breaker**: `PUBLIC_API_BREAKER_PER_10S` (default 800) sheds requests in a
  single serverless instance when exceeded. It is a cheap last-resort guard, not a global counter;
  use Vercel WAF rate limits for the edge layer.
- **Memory nonce fallback**: signed requests use Redis for distributed nonce replay protection when
  configured; otherwise a bounded in-memory cache is used instead of writing to Postgres on every
  request. Configure Upstash if you need replay protection across all serverless instances.
- **Health endpoint**: `GET /api/health` now reports `apiMode` (`normal` or `shed`) in addition to
  DB status.

## Vercel Firewall setup (no extra provider required)

Vercel currently provides automatic DDoS mitigation, WAF custom rules, WAF rate limiting, and
Attack Mode on all plans (verify the current plan/pricing in the dashboard). Configure in the
project's **Firewall** section:

1. **Protect browser/admin routes**
   - Path starts with `/admin` OR `/auth` → **Challenge**.
   - Do not challenge `/api/...` routes used by non-browser SDK clients.
2. **Protect auth mutations**
   - Path starts with `/api/auth/` → **Rate Limit** (e.g. 20–30 requests / 60s per IP) → `429`.
   - Test with **Log** action first if legitimate users share a NAT.
3. **Protect public license API**
   - Path starts with `/api/v1/` → **Rate Limit** (start at 120–300 requests / 60s per IP) →
     `429` (or `Log` while tuning).
   - Note: Vercel rate-limit counters are per-region; per-IP limits do not stop a distributed
     botnet alone. The in-app per-application quota and load-shedding switch are the second layer.
4. **Block obvious junk paths at the edge**
   - `/.env`, `/.git`, `/wp-admin`, `*.php`, `*.sql`, etc. → **Deny**.
5. **Attack Mode (emergency only)**
   - Vercel Attack Mode challenges all browser traffic and is enabled for 1/6/24 hours.
   - Standalone API clients (C++ SDK) cannot solve browser challenges and may be
     blocked. If API availability matters, prefer custom rules for `/api/v1/*` and the owner load
     shedding switch; enable Attack Mode only when you accept temporarily pausing API clients.
6. **Spend/usage controls** (Pro plan where available)
   - Configure Spend Management alerts/pause so an attack cannot create an unbounded bill.
   - DDoS-mitigated/blocked traffic does not count toward usage; traffic that reaches functions does.

## Monitoring

Watch these during a launch or attack:

- **Vercel Firewall → Traffic / Firewall Alerts**: blocked/challenged requests, top paths, ASNs,
  IPs, JA3/JA4 fingerprints, request spikes.
- **Vercel Observability / Runtime Logs**: `429`, `503`, `api_load_shedding`, `rate_limited`,
  `[public-api] load shedding active`, and spikes on `/api/v1/*` or `/api/auth/*`.
- **`GET /api/health`**: `ok`/`db` plus `apiMode` (`normal`/`shed`).
- **Neon Console**: compute usage, active connections, storage growth, slow queries; the goal is to
  keep public traffic from monopolizing compute needed by `/admin`.
- **Audit log**: owner can review `license.validate.*` after the incident; remember rejected
  validation rows are sampled under load.

## Incident checklist

1. Open **Settings → Public API load shedding** and switch to **Load shedding** (or set
   `PUBLIC_API_MODE=shed` and redeploy if the DB/UI is unreachable).
2. In Vercel Firewall, confirm `/admin` and `/auth` are challenged and `/api/v1/*` / `/api/auth/*`
   rate limits are active. If needed tighten rules or add a temporary deny/challenge for the
   attacking ASN/JA4/UA pattern; avoid relying only on IP blocks.
3. Verify `/api/health` is reachable and `/admin` login still works.
4. Check Neon compute/connections; if one application is being targeted, lower its
   **API quota** in Applications and/or set it to maintenance/offline.
5. Disable **Allow legacy MD5 /connect** for any application that does not need old clients.
6. If a single application's SDK key may have leaked, use **Rotate Secrets** on that application card (owner-only, requires 2FA) and regenerate its clients. If `APPLICATION_API_SECRET` may have leaked, rotate the master secret (this breaks
   existing generated clients — regenerate/distribute SDKs) and re-enable traffic gradually.
7. Restore mode to **Normal** in small steps; watch 429/503 and Neon metrics.
8. After the incident: review audit/Vercel logs, prune old logs, confirm backup/usage, and record
   any WAF/quota changes.

## Capacity notes and later option

- Per-app quota formula: if all devices heartbeat every N seconds, requests/min ≈
  `active_devices × 60 / N`; leave headroom for retries. Example: 1200/min supports ~1200 devices
  at a 60s heartbeat.
- Upstash Redis is optional; configure it when you need distributed limits/nonce replay protection
  beyond Vercel WAF and per-instance memory.
- **Later architecture option (not deployed):** move public validation to Cloudflare Workers (or a
  dedicated lightweight service) using the `@neondatabase/serverless` HTTP driver, with the
  portable request-auth core (and Rust/WASM path) ported to the edge runtime. That keeps Vercel
  functions out of the public API blast radius if attacks become frequent and large. Revisit only
  after measuring sustained attack traffic; the current app + Vercel WAF path is the first line.
