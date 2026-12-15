const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const ALL_CONTROL_CHARS = /[\u0000-\u001F\u007F]/g;

/** Strip control characters and normalize whitespace for single-line stored text. */
export function cleanText(value: unknown, maxLength = 500): string {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(ALL_CONTROL_CHARS, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

/** Strip control characters while preserving intentional line breaks. */
export function cleanMultiline(value: unknown, maxLength = 10_000): string {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/\r\n?/g, "\n")
    .replace(CONTROL_CHARS, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, maxLength);
}

export function hasControlChars(value: string): boolean {
  return CONTROL_CHARS.test(value);
}

export function isSafeHttpUrl(value: string): boolean {
  if (!value || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

export function isSafeUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/** Recursively remove control characters from JSON strings while preserving structure/types. */
export function sanitizeJsonStrings(value: unknown, depth = 0): unknown {
  if (depth > 12) return null;
  if (typeof value === "string") {
    return value.replace(CONTROL_CHARS, "").slice(0, 16_384);
  }
  if (Array.isArray(value)) {
    return value.slice(0, 1000).map((entry) => sanitizeJsonStrings(entry, depth + 1));
  }
  if (value && typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value).slice(0, 500)) {
      const safeKey = cleanText(key, 200);
      if (!safeKey || safeKey === "__proto__" || safeKey === "constructor" || safeKey === "prototype") continue;
      output[safeKey] = sanitizeJsonStrings(entry, depth + 1);
    }
    return output;
  }
  return value;
}
