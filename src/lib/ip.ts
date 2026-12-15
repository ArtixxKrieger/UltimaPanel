import { isIP } from "node:net";

/** Normalize a trusted-proxy IP header value; returns null for non-IP input. */
export function normalizeIpAddress(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim().replace(/[\u0000-\u001F\u007F]/g, "");
  if (!value || value === "unknown" || value.length > 64) return null;
  const family = isIP(value);
  if (family === 0) return null;
  if (family === 4) return value;
  try {
    const canonical = new URL(`http://[${value}]`).hostname.slice(1, -1).toLowerCase();
    const mappedIpv4 = canonical.match(/^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/);
    if (mappedIpv4) {
      const high = Number.parseInt(mappedIpv4[1], 16);
      const low = Number.parseInt(mappedIpv4[2], 16);
      return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
    }
    return canonical;
  } catch {
    return null;
  }
}
