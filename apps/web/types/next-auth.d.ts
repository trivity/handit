import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    activeOrgId: string | null;
    user: { id: string; isPlatformAdmin: boolean } & DefaultSession["user"];
  }
}
