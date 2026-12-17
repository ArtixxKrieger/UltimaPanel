import { isIP } from "node:net";

export function ipFromHeaders(headers: Headers): string | null {
  const onVercel = process.env.VERCEL === "1" || Boolean(process.env.VERCEL_ENV);
  const trustCustomProxy = process.env.TRUST_PROXY_IP_HEADERS === "true";
  let raw: string | null = null;
  if (onVercel) {
    raw = headers.get("x-vercel-forwarded-for");
  } else if (trustCustomProxy) {
    raw = headers.get("x-vercel-forwarded-for") ?? headers.get("x-forwarded-for") ?? headers.get("x-real-ip");
  }
  if (!raw) return null;
  const first = raw.split(",")[0]?.replace(/[\u0000-\u001F\u007F]/g, "").trim();
  return normalizeIpAddress(first);
}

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
