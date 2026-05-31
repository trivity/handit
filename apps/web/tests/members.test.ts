import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createDb } from "@handit/db/client";
import { runMigrations } from "@handit/db/migrate";
import { users, orgs, memberships, sessions } from "@handit/db";
import { eq, and } from "drizzle-orm";
import { removeMember, LastOwnerError } from "../lib/members.js";

const URL = process.env.DATABASE_URL ?? "postgres://handit:handit@localhost:5432/handit";
const { db, sql } = createDb(URL, { max: 1 });

describe("removeMember", () => {
  let orgId: string, owner: string, member: string;
  beforeAll(async () => {
    await runMigrations(URL);
    const [o] = await db.insert(orgs).values({ name: "Mem Co" }).returning();
    const [a] = await db.insert(users).values({ email: `o-${Date.now()}@t.test` }).returning();
    const [b] = await db.insert(users).values({ email: `m-${Date.now()}@t.test` }).returning();
    orgId = o.id; owner = a.id; member = b.id;
    await db.insert(memberships).values({ userId: owner, orgId, role: "owner" });
    await db.insert(memberships).values({ userId: member, orgId, role: "member" });
    await db.insert(sessions).values({
      sessionToken: `tok-${Date.now()}`, userId: member,
      expires: new Date(Date.now() + 1e6), activeOrgId: orgId,
    });
  });
  afterAll(async () => { await sql.end(); });

  it("removes a member and kills their org sessions", async () => {
    await removeMember(db, orgId, member);
    const m = await db.select().from(memberships)
      .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, member)));
    expect(m.length).toBe(0);
    const s = await db.select().from(sessions)
      .where(and(eq(sessions.userId, member), eq(sessions.activeOrgId, orgId)));
    expect(s.length).toBe(0);
  });

  it("refuses to remove the last owner", async () => {
    await expect(removeMember(db, orgId, owner)).rejects.toThrow(LastOwnerError);
  });
});
