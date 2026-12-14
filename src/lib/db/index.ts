import { neon, neonConfig } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is not set");
}

/**
 * Neon's HTTP driver is stateless, so a transient connect failure (common on
 * cold serverless instances and flaky local networks) is safe to retry. The
 * request body is a string, so replaying it is idempotent.
 */
const retryingFetch: typeof fetch = async (input, init) => {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const request = input instanceof Request ? input.clone() : input;
      return await fetch(request, init);
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  throw lastError;
};

neonConfig.fetchFunction = retryingFetch;

const sqlClient = neon(connectionString);

export const db = drizzle(sqlClient, { schema });

export type Database = typeof db;
