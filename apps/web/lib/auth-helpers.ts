import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import type { UserRole } from "@handit/shared";
import { auth } from "@/auth";
import { db } from "@/lib/db";
import { memberships } from "@handit/db";
import { resolveOrgAccess, assertRole, type OrgAccess } from "@/lib/org-access";

export { OrgAccessError, type OrgAccess } from "@/lib/org-access";

export async function requireAuth() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  return { userId: session.user.id, email: session.user.email!, isPlatformAdmin: session.user.isPlatformAdmin };
}

export async function requireOrg(): Promise<{ userId: string } & OrgAccess> {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const mems = await db.select({ orgId: memberships.orgId, role: memberships.role })
    .from(memberships).where(eq(memberships.userId, session.user.id));
  try {
    const access = resolveOrgAccess(session.activeOrgId, mems);
    return { userId: session.user.id, ...access };
  } catch {
    redirect("/onboarding");
  }
}

export async function requireRole(required: UserRole) {
  const access = await requireOrg();
  assertRole(access, required);
  return access;
}

export async function requirePlatformAdmin() {
  const a = await requireAuth();
  if (!a.isPlatformAdmin) redirect("/app");
  return a;
}
