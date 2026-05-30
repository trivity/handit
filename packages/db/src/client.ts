import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";

export interface CreateDbOptions {
  /** Max pool connections. Use a small value (e.g. 1) for serverless/web,
   *  a larger value for the long-lived worker. Defaults to 10. */
  max?: number;
}

/**
 * Build a Drizzle client + underlying postgres.js handle.
 * The CALLER owns the returned `sql` connection and must call `sql.end()`
 * on shutdown. Create one instance per process (module singleton), not per request.
 */
export function createDb(connectionString: string, opts: CreateDbOptions = {}) {
  const sql = postgres(connectionString, { max: opts.max ?? 10 });
  const db = drizzle(sql, { schema });
  return { db, sql };
}

export type Database = ReturnType<typeof createDb>["db"];
