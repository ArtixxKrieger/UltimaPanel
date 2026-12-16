export const CONTRIBUTOR_MANAGER_EMAIL = "shyttyplays@gmail.com";

export const CONTRIBUTOR_ROLES = [
  "Tester",
  "Beta Tester",
  "Developer",
  "Bug Hunter",
  "Security Researcher",
  "UI/UX Designer",
  "Graphic Designer",
  "Community Manager",
  "Support",
  "Documentation",
  "Finance",
  "Translator",
  "Contributor",
] as const;

export type ContributorRole = (typeof CONTRIBUTOR_ROLES)[number];

export type ContributorProfile = {
  handle: string;
  name: string;
  bio: string;
  avatarUrl: string | null;
};

export type ContributorPreviewResult = {
  ok: boolean;
  message?: string;
  profile?: ContributorProfile;
};

export function canManageContributors(role: string | null | undefined, email: string | null | undefined): boolean {
  return role === "owner" && email?.trim().toLowerCase() === CONTRIBUTOR_MANAGER_EMAIL;
}

export function normalizeTelegramHandle(value: unknown): string | null {
  const input = String(value ?? "").trim();
  if (!input) return null;

  let handle = input;
  const linkMatch = /^https?:\/\/(?:www\.)?(?:t\.me|telegram\.me)\/([^/?#]+)\/?$/i.exec(input);
  if (linkMatch) {
    handle = linkMatch[1];
  } else if (/^https?:\/\//i.test(input)) {
    return null;
  }

  handle = handle.replace(/^@/, "").trim();
  return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(handle) ? handle : null;
}

export function isAllowedAvatarUrl(value: string | null | undefined): value is string {
  if (!value || value.length > 2048) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    return (
      host === "t.me" ||
      host.endsWith(".t.me") ||
      host.endsWith(".telesco.pe") ||
      host.endsWith(".telegram-cdn.org")
    );
  } catch {
    return false;
  }
}
