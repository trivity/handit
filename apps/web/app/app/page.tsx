import { requireOrg } from "@/lib/auth-helpers";
export default async function AppHome() {
  const { role } = await requireOrg();
  return <p>Signed in. Your role here: <strong>{role}</strong>. (Agent UI arrives in Plan 3.)</p>;
}
