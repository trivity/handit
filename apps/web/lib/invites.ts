import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Database } from "@handit/db/client";
import type { UserRole } from "@handit/shared";
import { invites, memberships, users } from "@handit/db";

export function generateInviteToken(): string {
  return randomBytes(32).toString("base64url");
}
export function isExpired(expiresAt: Date): boolean {
  return expiresAt.getTime() <= Date.now();
}

export async function createInvite(
  db: Database, orgId: string, email: string, role: UserRole, invitedBy: string
) {
  const normEmail = email.trim().toLowerCase();
  const existing = await db.select({ id: memberships.id }).from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.orgId, orgId), eq(users.email, normEmail)));
  if (existing.length) throw new Error("already_member");
  await db.update(invites).set({ status: "revoked" })
    .where(and(eq(invites.orgId, orgId), eq(invites.email, normEmail), eq(invites.status, "pending")));
  const token = generateInviteToken();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const [row] = await db.insert(invites)
    .values({ orgId, email: normEmail, role, token, invitedBy, expiresAt, status: "pending" })
    .returning();
  return row;
}

export async function acceptInvite(db: Database, token: string, userId: string, userEmail: string) {
  const [inv] = await db.select().from(invites).where(eq(invites.token, token)).limit(1);
  if (!inv) throw new Error("invite_not_found");
  if (inv.status !== "pending") throw new Error("invite_not_pending");
  if (isExpired(inv.expiresAt)) {
    await db.update(invites).set({ status: "expired" }).where(eq(invites.id, inv.id));
    throw new Error("invite_expired");
  }
  if (inv.email.toLowerCase() !== userEmail.trim().toLowerCase()) throw new Error("email_mismatch");
  // Atomically claim: only the writer that flips pending->accepted proceeds. Closes the
  // revoke-in-flight window (a concurrent revoke leaves status != pending => 0 rows claimed).
  const claimed = await db.update(invites).set({ status: "accepted" })
    .where(and(eq(invites.id, inv.id), eq(invites.status, "pending")))
    .returning({ id: invites.id });
  if (claimed.length === 0) throw new Error("invite_not_pending");
  const [membership] = await db.insert(memberships)
    .values({ userId, orgId: inv.orgId, role: inv.role })
    .onConflictDoNothing()
    .returning();
  // already-member path returns a synthetic stub; only `.orgId`/`.role` are guaranteed.
  return membership ?? { userId, orgId: inv.orgId, role: inv.role };
}

export async function revokeInvite(db: Database, orgId: string, inviteId: string) {
  await db.update(invites).set({ status: "revoked" })
    .where(and(eq(invites.id, inviteId), eq(invites.orgId, orgId), eq(invites.status, "pending")));
}
