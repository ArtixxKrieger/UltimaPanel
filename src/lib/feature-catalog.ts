import {
  Code2,
  KeyRound,
  Palette,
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
        title: "Team sign-in and registration",
        body: "Email verification is required first. Invited emails join the inviting workspace; uninvited signups create an isolated owner workspace.",
      },
      {
        title: "One active session",
        body: "Signing in on another device replaces the previous panel session.",
      },
      {
        title: "Owner, admin, and reseller roles",
        body: "Each role has restricted permissions; resellers manage only their own keys.",
      },
      {
        title: "Role-based dashboards",
        body: "Each account sees the tools and activity for its role.",
      },
      {
        title: "Profile and account security",
        body: "Panel members can update their display name, change their password, and enable TOTP two-factor authentication. Account email stays read-only.",
      },
      {
        title: "Team access removal",
        body: "Owners remove admins; admins and owners can delete reseller accounts.",
      },
    ],
  },
  {
    icon: KeyRound,
    title: "Key creation",
    features: [
      {
        title: "Random and custom keys",
        body: "Generate up to 500 random keys per batch or supply unique key strings.",
      },
      {
        title: "Application key pricing",
        body: "Set a per-key credit cost for an application. Admins and resellers pay when generating keys; owners are unlimited.",
      },
      {
        title: "Protected key storage",
        body: "Validation uses hashes; stored copies for authorized reveals are encrypted.",
      },
    ],
  },
  {
    icon: SlidersHorizontal,
    title: "License management",
    features: [
      {
        title: "Single-key controls",
        body: "Extend or change duration, reset active devices, enable, disable, revoke, or delete.",
      },
      {
        title: "Bulk actions",
        body: "Owners can extend active keys, reset all device bindings, or delete all keys.",
      },
      {
        title: "Device binding",
        body: "Each key allows a configurable number of unique devices. Validations beyond the limit are rejected.",
      },
      {
        title: "Expiry starts on activation",
        body: "Duration begins at first activation, not key generation.",
      },
    ],
  },
  {
    icon: Wallet,
    title: "Reseller operations",
    features: [
      {
        title: "Credit balances",
        body: "Owners set starting credits for admins and resellers and adjust balances; key generation debits the configured per-key price.",
      },
      {
        title: "Referral tracking",
        body: "Owner and admin invitations are attributed and counted in Team; payouts are not automatic.",
      },
    ],
  },
  {
    icon: Palette,
    title: "Owner controls",
    features: [
      {
        title: "Custom panel name",
        body: "Owners can change the name shown across the workspace.",
      },
      {
        title: "Audit trail",
        body: "Key reveals, device resets, license changes, balance activity, and validation failures are recorded.",
      },
    ],
  },
  {
    icon: Code2,
    title: "App integration",
    features: [
      {
        title: "License validation API",
        body: "Apps validate keys and device fingerprints through one rate-limited endpoint. Resellers get no separate API.",
      },
    ],
  },
] as const;
