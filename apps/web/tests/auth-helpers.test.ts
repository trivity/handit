import { describe, it, expect } from "vitest";
import { resolveOrgAccess, assertRole, OrgAccessError } from "../lib/auth-helpers.js";

const member = { userId: "u1", orgId: "o1", role: "member" as const };

describe("resolveOrgAccess", () => {
  it("returns access when membership exists for active org", () => {
    const out = resolveOrgAccess("o1", [{ orgId: "o1", role: "member" }]);
    expect(out).toEqual({ orgId: "o1", role: "member" });
  });
  it("throws when user is not a member of the active org", () => {
    expect(() => resolveOrgAccess("oX", [{ orgId: "o1", role: "member" }]))
      .toThrow(OrgAccessError);
  });
  it("falls back to first membership when no active org set", () => {
    const out = resolveOrgAccess(null, [{ orgId: "o1", role: "owner" }]);
    expect(out.orgId).toBe("o1");
  });
  it("throws when user has zero memberships", () => {
    expect(() => resolveOrgAccess(null, [])).toThrow(OrgAccessError);
  });
});

describe("assertRole", () => {
  it("passes when role matches", () => { expect(() => assertRole(member, "member")).not.toThrow(); });
  it("rejects member acting as owner", () => {
    expect(() => assertRole(member, "owner")).toThrow(OrgAccessError);
  });
});
