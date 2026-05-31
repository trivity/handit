import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createDb } from "@handit/db/client";
import { runMigrations } from "@handit/db/migrate";
import { users, orgs, invites, memberships } from "@handit/db";
import { eq } from "drizzle-orm";
import { acceptInvite, createInvite } from "../lib/invites.js";

const URL = process.env.DATABASE_URL ?? "postgres://handit:handit@localhost:5432/handit";
const { db, sql } = createDb(URL, { max: 1 });

describe("acceptInvite (security)", () => {
  let orgId: string, ownerId: string, token: string;
  beforeAll(async () => {
    await runMigrations(URL);
    const [o] = await db.insert(orgs).values({ name: "Inv Co" }).returning();
    const [owner] = await db.insert(users).values({ email: `own-${Date.now()}@t.test` }).returning();
    orgId = o.id; ownerId = owner.id;
    const inv = await createInvite(db, orgId, `Invitee-${Date.now()}@T.test`, "member", ownerId);
    token = inv.token;
  });
  afterAll(async () => { await sql.end(); });

  it("rejects when authed email != invite email", async () => {
    const [u] = await db.insert(users).values({ email: `wrong-${Date.now()}@t.test` }).returning();
    await expect(acceptInvite(db, token, u.id, u.email!)).rejects.toThrow("email_mismatch");
  });

  it("accepts when emails match (case-insensitive) → membership + accepted", async () => {
    const [inv] = await db.select().from(invites).where(eq(invites.token, token));
    const [u] = await db.insert(users).values({ email: inv.email.toUpperCase() }).returning();
    const m = await acceptInvite(db, token, u.id, u.email!);
    expect(m.orgId).toBe(orgId);
    expect(m.role).toBe("member");
    const [after] = await db.select().from(invites).where(eq(invites.token, token));
    expect(after.status).toBe("accepted");
  });

  it("rejects an expired invite (and marks it expired)", async () => {
    // create an already-expired invite by direct insert
    const email = `exp-${Date.now()}@t.test`;
    const [exp] = await db.insert(invites).values({
      orgId, email: email.toLowerCase(), role: "member", token: `exptok-${Date.now()}`,
      invitedBy: ownerId, status: "pending", expiresAt: new Date(Date.now() - 1000),
    }).returning();
    const [u] = await db.insert(users).values({ email }).returning();
    await expect(acceptInvite(db, exp.token, u.id, u.email!)).rejects.toThrow("invite_expired");
    const [after] = await db.select().from(invites).where(eq(invites.id, exp.id));
    expect(after.status).toBe("expired");
  });

  it("rejects a revoked invite", async () => {
    const email = `rev-${Date.now()}@t.test`;
    const inv = await createInvite(db, orgId, email, "member", ownerId);
    await db.update(invites).set({ status: "revoked" }).where(eq(invites.id, inv.id));
    const [u] = await db.insert(users).values({ email }).returning();
    await expect(acceptInvite(db, inv.token, u.id, u.email!)).rejects.toThrow("invite_not_pending");
  });
});
