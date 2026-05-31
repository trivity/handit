"use server";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/auth-helpers";
import { getOrg } from "@/lib/tenant-db";
import { createInvite } from "@/lib/invites";
import { sendInviteEmail } from "@/lib/email";
import type { UserRole } from "@handit/shared";

export async function inviteMemberAction(formData: FormData) {
  const { orgId, userId } = await requireRole("owner");
  const email = String(formData.get("email") ?? "");
  const role = (String(formData.get("role") ?? "member")) as UserRole;
  const invite = await createInvite(db, orgId, email, role, userId);
  const org = await getOrg(orgId);
  const base = process.env.AUTH_URL ?? "http://localhost:3000";
  await sendInviteEmail(invite.email, org?.name ?? "your team", `${base}/invite/accept?token=${invite.token}`);
  revalidatePath("/app/members");
}
