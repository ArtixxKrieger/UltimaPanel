import { auth } from "@/lib/auth/server";

const handlers = auth.handler();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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

export const GET = (request: Request, context: { params: Promise<{ path: string[] }> }) =>
  withRetry(handlers.GET, request, context);
export const POST = (request: Request, context: { params: Promise<{ path: string[] }> }) =>
  withRetry(handlers.POST, request, context);
export const PUT = (request: Request, context: { params: Promise<{ path: string[] }> }) =>
  withRetry(handlers.PUT, request, context);
export const DELETE = (request: Request, context: { params: Promise<{ path: string[] }> }) =>
  withRetry(handlers.DELETE, request, context);
export const PATCH = (request: Request, context: { params: Promise<{ path: string[] }> }) =>
  withRetry(handlers.PATCH, request, context);
