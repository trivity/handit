import { requireRole } from "@/lib/auth-helpers";
import { listOrgMembers, listPendingInvites } from "@/lib/tenant-db";
import { inviteMemberAction } from "@/app/actions/invite";
import { removeMemberAction, revokeInviteAction } from "@/app/actions/members";

export default async function Members() {
  const { orgId, userId } = await requireRole("owner");
  const [members, pending] = await Promise.all([listOrgMembers(orgId), listPendingInvites(orgId)]);
  return (
    <section style={{ display: "grid", gap: 24 }}>
      <div>
        <h2>Invite</h2>
        <form action={inviteMemberAction}>
          <input name="email" type="email" placeholder="teammate@work.com" required />
          <select name="role"><option value="member">member</option><option value="owner">owner</option></select>
          <button type="submit">Send invite</button>
        </form>
      </div>
      <div>
        <h2>Members</h2>
        <ul>{members.map((m) => (
          <li key={m.userId}>{m.email} — {m.role}
            {m.userId !== userId && (
              <form action={removeMemberAction} style={{ display: "inline" }}>
                <input type="hidden" name="userId" value={m.userId} />
                <button type="submit">Remove</button>
              </form>
            )}
          </li>
        ))}</ul>
      </div>
      <div>
        <h2>Pending invites</h2>
        <ul>{pending.map((i) => (
          <li key={i.id}>{i.email} — {i.role}
            <form action={revokeInviteAction} style={{ display: "inline" }}>
              <input type="hidden" name="inviteId" value={i.id} />
              <button type="submit">Revoke</button>
            </form>
          </li>
        ))}</ul>
      </div>
    </section>
  );
}
