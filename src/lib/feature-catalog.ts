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
        title: "Email-verified accounts",
        body: "Invited emails join a workspace; uninvited signups get an isolated owner workspace.",
      },
      {
        title: "Role-scoped dashboards",
        body: "Owner, admin, and reseller roles with separate analytics; resellers only see the keys they issued.",
      },
      {
        title: "Session & 2FA enforcement",
        body: "One active panel session per account, plus TOTP 2FA with recovery codes for sensitive operations.",
      },
    ],
  },
  {
    icon: KeyRound,
    title: "Key creation",
    features: [
      {
        title: "Bulk & custom keys",
        body: "Generate up to 500 keys per batch or supply custom keys with optional prefixes and notes.",
      },
      {
        title: "Per-app license options",
        body: "Define duration and credit tiers per application, from 1 day to lifetime; expiry starts on first activation.",
      },
      {
        title: "Protected atomic issuance",
        body: "SHA-256 hashes plus AES-256-GCM recovery copies; billing and key issuance commit in one transaction.",
      },
    ],
  },
  {
    icon: SlidersHorizontal,
    title: "License management",
    features: [
      {
        title: "Per-key controls",
        body: "Reveal, extend, change duration, reset devices, enable, disable, revoke, or delete keys.",
      },
      {
        title: "Owner bulk actions",
        body: "Extend, reset, or delete all keys in one 2FA-gated operation.",
      },
      {
        title: "Device history & filters",
        body: "Paginated HWID history, IP tracking, and filtering by key, owner, app, status, or expiry.",
      },
    ],
  },
  {
    icon: Wallet,
    title: "Resellers and credits",
    features: [
      {
        title: "Reseller workspaces",
        body: "Invite partners to issue keys inside your workspace using their own credit balance.",
      },
      {
        title: "Credit & ledger controls",
        body: "Owners fund and adjust balances; admins cannot mint credits; every movement is ledgered.",
      },
      {
        title: "Referral attribution",
        body: "Invitations track who brought whom, with issuer analytics and reseller leaderboards.",
      },
    ],
  },
  {
    icon: Shield,
    title: "Security and operations",
    features: [
      {
        title: "DDoS & abuse protection",
        body: "Edge rate limits, per-IP and per-key throttling, body caps, and optional Redis for distributed limits.",
      },
      {
        title: "Hardened responses",
        body: "Nonce-based CSP, strict security headers, input sanitization, and safe error messages.",
      },
      {
        title: "2FA gates & audit trail",
        body: "Destructive actions require TOTP; reveals, resets, and balance changes stay logged for 30 days.",
      },
    ],
  },
  {
    icon: Code2,
    title: "Applications and API",
    features: [
      {
        title: "Per-app endpoints & rules",
        body: "Version gates, heartbeat intervals, maintenance/offline states, and remote config after validation.",
      },
      {
        title: "Protected public API",
        body: "HMAC-SHA256 on every request, optional AES-256-GCM envelopes, replay-safe nonces, and per-app quotas.",
      },
      {
        title: "SDK generator & tester",
        body: "Download C++, Java, cURL, or GameGuardian Lua clients and test keys live from the console.",
      },
    ],
  },
] as const;
