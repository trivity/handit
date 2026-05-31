import { and, eq } from "drizzle-orm";
import type { Database } from "@handit/db/client";
import { memberships, sessions } from "@handit/db";

export class LastOwnerError extends Error {}

export async function removeMember(db: Database, orgId: string, userId: string) {
  await db.transaction(async (tx) => {
    // Lock this org's membership rows so concurrent removals serialize and re-read a fresh owner count.
    const all = await tx.select().from(memberships)
      .where(eq(memberships.orgId, orgId))
      .for("update");
    const target = all.find((m) => m.userId === userId);
    if (!target) return;
    const owners = all.filter((m) => m.role === "owner");
    if (target.role === "owner" && owners.length <= 1) throw new LastOwnerError("last_owner");
    await tx.delete(memberships).where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)));
    await tx.delete(sessions).where(and(eq(sessions.userId, userId), eq(sessions.activeOrgId, orgId)));
  });
}
