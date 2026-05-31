"use server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { sessions } from "@handit/db";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireAuth } from "@/lib/auth-helpers";
import { provisionOwnerOrg } from "@/lib/orgs";

export async function createOrgAction(formData: FormData) {
  const { userId } = await requireAuth();
  const name = String(formData.get("name") ?? "").trim();
  if (!name) throw new Error("Org name required");
  const org = await provisionOwnerOrg(db, userId, name);
  const store = await cookies();
  const token = store.get("authjs.session-token")?.value
    ?? store.get("__Secure-authjs.session-token")?.value;
  if (token) await db.update(sessions).set({ activeOrgId: org.id }).where(eq(sessions.sessionToken, token));
  redirect("/app");
}
