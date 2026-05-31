import { createDb } from "@handit/db/client";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");

// Small pool for serverless web (one per instance). Worker uses the larger default.
const globalForDb = globalThis as unknown as { __handitDb?: ReturnType<typeof createDb> };
const handitDb = globalForDb.__handitDb ?? createDb(url, { max: 1 });
if (process.env.NODE_ENV !== "production") globalForDb.__handitDb = handitDb;

export const { db, sql } = handitDb;
