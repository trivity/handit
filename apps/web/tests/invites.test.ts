import { describe, it, expect } from "vitest";
import { generateInviteToken, isExpired } from "../lib/invites.js";

describe("invite token + expiry", () => {
  it("generates a long urlsafe token", () => {
    const t = generateInviteToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(generateInviteToken()).not.toBe(t);
  });
  it("isExpired true only past expiry", () => {
    const past = new Date(Date.now() - 1000);
    const future = new Date(Date.now() + 1000);
    expect(isExpired(past)).toBe(true);
    expect(isExpired(future)).toBe(false);
  });
});

import { beforeAll, afterAll } from "vitest";
import { createDb } from "@handit/db/client";
import { runMigrations } from "@handit/db/migrate";
import { users as usersT, orgs as orgsT, memberships as membershipsT, invites as invitesT } from "@handit/db";
import { and, eq } from "drizzle-orm";
import { createInvite } from "../lib/invites.js";

const URL = process.env.DATABASE_URL ?? "postgres://handit:handit@localhost:5432/handit";
const { db, sql } = createDb(URL, { max: 1 });

describe("createInvite (live DB)", () => {
  let orgId: string, ownerId: string;
  beforeAll(async () => {
    await runMigrations(URL);
    const [o] = await db.insert(orgsT).values({ name: "Inv6 Co" }).returning();
    const [owner] = await db.insert(usersT).values({ email: `o6-${Date.now()}@t.test` }).returning();
    orgId = o.id; ownerId = owner.id;
    await db.insert(membershipsT).values({ userId: ownerId, orgId, role: "owner" });
  });
  afterAll(async () => { await sql.end(); });

  it("rejects inviting an email that is already a member", async () => {
    const [u] = await db.insert(usersT).values({ email: `mem6-${Date.now()}@t.test` }).returning();
    await db.insert(membershipsT).values({ userId: u.id, orgId, role: "member" });
    await expect(createInvite(db, orgId, u.email!, "member", ownerId)).rejects.toThrow("already_member");
  });

  it("revokes a prior pending invite for the same email (dedupe) and creates a fresh one", async () => {
    const email = `dupe6-${Date.now()}@t.test`;
    const first = await createInvite(db, orgId, email, "member", ownerId);
    const second = await createInvite(db, orgId, email, "member", ownerId);
    expect(second.token).not.toBe(first.token);
    const [firstAfter] = await db.select().from(invitesT).where(eq(invitesT.id, first.id));
    expect(firstAfter.status).toBe("revoked");
    const pending = await db.select().from(invitesT)
      .where(and(eq(invitesT.orgId, orgId), eq(invitesT.email, email), eq(invitesT.status, "pending")));
    expect(pending.length).toBe(1);
    expect(pending[0].id).toBe(second.id);
  });
});
