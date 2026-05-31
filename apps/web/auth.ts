import NextAuth from "next-auth";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users, accounts, sessions, verificationTokens } from "@handit/db";
import { authConfig } from "@/auth.config";

const PLATFORM_ADMINS = (process.env.PLATFORM_ADMIN_EMAILS ?? "")
  .split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  adapter: DrizzleAdapter(db, {
    usersTable: users,
    accountsTable: accounts,
    sessionsTable: sessions,
    verificationTokensTable: verificationTokens,
  }),
  session: { strategy: "database", maxAge: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24 },
  events: {
    async createUser({ user }) {
      if (!user.id || !user.email) return;
      if (PLATFORM_ADMINS.includes(user.email.toLowerCase())) {
        await db.update(users).set({ isPlatformAdmin: true }).where(eq(users.id, user.id));
      }
    },
  },
  callbacks: {
    ...authConfig.callbacks,
    async session({ session, user }) {
      session.user.id = user.id;
      session.user.isPlatformAdmin = user.isPlatformAdmin ?? false;
      session.activeOrgId = session.activeOrgId ?? null;
      return session;
    },
  },
});
