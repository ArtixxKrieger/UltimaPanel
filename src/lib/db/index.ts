import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is not set");
}

// Do not retry mutations here. The Neon HTTP driver sends arbitrary SQL in POST
// bodies, so replaying a request after a lost response can repeat a credit
// debit or key issuance. `dbRead` below is the only retrying client.
const sqlClient = neon(connectionString);

export const db = drizzle(sqlClient, { schema });
export type Database = typeof db;

/** Collects messages/details from a wrapped database error chain (Drizzle nests the driver error in `cause`). */
export function databaseErrorText(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current instanceof Error && depth < 5; depth += 1) {
    const detail = current as Error & {
      code?: unknown;
      constraint?: unknown;
      detail?: unknown;
      cause?: unknown;
      query?: unknown;
      params?: unknown;
    };
    // Drizzle's wrapper message includes the SQL params (which may contain user text), so inspect its cause instead.
    const isDrizzleWrapper = typeof detail.query === "string" && Array.isArray(detail.params);
    if (!isDrizzleWrapper) parts.push(current.message);
    if (!isDrizzleWrapper && typeof detail.code === "string") parts.push(detail.code);
    if (!isDrizzleWrapper && typeof detail.constraint === "string") parts.push(detail.constraint);
    if (!isDrizzleWrapper && typeof detail.detail === "string") parts.push(detail.detail);
    current = detail.cause;
  }
  return parts.join(" | ");
}

const READ_RETRY_ATTEMPTS = 3;
const READ_RETRY_BASE_DELAY_MS = 200;

type ReadQueryOptions = {
  arrayMode?: boolean;
  fullResults?: boolean;
  fetchOptions?: Record<string, unknown>;
};

function isRetryableReadError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  const sourceError = (error as Error & { sourceError?: unknown }).sourceError;
  if (sourceError) return true;

  if (error.name === "NeonDbError") {
    const code = (error as Error & { code?: string }).code;
    if (code) return false;
    const status = /HTTP status (\d{3})/.exec(error.message)?.[1];
    if (status) return status === "429" || status.startsWith("5");
    return /Error connecting|network|timed? ?out/i.test(error.message);
  }

  if (error.name === "TimeoutError" || error.name === "AbortError") return true;
  return /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|network/i.test(error.message);
}

async function retryRead<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= READ_RETRY_ATTEMPTS - 1 || !isRetryableReadError(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, READ_RETRY_BASE_DELAY_MS * 2 ** attempt));
    }
  }
}

const readSqlClient = neon(connectionString);

// Every read runs in a `READ ONLY` transaction so Postgres rejects accidental
// writes, making it safe to retry a read after a lost HTTP response.
const retryingReadClient = (async (query: string, params?: unknown[], options?: ReadQueryOptions) => {
  const transactionOptions = {
    ...(options?.arrayMode !== undefined ? { arrayMode: options.arrayMode } : {}),
    ...(options?.fullResults !== undefined ? { fullResults: options.fullResults } : {}),
    ...(options?.fetchOptions !== undefined ? { fetchOptions: options.fetchOptions } : {}),
    readOnly: true,
  };

  const results = await retryRead(() =>
    readSqlClient.transaction([readSqlClient.query(query, params ?? [])], transactionOptions),
  );
  return results[0];
}) as unknown as typeof sqlClient;

export const dbRead = drizzle(retryingReadClient, { schema });
