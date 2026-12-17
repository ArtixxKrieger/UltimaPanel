import { createHash } from "node:crypto";
import { auth } from "@/lib/auth/server";
import { fastRateLimit } from "@/lib/rate-limit";
import { ipFromHeaders } from "@/lib/ip";
import { readBytesLimited } from "@/lib/read-body";

const handlers = auth.handler();
const MAX_AUTH_BODY_BYTES = 65_536;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const BLOCKED_AUTH_PATHS = new Set(["change-email", "email-otp/change-email"]);
const emailChangeBlocked = () =>
  new Response(JSON.stringify({ message: "Email changes are disabled from this panel." }), {
    status: 403,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const jsonError = (message: string, status: number, extraHeaders: Record<string, string> = {}) =>
  new Response(JSON.stringify({ message }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...extraHeaders },
  });

function rebuildRequest(request: Request, bytes: Uint8Array): Request {
  const headers = new Headers(request.headers);
  headers.set("content-length", String(bytes.byteLength));
  const bodyBuffer = bytes.byteLength
    ? (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
    : undefined;
  return new Request(request.url, {
    method: request.method,
    headers,
    body: bodyBuffer,
  });
}

const EMAIL_SENDING_AUTH_PATHS = new Set([
  "sign-in/email-otp",
  "email-otp/send-verification-otp",
  "send-verification-email",
  "request-password-reset",
  "forget-password",
  "two-factor/send-otp",
]);

function authPathIsSafe(segments: string[]): boolean {
  if (segments.length === 0) return false;
  return segments.every(
    (segment) =>
      segment.length > 0 &&
      segment !== "." &&
      segment !== ".." &&
      !segment.includes("/") &&
      !segment.includes("\\") &&
      !/[\u0000-\u001F\u007F]/.test(segment),
  );
}

function extractBodyEmail(bytes: Uint8Array, contentType: string | null): string | null {
  const text = new TextDecoder().decode(bytes);
  let email: unknown;
  if (contentType?.includes("application/x-www-form-urlencoded")) {
    email = new URLSearchParams(text).get("email");
  } else {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        email = (parsed as Record<string, unknown>).email;
      }
    } catch {
      return null;
    }
  }
  if (typeof email !== "string") return null;
  const normalized = email.trim().toLowerCase();
  return normalized.length > 0 && normalized.length <= 320 ? normalized : null;
}

async function prepareRequest(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<{ request: Request; response: null } | { request: null; response: Response }> {
  const { path } = await context.params;
  if (!authPathIsSafe(path)) {
    return { request: null, response: jsonError("Invalid authentication path.", 400) };
  }
  const joined = path.join("/");
  const method = request.method.toUpperCase();
  const isMutation = !["GET", "HEAD", "OPTIONS"].includes(method);

  if (isMutation) {
    const contentLength = Number(request.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > MAX_AUTH_BODY_BYTES) {
      return { request: null, response: jsonError("Request body is too large.", 413) };
    }
    const ip = ipFromHeaders(request.headers) ?? "unknown";
    const limit = await fastRateLimit(`auth:mutate:${ip}`, 20, 60);
    if (!limit.allowed) {
      return {
        request: null,
        response: jsonError("Too many authentication attempts. Slow down.", 429, { "retry-after": "60" }),
      };
    }

    const body = await readBytesLimited(request, MAX_AUTH_BODY_BYTES);
    if (!body.ok) return { request: null, response: jsonError("Request body could not be read.", 413) };

    if (BLOCKED_AUTH_PATHS.has(joined)) return { request: null, response: emailChangeBlocked() };
    if (joined === "update-user") {
      try {
        const parsed = JSON.parse(new TextDecoder().decode(body.bytes)) as unknown;
        if (parsed && typeof parsed === "object" && "email" in parsed) {
          return { request: null, response: emailChangeBlocked() };
        }
      } catch {
      }
    }

    if (EMAIL_SENDING_AUTH_PATHS.has(joined)) {
      const email = extractBodyEmail(body.bytes, request.headers.get("content-type"));
      if (email) {
        const digest = createHash("sha256").update(email).digest("hex").slice(0, 32);
        const perTemplate = await fastRateLimit(`auth:email:${joined}:${digest}`, 5, 60);
        const perRecipient = await fastRateLimit(`auth:email-total:${digest}`, 10, 60);
        if (!perTemplate.allowed || !perRecipient.allowed) {
          return {
            request: null,
            response: jsonError("Too many email requests. Wait a minute and try again.", 429, { "retry-after": "60" }),
          };
        }
      }
    }

    const rebuilt = rebuildRequest(request, body.bytes);
    return { request: rebuilt, response: null };
  }

  if (BLOCKED_AUTH_PATHS.has(joined)) return { request: null, response: emailChangeBlocked() };
  return { request, response: null };
}

/**
 * Retry only read-only auth lookups. Mutation endpoints must not be replayed
 * because a 502 after upstream commit could duplicate a request.
 */
async function withRetry(
  handler: (request: Request, context: { params: Promise<{ path: string[] }> }) => Promise<Response>,
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const method = request.method.toUpperCase();
  const pathname = new URL(request.url).pathname;
  const retryableSignIn =
    method === "POST" && (pathname.endsWith("/sign-in/email") || pathname.endsWith("/sign-in/social"));
  const retryableMethod = ["GET", "HEAD", "OPTIONS"].includes(method) || retryableSignIn;
  const attempts = retryableMethod ? 3 : 1;
  let lastResponse: Response | null = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const response = await handler(request.clone(), context);
    if (response.status !== 502) return response;
    const body = await response.clone().text();
    if (!body.includes("NETWORK_TIMEOUT")) return response;
    lastResponse = response;
    if (attempt + 1 < attempts) await sleep(250 * (attempt + 1));
  }
  return lastResponse ?? new Response(JSON.stringify({ error: "Auth upstream unavailable" }), { status: 503 });
}

async function handle(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
  handler: (request: Request, context: { params: Promise<{ path: string[] }> }) => Promise<Response>,
) {
  const prepared = await prepareRequest(request, context);
  if (prepared.response) return prepared.response;
  return withRetry(handler, prepared.request, context);
}

export async function GET(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return handle(request, context, handlers.GET);
}
export async function POST(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return handle(request, context, handlers.POST);
}
export async function PUT(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return handle(request, context, handlers.PUT);
}
export async function DELETE(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return handle(request, context, handlers.DELETE);
}
export async function PATCH(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return handle(request, context, handlers.PATCH);
}
