import type { ReactNode } from "react";
import { eq } from "drizzle-orm";
import { requireOrg } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { memberships, orgs } from "@handit/db";
import { setActiveOrgAction, signOutAction } from "@/app/actions/session";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const { userId, orgId } = await requireOrg();
  const mine = await db.select({ id: orgs.id, name: orgs.name })
    .from(memberships).innerJoin(orgs, eq(orgs.id, memberships.orgId))
    .where(eq(memberships.userId, userId));
  return (
    <div>
      <header style={{ display: "flex", gap: 12, padding: 12, borderBottom: "1px solid #ddd", alignItems: "center" }}>
        <strong>HandIt</strong>
        <form action={setActiveOrgAction} style={{ display: "flex", gap: 4 }}>
          <select name="orgId" defaultValue={orgId}>
            {mine.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
          <button type="submit">Switch</button>
        </form>
        <nav style={{ marginLeft: "auto", display: "flex", gap: 12 }}>
          <a href="/app/members">Members</a>
          <form action={signOutAction}><button type="submit">Sign out</button></form>
        </nav>
      </header>
      <main style={{ padding: 16 }}>{children}</main>
    </div>
  );
}
