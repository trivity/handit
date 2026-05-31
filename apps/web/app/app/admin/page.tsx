import { requirePlatformAdmin } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { orgs } from "@handit/db";

export default async function Admin() {
  await requirePlatformAdmin();
  const all = await db.select().from(orgs);
  return (
    <section><h2>All orgs ({all.length})</h2>
      <ul>{all.map((o) => <li key={o.id}>{o.name} — {o.id}</li>)}</ul>
    </section>
  );
}
