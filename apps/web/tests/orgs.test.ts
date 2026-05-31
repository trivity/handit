import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createDb } from "@handit/db/client";
import { runMigrations } from "@handit/db/migrate";
import { users, orgs, memberships } from "@handit/db";
import { eq } from "drizzle-orm";
import { provisionOwnerOrg } from "../lib/orgs.js";

const URL = process.env.DATABASE_URL ?? "postgres://handit:handit@localhost:5432/handit";
const { db, sql } = createDb(URL, { max: 1 });

describe("provisionOwnerOrg", () => {
  let userId: string;
  beforeAll(async () => {
    await runMigrations(URL);
    const [u] = await db.insert(users).values({ email: `prov-${Date.now()}@t.test` }).returning();
    userId = u.id;
  });
  afterAll(async () => { await sql.end(); });

  it("creates an org + owner membership for the user", async () => {
    const org = await provisionOwnerOrg(db, userId, "Acme");
    expect(org.name).toBe("Acme");
    const [m] = await db.select().from(memberships)
      .where(eq(memberships.userId, userId));
    expect(m.orgId).toBe(org.id);
    expect(m.role).toBe("owner");
  });
});
