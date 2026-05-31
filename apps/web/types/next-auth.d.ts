import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    activeOrgId: string | null;
    user: { id: string; isPlatformAdmin: boolean } & DefaultSession["user"];
  }
}

declare module "@auth/core/adapters" {
  interface AdapterUser {
    isPlatformAdmin: boolean;
  }
  interface AdapterSession {
    activeOrgId: string | null;
  }
}
