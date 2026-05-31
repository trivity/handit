import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/lib/db";
import { sessions } from "@handit/db";
import { acceptInvite } from "@/lib/invites";

const ERROR_COPY: Record<string, string> = {
  invite_not_found: "This invite link is not valid.",
  invite_not_pending: "This invite is no longer available.",
  invite_expired: "This invite has expired.",
  email_mismatch: "This invite was sent to a different email address. Sign in with that address to accept.",
};

export default async function AcceptInvite({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  if (!token) redirect("/login");
  const session = await auth();
  if (!session?.user) redirect(`/login?callbackUrl=${encodeURIComponent(`/invite/accept?token=${token}`)}`);

  let errorCode: string | null = null;
  try {
    const m = await acceptInvite(db, token, session.user.id, session.user.email!);
    const store = await cookies();
    const sToken = store.get("authjs.session-token")?.value ?? store.get("__Secure-authjs.session-token")?.value;
    if (sToken) await db.update(sessions).set({ activeOrgId: m.orgId }).where(eq(sessions.sessionToken, sToken));
  } catch (e) {
    errorCode = (e as Error).message;
  }
  if (errorCode) {
    return (
      <main style={{ maxWidth: 480, margin: "4rem auto" }}>
        <h1>Invite problem</h1>
        <p>{ERROR_COPY[errorCode] ?? "Something went wrong accepting this invite."}</p>
      </main>
    );
  }
  redirect("/app"); // OUTSIDE try so NEXT_REDIRECT propagates and navigates
}
