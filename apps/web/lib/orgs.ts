import { orgs, memberships } from "@handit/db";
import type { Database } from "@handit/db/client";

export async function provisionOwnerOrg(db: Database, userId: string, name: string) {
  const [org] = await db.insert(orgs).values({ name }).returning();
  await db.insert(memberships).values({ userId, orgId: org.id, role: "owner" });
  return org;
}
