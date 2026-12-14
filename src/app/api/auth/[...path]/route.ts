import { auth } from "@/lib/auth/server";

const handlers = auth.handler();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const BLOCKED_AUTH_PATHS = new Set(["change-email", "email-otp/change-email"]);
const emailChangeBlocked = () =>
  new Response(JSON.stringify({ message: "Email changes are disabled from this panel." }), {
    status: 403,
    headers: { "content-type": "application/json" },
  });

async function guardRequest(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response | null> {
  const { path } = await context.params;
  const joined = path.join("/");
  if (BLOCKED_AUTH_PATHS.has(joined)) return emailChangeBlocked();
  if (joined === "update-user" && request.method === "POST") {
    try {
      const body = await request.clone().json();
      if (body && typeof body === "object" && "email" in body) return emailChangeBlocked();
    } catch {
      // Let the auth handler report malformed JSON normally.
    }
  }
  return null;
}

/**
 * Neon Auth proxies to the branch's auth endpoint. On some networks the first
 * TLS connection from a cold process can fail with UND_ERR_CONNECT_TIMEOUT;
 * retrying the (cloned) request makes sign-in reliable without weakening auth.
 */
async function withRetry(
  handler: (request: Request, context: { params: Promise<{ path: string[] }> }) => Promise<Response>,
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  let lastResponse: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await handler(request.clone(), context);
    if (response.status !== 502) return response;
    const body = await response.clone().text();
    if (!body.includes("NETWORK_TIMEOUT")) return response;
    lastResponse = response;
    await sleep(250 * (attempt + 1));
  }
  return lastResponse ?? new Response(JSON.stringify({ error: "Auth upstream unavailable" }), { status: 503 });
}

export async function GET(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return (await guardRequest(request, context)) ?? withRetry(handlers.GET, request, context);
}
export async function POST(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return (await guardRequest(request, context)) ?? withRetry(handlers.POST, request, context);
}
export async function PUT(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return (await guardRequest(request, context)) ?? withRetry(handlers.PUT, request, context);
}
export async function DELETE(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return (await guardRequest(request, context)) ?? withRetry(handlers.DELETE, request, context);
}
export async function PATCH(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return (await guardRequest(request, context)) ?? withRetry(handlers.PATCH, request, context);
}
