import { requireAuth } from "@/lib/auth-helpers";
import { createOrgAction } from "@/app/actions/org";

export default async function Onboarding() {
  await requireAuth();
  return (
    <main style={{ maxWidth: 420, margin: "4rem auto" }}>
      <h1>Name your workspace</h1>
      <form action={createOrgAction}>
        <input name="name" placeholder="Acme Inc" required />
        <button type="submit">Create</button>
      </form>
    </main>
  );
}
