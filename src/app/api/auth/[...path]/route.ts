import { auth } from "@/lib/auth/server";
import { rateLimit } from "@/lib/rate-limit";
import { ipFromHeaders } from "@/lib/utils";
import { normalizeIpAddress } from "@/lib/ip";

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

async function readLimitedBody(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false }> {
  if (!request.body) return { ok: true, bytes: new Uint8Array(0) };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false };
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes };
}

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

async function prepareRequest(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<{ request: Request; response: null } | { request: null; response: Response }> {
  const { path } = await context.params;
  const joined = path.join("/");
  const method = request.method.toUpperCase();
  const isMutation = !["GET", "HEAD", "OPTIONS"].includes(method);

  if (isMutation) {
    const contentLength = Number(request.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > MAX_AUTH_BODY_BYTES) {
      return { request: null, response: jsonError("Request body is too large.", 413) };
    }
    const ip = normalizeIpAddress(ipFromHeaders(request.headers)) ?? "unknown";
    const limit = await rateLimit(`auth:mutate:${ip}`, 20, 60);
    if (!limit.allowed) {
      return {
        request: null,
        response: jsonError("Too many authentication attempts. Slow down.", 429, { "retry-after": "60" }),
      };
    }

    const body = await readLimitedBody(request, MAX_AUTH_BODY_BYTES);
    if (!body.ok) return { request: null, response: jsonError("Request body is too large.", 413) };
    const rebuilt = rebuildRequest(request, body.bytes);

    if (BLOCKED_AUTH_PATHS.has(joined)) return { request: null, response: emailChangeBlocked() };
    if (joined === "update-user") {
      try {
        const parsed = JSON.parse(new TextDecoder().decode(body.bytes)) as unknown;
        if (parsed && typeof parsed === "object" && "email" in parsed) {
          return { request: null, response: emailChangeBlocked() };
        }
      } catch {
        // Let the auth handler report malformed JSON normally.
      }
    }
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
