import type { UserRole } from "@handit/shared";

// NOTE: `next/navigation`, `@/auth`, `@/lib/db`, and `@handit/db` are imported
// lazily inside the async wrappers below. They pull in the Next.js / Auth.js
// runtime, which cannot be evaluated outside a Next request context (e.g. under
// Vitest's node env). Keeping these out of the module's top-level import graph
// is what lets the PURE core (`resolveOrgAccess`/`assertRole`) be unit-tested in
// isolation, exactly as the task's "pure core vs. thin async wrappers" split intends.

export class OrgAccessError extends Error {}

export interface OrgAccess { orgId: string; role: UserRole; }
type Mem = { orgId: string; role: UserRole };

/** Pure core: given the session's active org + the user's memberships, resolve access. */
export function resolveOrgAccess(activeOrgId: string | null, mems: Mem[]): OrgAccess {
  if (mems.length === 0) throw new OrgAccessError("no_memberships");
  if (activeOrgId) {
    const m = mems.find((x) => x.orgId === activeOrgId);
    if (!m) throw new OrgAccessError("not_a_member");
    return { orgId: m.orgId, role: m.role };
  }
  return { orgId: mems[0].orgId, role: mems[0].role };
}

export function assertRole(access: { role: UserRole }, required: UserRole): void {
  if (required === "owner" && access.role !== "owner") throw new OrgAccessError("forbidden");
}

export async function requireAuth() {
  const { redirect } = await import("next/navigation");
  const { auth } = await import("@/auth");
  const session = await auth();
  if (!session?.user) redirect("/login"); // throws (never) — narrows session below
  const user = session!.user;
  return { userId: user.id, email: user.email!, isPlatformAdmin: user.isPlatformAdmin };
}

export async function requireOrg(): Promise<{ userId: string } & OrgAccess> {
  const { redirect } = await import("next/navigation");
  const { eq } = await import("drizzle-orm");
  const { auth } = await import("@/auth");
  const { db } = await import("@/lib/db");
  const { memberships } = await import("@handit/db");
  const session = await auth();
  if (!session?.user) redirect("/login"); // throws (never) — narrows session below
  const { user, activeOrgId } = session!;
  const mems = await db.select({ orgId: memberships.orgId, role: memberships.role })
    .from(memberships).where(eq(memberships.userId, user.id));
  try {
    const access = resolveOrgAccess(activeOrgId, mems as Mem[]);
    return { userId: user.id, ...access };
  } catch {
    return redirect("/onboarding"); // throws (never)
  }
}

export async function requireRole(required: UserRole) {
  const access = await requireOrg();
  assertRole(access, required);
  return access;
}

export async function requirePlatformAdmin() {
  const { redirect } = await import("next/navigation");
  const a = await requireAuth();
  if (!a.isPlatformAdmin) redirect("/app");
  return a;
}
