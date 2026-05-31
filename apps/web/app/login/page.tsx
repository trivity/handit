import { signIn } from "@/auth";

export default function Login() {
  return (
    <main style={{ maxWidth: 360, margin: "5rem auto", display: "grid", gap: 16 }}>
      <h1>Sign in to HandIt</h1>
      <form action={async () => { "use server"; await signIn("google", { redirectTo: "/app" }); }}>
        <button type="submit">Continue with Google</button>
      </form>
      <form action={async (fd: FormData) => { "use server"; await signIn("resend", { email: String(fd.get("email")), redirectTo: "/app" }); }}>
        <input name="email" type="email" placeholder="you@work.com" required />
        <button type="submit">Email me a magic link</button>
      </form>
    </main>
  );
}
