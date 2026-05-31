import type { NextAuthConfig } from "next-auth";
import Google from "next-auth/providers/google";
import Resend from "next-auth/providers/resend";

export const authConfig = {
  providers: [
    Google({
      authorization: { params: { prompt: "consent", access_type: "offline", response_type: "code" } },
    }),
    Resend(process.env.EMAIL_FROM ? { from: process.env.EMAIL_FROM } : {}),
  ],
  pages: { signIn: "/login" },
  callbacks: {
    authorized({ auth, request: { nextUrl } }) {
      const isLoggedIn = !!auth?.user;
      const isProtected = nextUrl.pathname.startsWith("/app");
      if (isProtected) return isLoggedIn;
      return true;
    },
  },
} satisfies NextAuthConfig;
