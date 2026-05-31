import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { memberships, invites, orgs, users } from "@handit/db";

/** All reads/writes take orgId (from requireOrg) as the first arg and bake the tenant filter. */
export async function listOrgMembers(orgId: string) {
  return db.select({
    userId: memberships.userId, role: memberships.role,
    email: users.email, name: users.name, joinedAt: memberships.createdAt,
  }).from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.orgId, orgId));
}

export async function listPendingInvites(orgId: string) {
  return db.select().from(invites)
    .where(and(eq(invites.orgId, orgId), eq(invites.status, "pending")));
}

export async function getOrg(orgId: string) {
  const [row] = await db.select().from(orgs).where(eq(orgs.id, orgId)).limit(1);
  return row ?? null;
}
