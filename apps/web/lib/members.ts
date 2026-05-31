import { and, eq } from "drizzle-orm";
import type { Database } from "@handit/db/client";
import { memberships, sessions } from "@handit/db";

export class LastOwnerError extends Error {}

export async function removeMember(db: Database, orgId: string, userId: string) {
  const all = await db.select().from(memberships).where(eq(memberships.orgId, orgId));
  const target = all.find((m) => m.userId === userId);
  if (!target) return;
  const owners = all.filter((m) => m.role === "owner");
  if (target.role === "owner" && owners.length <= 1) throw new LastOwnerError("last_owner");
  await db.delete(memberships).where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)));
  await db.delete(sessions).where(and(eq(sessions.userId, userId), eq(sessions.activeOrgId, orgId)));
}
