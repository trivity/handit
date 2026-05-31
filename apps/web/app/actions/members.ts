"use server";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/auth-helpers";
import { removeMember } from "@/lib/members";
import { revokeInvite } from "@/lib/invites";

export async function removeMemberAction(formData: FormData) {
  const { orgId } = await requireRole("owner");
  await removeMember(db, orgId, String(formData.get("userId")));
  revalidatePath("/app/members");
}
export async function revokeInviteAction(formData: FormData) {
  const { orgId } = await requireRole("owner");
  await revokeInvite(db, orgId, String(formData.get("inviteId")));
  revalidatePath("/app/members");
}
