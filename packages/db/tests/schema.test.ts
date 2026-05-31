import { describe, it, expect, beforeAll, afterAll } from "vitest";
import postgres from "postgres";
import { runMigrations } from "../src/migrate.js";

const URL = process.env.DATABASE_URL ?? "postgres://handit:handit@localhost:5432/handit";
const sql = postgres(URL, { max: 1 });

const EXPECTED_TABLES = [
  "org", "user", "agent_template", "agent_instance", "brief",
  "tool_connection", "meeting", "transcript_turn", "usage_event", "proposed_action",
  "account", "session", "verificationToken", "membership", "invite",
];

describe("database migrations", () => {
  beforeAll(async () => {
    await runMigrations(URL);
  });
  afterAll(async () => {
    await sql.end();
  });

  it("creates every spec table", async () => {
    const rows = await sql<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public'
    `;
    const names = rows.map((r) => r.table_name);
    for (const t of EXPECTED_TABLES) {
      expect(names).toContain(t);
    }
  });

  it("enforces the proposed_action idempotency unique constraint", async () => {
    const dup = sql`
      SELECT COUNT(*) FROM information_schema.table_constraints
      WHERE table_name = 'proposed_action' AND constraint_type = 'UNIQUE'
    `;
    const [{ count }] = await dup;
    expect(Number(count)).toBeGreaterThanOrEqual(1);
  });

  it("user table has auth columns and dropped tenancy columns", async () => {
    const cols = await sql<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='user'`;
    const names = cols.map((c) => c.column_name);
    expect(names).toContain("emailVerified");
    expect(names).toContain("image");
    expect(names).toContain("is_platform_admin");
    expect(names).not.toContain("org_id");
    expect(names).not.toContain("role");
  });

  it("membership enforces one row per (user, org)", async () => {
    const rows = await sql`
      SELECT COUNT(*) FROM information_schema.table_constraints
      WHERE table_name='membership' AND constraint_type='UNIQUE'`;
    expect(Number(rows[0].count)).toBeGreaterThanOrEqual(1);
  });
});
