import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/lib/db";
import { sessions } from "@handit/db";
import { acceptInvite } from "@/lib/invites";

export default async function AcceptInvite({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  if (!token) redirect("/login");
  const store = await cookies();
  store.set("handit_invite", token, { httpOnly: true, sameSite: "lax", maxAge: 60 * 30, path: "/" });
  const session = await auth();
  if (!session?.user) redirect(`/login?callbackUrl=/invite/accept?token=${token}`);

  // Do all the work that can legitimately fail inside the try. Crucially, the
  // success `redirect("/app")` is NOT in here: next/navigation's redirect()
  // signals by THROWING a NEXT_REDIRECT error, so a redirect inside this try
  // would be caught below and rendered as an error page instead of navigating.
  let error: string | null = null;
  try {
    const m = await acceptInvite(db, token, session.user.id, session.user.email!);
    const sToken = store.get("authjs.session-token")?.value ?? store.get("__Secure-authjs.session-token")?.value;
    if (sToken) await db.update(sessions).set({ activeOrgId: m.orgId }).where(eq(sessions.sessionToken, sToken));
    store.delete("handit_invite");
  } catch (e) {
    error = (e as Error).message;
  }

  if (error) {
    return <main style={{ maxWidth: 480, margin: "4rem auto" }}><h1>Invite problem</h1><p>{error}</p></main>;
  }

  // Outside the try → the thrown NEXT_REDIRECT propagates and actually navigates.
  redirect("/app");
}
