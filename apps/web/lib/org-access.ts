import type { UserRole } from "@handit/shared";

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
