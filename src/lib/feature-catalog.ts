import {
  Code2,
  KeyRound,
  Shield,
  SlidersHorizontal,
  UsersRound,
  Wallet,
} from "lucide-react";

export const panelFeatureGroups = [
  {
    icon: UsersRound,
    title: "Accounts and access",
    features: [
      {
        title: "Email sign-up and verification",
        body: "New accounts must verify their email before accessing the panel. Invited emails join the inviting workspace; uninvited signups create an isolated owner workspace.",
      },
      {
        title: "Single-device login",
        body: "Each account has one active panel session. Signing in on another device replaces the previous session.",
      },
      {
        title: "Owner, admin, and reseller roles",
        body: "Role-specific dashboards and permissions. Resellers manage only the keys they issued and have no API access.",
      },
      {
        title: "Role-specific analytics",
        body: "Owner, admin, and reseller analytics pages with keys, validations, devices, application performance, credit usage, issuer performance, and reseller leaderboards scoped to each role.",
      },
      {
        title: "Password and profile controls",
        body: "Change your password (revokes other sessions) and use the email-code password reset flow. Account username and email are managed by the panel identity and stay read-only.",
      },
      {
        title: "Two-factor authentication",
        body: "QR-code TOTP setup with replay protection, one-time recovery codes, and mandatory 2FA for major/destructive actions.",
      },
      {
        title: "Team access removal",
        body: "Owners remove admins; admins and owners can disable or remove resellers. Ledger history is preserved when access is removed.",
      },
    ],
  },
  {
    icon: KeyRound,
    title: "Key creation",
    features: [
      {
        title: "Random and custom keys",
        body: "Generate 1–500 random keys per batch or supply unique custom key strings, optional prefix, notes, and 12–72 character validation.",
      },
      {
        title: "Time-based application pricing",
        body: "Set a credit rate per hour or per day for each application. Cost = rate × key duration; owners are unlimited, admins and resellers pay from credits.",
      },
      {
        title: "Flexible duration",
        body: "Create keys with any duration from 1 day up to 100 years, or lifetime keys. Expiry starts on first activation.",
      },
      {
        title: "Device limits",
        body: "Every key supports 1–10,000 unique devices with per-HWID binding and rejection beyond the configured limit.",
      },
      {
        title: "Protected key storage",
        body: "Validation uses SHA-256 hashes while an AES-256-GCM encrypted copy enables audited reveal. Plaintext is shown once at generation.",
      },
      {
        title: "Atomic billing",
        body: "Credit debit, ledger entry, and key issuance happen in one database transaction so a failure cannot charge without issuing keys.",
      },
    ],
  },
  {
    icon: SlidersHorizontal,
    title: "License management",
    features: [
      {
        title: "Single-key controls",
        body: "Reveal, extend, change duration, reset device bindings, enable, disable, revoke, or delete individual keys.",
      },
      {
        title: "Owner bulk actions",
        body: "Extend every active key, reset all device bindings, or delete all keys. Bulk and destructive actions are 2FA-gated.",
      },
      {
        title: "Device activation history",
        body: "Paginated per-key HWID history with active/inactive state, first/last seen times, and IP addresses for owners and admins.",
      },
      {
        title: "Powerful search and filters",
        body: "Filter keys by key preview, owner email, HWID, IP, note, application, status, unactivated, or expired.",
      },
      {
        title: "Pricing safeguards",
        body: "Paid duration changes are owner-only so admins and resellers cannot extend cheap keys for free. Admins cannot lower an application's effective daily rate.",
      },
      {
        title: "Blacklist controls",
        body: "Block exact IP addresses or HWIDs temporarily or permanently. Enforcement applies across all applications in the workspace.",
      },
    ],
  },
  {
    icon: Wallet,
    title: "Resellers and credits",
    features: [
      {
        title: "Reseller accounts",
        body: "Invite resellers by email, enable or disable access, and let them generate keys inside your workspace using their own credit balance.",
      },
      {
        title: "Owner-managed credits",
        body: "Owners assign starting credits and adjust admin or reseller balances. Admins can create resellers with zero credits but cannot mint credits.",
      },
      {
        title: "Admin accounts",
        body: "Owners add admins with starting credits and can adjust balances. Admins manage applications, licenses, pricing within safeguards, and reseller access.",
      },
      {
        title: "Credit enforcement",
        body: "Key generation is blocked when a reseller or admin lacks enough credits. Lifetime keys are blocked for non-owners on paid applications.",
      },
      {
        title: "Ledger history",
        body: "Every top-up, adjustment, and key-generation debit is recorded in role-specific ledgers with balance-after snapshots.",
      },
      {
        title: "Referral tracking",
        body: "Admin and reseller invitations record who invited them. Team analytics count owner-attributed and admin-attributed referrals; rewards stay manual.",
      },
    ],
  },
  {
    icon: Shield,
    title: "Security and operations",
    features: [
      {
        title: "Email verification and password reset",
        body: "Panel access requires a verified email. Email-code verification and password reset flows are built in.",
      },
      {
        title: "2FA-gated destructive actions",
        body: "Deleting all keys, resetting all devices, large key batches, long bulk extensions, deleting applications, and removing team members require 2FA.",
      },
      {
        title: "DDoS and abuse protection",
        body: "Edge rate limiting, per-IP and per-key API throttling, real request-body byte caps, origin checks, and optional Upstash Redis for distributed limits.",
      },
      {
        title: "Hardened web responses",
        body: "Nonce-based CSP with strict-dynamic, security headers, XSS/control-character sanitization, safe error messages, and protected auth routes.",
      },
      {
        title: "Audit trail",
        body: "Owner-only paginated log of admin actions, key reveals, device resets, balance changes, validation failures, and configuration updates, retained for 30 days.",
      },
      {
        title: "Custom panel branding",
        body: "Owners can change the panel name and accent color, updating buttons, navigation, charts, focus rings, and highlight accents across the admin and reseller panel.",
      },
      {
        title: "Installable PWA",
        body: "Install Ultima Panel as an app on Android, iOS, Linux, and Windows. Includes manifest icons, install prompt, fast loading skeleton, and a safe offline fallback page that never caches license data.",
      },
    ],
  },
  {
    icon: Code2,
    title: "Applications and API",
    features: [
      {
        title: "Application management",
        body: "Create multiple applications with names, descriptions, API slugs, default durations, and enable/disable controls.",
      },
      {
        title: "Service status controls",
        body: "Set applications online, in maintenance, or offline with a custom maintenance message, force-update URL, and current/minimum version gates.",
      },
      {
        title: "Version and heartbeat rules",
        body: "Require minimum app versions, configure heartbeat interval, and deliver per-application remote configuration after validation.",
      },
      {
        title: "Public license API",
        body: "Validate and heartbeat endpoints per workspace and per application, plus legacy Kuro-compatible `/connect`; responses cover expiry, revocation, version, device, and blacklist states.",
      },
      {
        title: "API request protection",
        body: "Optional HMAC-SHA256 signatures, AES-256-GCM encrypted requests/responses, replay-safe nonces, and app-derived credentials separated from key encryption secrets. GameGuardian Lua supports HMAC but not AES-GCM.",
      },
      {
        title: "SDK generator and live tester",
        body: "Generate downloadable C++ (ImGui/Android), cURL, and GameGuardian Lua clients for each application, with a live API tester to validate test keys.",
      },
    ],
  },
] as const;
