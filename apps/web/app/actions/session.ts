"use server";
import { cookies } from "next/headers";
import { eq, and } from "drizzle-orm";
import { db } from "@/lib/db";
import { sessions, memberships } from "@handit/db";
import { requireAuth } from "@/lib/auth-helpers";
import { signOut } from "@/auth";

export async function setActiveOrgAction(formData: FormData) {
  const { userId } = await requireAuth();
  const orgId = String(formData.get("orgId"));
  const [m] = await db.select().from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.orgId, orgId)));
  if (!m) throw new Error("not_a_member");
  const store = await cookies();
  const token = store.get("authjs.session-token")?.value ?? store.get("__Secure-authjs.session-token")?.value;
  if (token) await db.update(sessions).set({ activeOrgId: orgId }).where(eq(sessions.sessionToken, token));
}
export async function signOutAction() { await signOut({ redirectTo: "/login" }); }
