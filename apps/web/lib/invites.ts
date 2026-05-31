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
