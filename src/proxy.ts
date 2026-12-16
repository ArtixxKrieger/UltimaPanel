import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { edgeRateLimit } from "@/lib/edge-rate-limit";

const authMiddleware = auth.middleware({
  loginUrl: "/auth/sign-in",
  publicRoutes: ["/", "/auth", "/api/v1", "/api/health", "/api/cron/prune-audit-logs", "/offline", "/sw.js", "/manifest.webmanifest", "/icons", "/contributors", "/browserconfig.xml"],
});

const SECURITY_HEADERS: [string, string][] = [
  ["X-Frame-Options", "DENY"],
  ["X-Content-Type-Options", "nosniff"],
  ["Referrer-Policy", "strict-origin-when-cross-origin"],
  ["Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()"],
  ["X-DNS-Prefetch-Control", "off"],
];

const BLOCKED_PATH_PATTERNS = [
  /\/\.env(?:\.|$)/i,
  /\/\.git(?:\/|$)/i,
  /\/(?:wp-admin|wp-login|wp-content|wp-includes|phpmyadmin|xmlrpc)(?:\/|$)/i,
  /\.(?:php|asp|aspx|jsp|cgi|sql|bak|old|swp)$/i,
];

function clientIp(request: NextRequest): string {
  const forwarded = request.headers.get("x-vercel-forwarded-for") ?? request.headers.get("x-forwarded-for");
  const raw = forwarded?.split(",")[0] ?? request.headers.get("x-real-ip");
  const cleaned = raw?.replace(/[\u0000-\u001F\u007F]/g, "").trim();
  return cleaned ? cleaned.slice(0, 64) : "unknown";
}

function ratePolicy(pathname: string): { bucket: string; limit: number; windowMs: number } {
  if (pathname.startsWith("/api/auth")) return { bucket: "auth-api", limit: 30, windowMs: 60_000 };
  if (pathname.startsWith("/api/v1")) return { bucket: "public-api", limit: 300, windowMs: 60_000 };
  if (pathname.startsWith("/api/health")) return { bucket: "health", limit: 60, windowMs: 60_000 };
  if (pathname.startsWith("/api/cron")) return { bucket: "cron", limit: 20, windowMs: 60_000 };
  if (pathname.startsWith("/auth")) return { bucket: "auth-pages", limit: 60, windowMs: 60_000 };
  if (pathname.startsWith("/admin")) return { bucket: "admin", limit: 300, windowMs: 60_000 };
  return { bucket: "pages", limit: 120, windowMs: 60_000 };
}

function isMutation(request: NextRequest): boolean {
  return !["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase());
}

function isSameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    const originUrl = new URL(origin);
    const host = (
      request.headers.get("x-forwarded-host") ??
      request.headers.get("host") ??
      ""
    ).split(",")[0]?.trim();
    const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const protocol = forwardedProto
      ? forwardedProto.endsWith(":") ? forwardedProto : `${forwardedProto}:`
      : request.nextUrl.protocol;
    return Boolean(host) && originUrl.host === host && originUrl.protocol === protocol;
  } catch {
    return false;
  }
}

function buildContentSecurityPolicy(nonce: string): string {
  const isDevelopment = process.env.NODE_ENV !== "production";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDevelopment ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'" + (isDevelopment ? " ws: wss:" : ""),
    "worker-src 'self'",
    "manifest-src 'self'",
    "media-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "upgrade-insecure-requests",
  ].join("; ");
}

function withSecurityHeaders(response: Response, contentSecurityPolicy: string): Response {
  response.headers.set("Content-Security-Policy", contentSecurityPolicy);
  for (const [key, value] of SECURITY_HEADERS) {
    response.headers.set(key, value);
  }
  return response;
}

export default async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const nonce = btoa(crypto.randomUUID());
  const contentSecurityPolicy = buildContentSecurityPolicy(nonce);

  if (BLOCKED_PATH_PATTERNS.some((pattern) => pattern.test(pathname))) {
    return withSecurityHeaders(new NextResponse("Not found", { status: 404 }), contentSecurityPolicy);
  }

  const ip = clientIp(request);
  const policy = ratePolicy(pathname);
  const limit = edgeRateLimit(`edge:${policy.bucket}:${ip}`, policy.limit, policy.windowMs);
  if (!limit.allowed) {
    return withSecurityHeaders(
      NextResponse.json(
        { error: "Too many requests. Slow down." },
        {
          status: 429,
          headers: {
            "retry-after": String(limit.retryAfterSeconds),
            "cache-control": "no-store",
          },
        },
      ),
      contentSecurityPolicy,
    );
  }

  const cookieProtectedPath =
    pathname.startsWith("/api/auth") || pathname.startsWith("/auth") || pathname.startsWith("/admin");
  if (cookieProtectedPath && isMutation(request) && !isSameOrigin(request)) {
    return withSecurityHeaders(
      NextResponse.json({ error: "Invalid request origin." }, { status: 403 }),
      contentSecurityPolicy,
    );
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", contentSecurityPolicy);
  const forwardedRequest = new NextRequest(request, { headers: requestHeaders });
  const response = await authMiddleware(forwardedRequest);
  return withSecurityHeaders(response, contentSecurityPolicy);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|dragon-logo\\.png).*)"],
};
