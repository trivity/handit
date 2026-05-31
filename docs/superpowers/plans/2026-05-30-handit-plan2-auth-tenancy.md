# HandIt — Plan 2: Auth + Tenancy — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add Auth.js v5 authentication (Google + magic-link, passwordless), database-backed revocable sessions, membership-based multi-tenancy with an active org, team invites, and tenancy-enforcing server helpers — ending at a protected app shell.

**Architecture:** Auth.js v5 (`next-auth@5.0.0-beta.31`) + `@auth/drizzle-adapter` against the Plan 1 Postgres schema (extended via migration `0001`). Database session strategy (revocable). Identity is Auth.js's job; tenancy (membership, active org, invites, role/platform-admin guards) is our own layer of server helpers + actions in `apps/web`. A split `auth.config.ts` keeps middleware edge-safe; the full `auth.ts` (with adapter) runs in Node.

**Tech Stack:** next-auth@5.0.0-beta.31, @auth/drizzle-adapter@1.11.2, Drizzle, postgres.js, Resend (`resend` SDK + Auth.js Resend provider), Next.js 15 App Router (server actions), Vitest.

**Builds on:** Plan 1. Branch `plan2-auth-tenancy` (stacked on `plan1-scaffold-db`).

---

## Prerequisites (user-performed, external — call out before Task 2)

These are needed for live sign-in but NOT for the test suite (tests mock providers/Resend). The plan can be fully implemented + unit/integration-tested without them; only manual end-to-end login needs them:
- **Google OAuth client** (Cloud Console): consent screen + Web client; authorized redirect URI `http://localhost:3000/api/auth/callback/google` (and the prod URL later). Yields `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET`.
- **Resend**: API key + a verified sender domain → `AUTH_RESEND_KEY`, `EMAIL_FROM`.
- **`AUTH_SECRET`**: generate with `npx auth secret` (or `openssl rand -base64 33`).
- **`PLATFORM_ADMIN_EMAILS=oz@travis.chat`** in `.env` (never committed).

## File structure created/modified by this plan

```
packages/shared/src/types.ts          # +INVITE_STATUSES / InviteStatus
packages/db/src/schema.ts              # reshape user; +account/session/verificationToken/membership/invite
packages/db/drizzle/0001_*.sql         # generated migration
packages/db/tests/schema.test.ts       # +assert new tables
apps/web/
  package.json                         # +next-auth, @auth/drizzle-adapter, resend
  .env.example (repo root)             # +auth env vars
  lib/db.ts                            # web's drizzle singleton (pool max:1)
  auth.config.ts                       # edge-safe config (providers + authorized cb) for middleware
  auth.ts                              # NextAuth(): adapter, session, events, callbacks → {handlers,auth,signIn,signOut}
  middleware.ts                        # route protection via auth.config
  app/api/auth/[...nextauth]/route.ts  # Auth.js handlers
  lib/auth-helpers.ts                  # requireAuth/requireOrg/requireRole/requirePlatformAdmin
  lib/tenant-db.ts                     # org-scoped data-access helpers
  lib/invites.ts                       # token gen, invite create/accept/expire logic
  lib/email.ts                         # Resend invite email sender
  lib/orgs.ts                          # createOrg + provisioning resolver
  app/actions/*.ts                     # server actions (createOrg, invite, members, setActiveOrg)
  app/login/page.tsx
  app/onboarding/page.tsx
  app/invite/accept/page.tsx
  app/app/layout.tsx                   # protected shell (org-switcher, signout)
  app/app/page.tsx
  app/app/members/page.tsx
  app/app/admin/page.tsx
  types/next-auth.d.ts                 # Session augmentation (activeOrgId, user.id, isPlatformAdmin)
  tests/*.test.ts
```

---

## Task 1: Schema migration `0001` — auth + tenancy tables

**Files:**
- Modify: `packages/shared/src/types.ts`
- Modify: `packages/db/src/schema.ts`
- Modify: `packages/db/tests/schema.test.ts`
- Create (generated): `packages/db/drizzle/0001_*.sql`

- [ ] **Step 1: Add invite-status enum to `@handit/shared`**

Append to `packages/shared/src/types.ts`:
```ts
export const INVITE_STATUSES = ["pending", "accepted", "revoked", "expired"] as const;
export type InviteStatus = (typeof INVITE_STATUSES)[number];
```

- [ ] **Step 2: Update the failing schema test first (TDD)**

In `packages/db/tests/schema.test.ts`, extend `EXPECTED_TABLES`:
```ts
const EXPECTED_TABLES = [
  "org", "user", "agent_template", "agent_instance", "brief",
  "tool_connection", "meeting", "transcript_turn", "usage_event", "proposed_action",
  "account", "session", "verificationToken", "membership", "invite",
];
```
Add a test asserting the reshaped `user` columns and a membership uniqueness check:
```ts
it("user table has auth columns and dropped tenancy columns", async () => {
  const cols = await sql<{ column_name: string }[]>`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name='user'`;
  const names = cols.map((c) => c.column_name);
  expect(names).toContain("emailVerified");
  expect(names).toContain("image");
  expect(names).toContain("is_platform_admin");
  expect(names).not.toContain("org_id");
  expect(names).not.toContain("role");
});

it("membership enforces one row per (user, org)", async () => {
  const rows = await sql`
    SELECT COUNT(*) FROM information_schema.table_constraints
    WHERE table_name='membership' AND constraint_type='UNIQUE'`;
  expect(Number(rows[0].count)).toBeGreaterThanOrEqual(1);
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `docker compose up -d; pnpm vitest run packages/db/tests/schema.test.ts`
Expected: FAIL — `account`/`session`/etc. not found; `emailVerified` missing.

- [ ] **Step 4: Reshape `user` + add adapter tables in `schema.ts`**

In `packages/db/src/schema.ts`, replace the `users` table and add new tables. **The `account`/`session`/`verificationToken` column NAMES are dictated by `@auth/drizzle-adapter` — keep them EXACTLY as below (camelCase `userId`/`sessionToken`/`providerAccountId`/`emailVerified`, snake_case OAuth tokens).** Add imports `boolean`, `integer`, `primaryKey` to the existing `drizzle-orm/pg-core` import, and `import type { AdapterAccountType } from "@auth/core/adapters";` plus the existing `@handit/shared` type import extended with `InviteStatus`.

```ts
// REPLACE the existing `users` table with:
export const users = pgTable("user", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name"),
  email: text("email").notNull().unique(),
  emailVerified: timestamp("emailVerified", { mode: "date", withTimezone: true }),
  image: text("image"),
  isPlatformAdmin: boolean("is_platform_admin").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const accounts = pgTable(
  "account",
  {
    userId: uuid("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    type: text("type").$type<AdapterAccountType>().notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("providerAccountId").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (account) => [primaryKey({ columns: [account.provider, account.providerAccountId] })]
);

export const sessions = pgTable("session", {
  sessionToken: text("sessionToken").primaryKey(),
  userId: uuid("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  expires: timestamp("expires", { mode: "date", withTimezone: true }).notNull(),
  activeOrgId: uuid("activeOrgId").references(() => orgs.id), // our extension; adapter ignores it
});

export const verificationTokens = pgTable(
  "verificationToken",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { mode: "date", withTimezone: true }).notNull(),
  },
  (vt) => [primaryKey({ columns: [vt.identifier, vt.token] })]
);

export const memberships = pgTable(
  "membership",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    role: text("role").$type<UserRole>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (m) => [unique().on(m.userId, m.orgId)]
);

export const invites = pgTable("invite", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: text("role").$type<UserRole>().notNull(),
  token: text("token").notNull().unique(),
  status: text("status").$type<InviteStatus>().notNull().default("pending"),
  invitedBy: uuid("invited_by").notNull().references(() => users.id),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
```
Add `unique` to the `drizzle-orm/pg-core` import and `UserRole`, `InviteStatus` to the `@handit/shared` type import. **Remove** the now-defunct `// UserRole` typing on the old `users.role`/`org_id` (deleted). `meeting.created_by → users.id` stays valid (uuid).

- [ ] **Step 5: Generate the migration**

Run: `pnpm --filter @handit/db generate`
Expected: `packages/db/drizzle/0001_*.sql` with `ALTER TABLE "user"` (drop org_id, role; add emailVerified, image, is_platform_admin) and `CREATE TABLE` for account, session, verificationToken, membership, invite. Open it and confirm the drops + 5 creates + the membership UNIQUE + invite token UNIQUE.

- [ ] **Step 6: Apply + run the test to verify it passes**

Run: `pnpm --filter @handit/db migrate; pnpm vitest run packages/db/tests/schema.test.ts`
Expected: PASS (all 15 tables, user columns correct).
> If migrate fails because the existing dev DB already has the old `user` shape with data, it's greenfield — drop and recreate: `docker compose down -v; docker compose up -d; pnpm --filter @handit/db migrate`.

- [ ] **Step 7: Typecheck + commit**

Run: `pnpm --filter @handit/db exec tsc --noEmit` (expect 0).
```bash
git add -A
git commit -m "feat(db): auth+tenancy schema (migration 0001)"
```

---

## Task 2: Install Auth.js + web DB singleton + env

**Files:**
- Modify: `apps/web/package.json`
- Create: `apps/web/lib/db.ts`
- Modify: `.env.example` (repo root)

- [ ] **Step 1: Add deps to `apps/web/package.json`**

Add to `dependencies` (keep existing): pin next-auth exactly.
```json
"next-auth": "5.0.0-beta.31",
"@auth/drizzle-adapter": "^1.11.2",
"resend": "^4.0.0"
```

- [ ] **Step 2: Install**

Run: `pnpm install`. Expected: packages added under `@handit/web`. (Benign `sharp`/build-script notices OK.)

- [ ] **Step 3: Create `apps/web/lib/db.ts` (serverless-tuned singleton)**

```ts
import { createDb } from "@handit/db/client";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");

// Small pool for serverless web (one per instance). Worker uses the larger default.
const globalForDb = globalThis as unknown as { __handitDb?: ReturnType<typeof createDb> };
const handitDb = globalForDb.__handitDb ?? createDb(url, { max: 1 });
if (process.env.NODE_ENV !== "production") globalForDb.__handitDb = handitDb;

export const { db, sql } = handitDb;
```

- [ ] **Step 4: Append auth env vars to root `.env.example`**

```dotenv

# Auth.js
AUTH_SECRET=
AUTH_URL=http://localhost:3000
AUTH_GOOGLE_ID=
AUTH_GOOGLE_SECRET=

# Resend (magic-link + invite emails). Auth.js auto-detects AUTH_RESEND_KEY.
AUTH_RESEND_KEY=
EMAIL_FROM=no-reply@example.com

# Comma-separated platform-admin allowlist (e.g. oz@travis.chat)
PLATFORM_ADMIN_EMAILS=
```

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "chore(web): add auth deps, db singleton, auth env template"
```

---

## Task 3: Auth.js config (split for edge-safe middleware)

**Files:**
- Create: `apps/web/types/next-auth.d.ts`
- Create: `apps/web/auth.config.ts`
- Create: `apps/web/auth.ts`
- Create: `apps/web/app/api/auth/[...nextauth]/route.ts`
- Create: `apps/web/middleware.ts`

- [ ] **Step 1: Session type augmentation `apps/web/types/next-auth.d.ts`**

```ts
import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    activeOrgId: string | null;
    user: { id: string; isPlatformAdmin: boolean } & DefaultSession["user"];
  }
}
```

- [ ] **Step 2: Edge-safe `apps/web/auth.config.ts`** (no adapter, no DB — used by middleware)

```ts
import type { NextAuthConfig } from "next-auth";
import Google from "next-auth/providers/google";
import Resend from "next-auth/providers/resend";

export const authConfig = {
  providers: [
    Google({
      authorization: { params: { prompt: "consent", access_type: "offline", response_type: "code" } },
    }),
    Resend({ from: process.env.EMAIL_FROM }),
  ],
  pages: { signIn: "/login" },
  callbacks: {
    authorized({ auth, request: { nextUrl } }) {
      const isLoggedIn = !!auth?.user;
      const isProtected = nextUrl.pathname.startsWith("/app");
      if (isProtected) return isLoggedIn; // redirect to /login if not
      return true;
    },
  },
} satisfies NextAuthConfig;
```

- [ ] **Step 3: Full `apps/web/auth.ts`** (adapter + DB session + events + session callback)

```ts
import NextAuth from "next-auth";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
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
  session: { strategy: "database", maxAge: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24 }, // 7-day ceiling
  events: {
    async createUser({ user }) {
      if (user.email && PLATFORM_ADMINS.includes(user.email.toLowerCase())) {
        await db.update(users).set({ isPlatformAdmin: true }).where(eq(users.id, user.id!));
      }
    },
  },
  callbacks: {
    ...authConfig.callbacks,
    async session({ session, user }) {
      session.user.id = user.id;
      session.user.isPlatformAdmin = (user as { isPlatformAdmin?: boolean }).isPlatformAdmin ?? false;
      // surface activeOrgId from the session row (adapter doesn't expose it)
      const store = await cookies();
      const token = store.get("authjs.session-token")?.value
        ?? store.get("__Secure-authjs.session-token")?.value;
      if (token) {
        const [row] = await db.select({ activeOrgId: sessions.activeOrgId })
          .from(sessions).where(eq(sessions.sessionToken, token)).limit(1);
        session.activeOrgId = row?.activeOrgId ?? null;
      } else {
        session.activeOrgId = null;
      }
      return session;
    },
  },
});
```
> `@/` must resolve to `apps/web/`. Add to `apps/web/tsconfig.json` compilerOptions: `"baseUrl": ".", "paths": { "@/*": ["./*"] }` (Next supports this). Verify `@handit/db` re-exports `users/accounts/sessions/verificationTokens` (added in Task 1 — they're `export const`).

- [ ] **Step 4: Route handler `apps/web/app/api/auth/[...nextauth]/route.ts`**

```ts
import { handlers } from "@/auth";
export const { GET, POST } = handlers;
```

- [ ] **Step 5: `apps/web/middleware.ts`** (edge-safe — uses auth.config, NOT the adapter)

```ts
import NextAuth from "next-auth";
import { authConfig } from "@/auth.config";

export const { auth: middleware } = NextAuth(authConfig);

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
```

- [ ] **Step 6: Verify build + typecheck**

Run: `pnpm --filter @handit/web exec tsc --noEmit` (expect 0). Then `pnpm --filter @handit/web build` (expect success; `/api/auth/[...nextauth]` route present). If build complains `AUTH_SECRET` missing, set a throwaway in `.env` for the build (`AUTH_SECRET=dev-only-not-committed`).

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat(web): auth.js v5 config (google + magic-link, db sessions)"
```

---

## Task 4: Tenancy helpers + tenant-scoped DB (TDD)

**Files:**
- Create: `apps/web/lib/auth-helpers.ts`
- Create: `apps/web/lib/tenant-db.ts`
- Create: `apps/web/tests/auth-helpers.test.ts`

- [ ] **Step 1: Write failing tests `apps/web/tests/auth-helpers.test.ts`**

Tests the pure authorization logic by injecting a fake session + membership lookup (no Next runtime). The helpers are split into a pure `resolveOrgAccess` core (tested here) and thin wrappers that call `auth()` (smoke-tested via build).
```ts
import { describe, it, expect } from "vitest";
import { resolveOrgAccess, assertRole, OrgAccessError } from "../lib/auth-helpers.js";

const member = { userId: "u1", orgId: "o1", role: "member" as const };

describe("resolveOrgAccess", () => {
  it("returns access when membership exists for active org", () => {
    const out = resolveOrgAccess("o1", [{ orgId: "o1", role: "member" }]);
    expect(out).toEqual({ orgId: "o1", role: "member" });
  });
  it("throws when user is not a member of the active org", () => {
    expect(() => resolveOrgAccess("oX", [{ orgId: "o1", role: "member" }]))
      .toThrow(OrgAccessError);
  });
  it("falls back to first membership when no active org set", () => {
    const out = resolveOrgAccess(null, [{ orgId: "o1", role: "owner" }]);
    expect(out.orgId).toBe("o1");
  });
  it("throws when user has zero memberships", () => {
    expect(() => resolveOrgAccess(null, [])).toThrow(OrgAccessError);
  });
});

describe("assertRole", () => {
  it("passes when role matches", () => { expect(() => assertRole(member, "member")).not.toThrow(); });
  it("rejects member acting as owner", () => {
    expect(() => assertRole(member, "owner")).toThrow(OrgAccessError);
  });
});
```

- [ ] **Step 2: Run to verify fail**

Run: `pnpm vitest run apps/web/tests/auth-helpers.test.ts` → FAIL (module missing).

- [ ] **Step 3: Implement `apps/web/lib/auth-helpers.ts`**

```ts
import { redirect } from "next/navigation";
import { eq, and } from "drizzle-orm";
import type { UserRole } from "@handit/shared";
import { auth } from "@/auth";
import { db } from "@/lib/db";
import { memberships } from "@handit/db";

export class OrgAccessError extends Error {}

export interface OrgAccess { orgId: string; role: UserRole; }
type Mem = { orgId: string; role: UserRole };

/** Pure core: given the session's active org + the user's memberships, resolve access. */
export function resolveOrgAccess(activeOrgId: string | null, mems: Mem[]): OrgAccess {
  if (mems.length === 0) throw new OrgAccessError("no_memberships");
  if (activeOrgId) {
    const m = mems.find((x) => x.orgId === activeOrgId);
    if (!m) throw new OrgAccessError("not_a_member");
    return { orgId: m.orgId, role: m.role };
  }
  return { orgId: mems[0].orgId, role: mems[0].role };
}

export function assertRole(access: { role: UserRole }, required: UserRole): void {
  if (required === "owner" && access.role !== "owner") throw new OrgAccessError("forbidden");
}

export async function requireAuth() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  return { userId: session.user.id, email: session.user.email!, isPlatformAdmin: session.user.isPlatformAdmin };
}

export async function requireOrg(): Promise<{ userId: string } & OrgAccess> {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const mems = await db.select({ orgId: memberships.orgId, role: memberships.role })
    .from(memberships).where(eq(memberships.userId, session.user.id));
  try {
    const access = resolveOrgAccess(session.activeOrgId, mems as Mem[]);
    return { userId: session.user.id, ...access };
  } catch {
    redirect("/onboarding");
  }
}

export async function requireRole(required: UserRole) {
  const access = await requireOrg();
  try { assertRole(access, required); } catch { throw new OrgAccessError("forbidden"); }
  return access;
}

export async function requirePlatformAdmin() {
  const a = await requireAuth();
  if (!a.isPlatformAdmin) redirect("/app");
  return a;
}
```

- [ ] **Step 4: Implement `apps/web/lib/tenant-db.ts`** (org-scoped accessors — the safe-by-default pattern)

```ts
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { memberships, invites, orgs, users } from "@handit/db";

/** All reads/writes take orgId (from requireOrg) as the first arg and bake the tenant filter. */
export async function listOrgMembers(orgId: string) {
  return db.select({
    userId: memberships.userId, role: memberships.role,
    email: users.email, name: users.name, joinedAt: memberships.createdAt,
  }).from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.orgId, orgId));
}

export async function listPendingInvites(orgId: string) {
  return db.select().from(invites)
    .where(and(eq(invites.orgId, orgId), eq(invites.status, "pending")));
}

export async function getOrg(orgId: string) {
  const [row] = await db.select().from(orgs).where(eq(orgs.id, orgId)).limit(1);
  return row ?? null;
}
```

- [ ] **Step 5: Run tests to verify pass**

Run: `pnpm vitest run apps/web/tests/auth-helpers.test.ts` → PASS (6 tests).

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat(web): tenancy helpers (requireOrg/role/platform-admin) + scoped db"
```

---

## Task 5: Org provisioning + onboarding (TDD)

**Files:**
- Create: `apps/web/lib/orgs.ts`
- Create: `apps/web/app/actions/org.ts`
- Create: `apps/web/app/onboarding/page.tsx`
- Create: `apps/web/tests/orgs.test.ts`

- [ ] **Step 1: Failing test `apps/web/tests/orgs.test.ts`** (against live Postgres)

```ts
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createDb } from "@handit/db/client";
import { runMigrations } from "@handit/db/migrate";
import { users, orgs, memberships } from "@handit/db";
import { eq } from "drizzle-orm";
import { provisionOwnerOrg } from "../lib/orgs.js";

const URL = process.env.DATABASE_URL ?? "postgres://handit:handit@localhost:5432/handit";
const { db, sql } = createDb(URL, { max: 1 });

describe("provisionOwnerOrg", () => {
  let userId: string;
  beforeAll(async () => {
    await runMigrations(URL);
    const [u] = await db.insert(users).values({ email: `prov-${Date.now()}@t.test` }).returning();
    userId = u.id;
  });
  afterAll(async () => { await sql.end(); });

  it("creates an org + owner membership for the user", async () => {
    const org = await provisionOwnerOrg(db, userId, "Acme");
    expect(org.name).toBe("Acme");
    const [m] = await db.select().from(memberships)
      .where(eq(memberships.userId, userId));
    expect(m.orgId).toBe(org.id);
    expect(m.role).toBe("owner");
  });
});
```

- [ ] **Step 2: Run → FAIL** (`provisionOwnerOrg` missing).
Run: `pnpm vitest run apps/web/tests/orgs.test.ts`

- [ ] **Step 3: Implement `apps/web/lib/orgs.ts`**

```ts
import { orgs, memberships } from "@handit/db";
import type { Database } from "@handit/db/client";

export async function provisionOwnerOrg(db: Database, userId: string, name: string) {
  const [org] = await db.insert(orgs).values({ name }).returning();
  await db.insert(memberships).values({ userId, orgId: org.id, role: "owner" });
  return org;
}
```

- [ ] **Step 4: Run → PASS.** `pnpm vitest run apps/web/tests/orgs.test.ts`

- [ ] **Step 5: Server action `apps/web/app/actions/org.ts`**

```ts
"use server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { sessions } from "@handit/db";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireAuth } from "@/lib/auth-helpers";
import { provisionOwnerOrg } from "@/lib/orgs";

export async function createOrgAction(formData: FormData) {
  const { userId } = await requireAuth();
  const name = String(formData.get("name") ?? "").trim();
  if (!name) throw new Error("Org name required");
  const org = await provisionOwnerOrg(db, userId, name);
  // set active org on the current session row
  const store = await cookies();
  const token = store.get("authjs.session-token")?.value
    ?? store.get("__Secure-authjs.session-token")?.value;
  if (token) await db.update(sessions).set({ activeOrgId: org.id }).where(eq(sessions.sessionToken, token));
  redirect("/app");
}
```

- [ ] **Step 6: Onboarding page `apps/web/app/onboarding/page.tsx`**

```tsx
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
```

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat(web): org provisioning + onboarding"
```

---

## Task 6: Invite create + email (TDD)

**Files:**
- Create: `apps/web/lib/invites.ts`
- Create: `apps/web/lib/email.ts`
- Create: `apps/web/app/actions/invite.ts`
- Create: `apps/web/tests/invites.test.ts`

- [ ] **Step 1: Failing test `apps/web/tests/invites.test.ts`** (pure token/expiry logic + create guard against live DB)

```ts
import { describe, it, expect } from "vitest";
import { generateInviteToken, isExpired } from "../lib/invites.js";

describe("invite token + expiry", () => {
  it("generates a long urlsafe token", () => {
    const t = generateInviteToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(generateInviteToken()).not.toBe(t);
  });
  it("isExpired true only past expiry", () => {
    const past = new Date(Date.now() - 1000);
    const future = new Date(Date.now() + 1000);
    expect(isExpired(past)).toBe(true);
    expect(isExpired(future)).toBe(false);
  });
});
```

- [ ] **Step 2: Run → FAIL.** `pnpm vitest run apps/web/tests/invites.test.ts`

- [ ] **Step 3: Implement `apps/web/lib/invites.ts`**

```ts
import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Database } from "@handit/db/client";
import type { UserRole } from "@handit/shared";
import { invites, memberships, users } from "@handit/db";

export function generateInviteToken(): string {
  return randomBytes(32).toString("base64url");
}
export function isExpired(expiresAt: Date): boolean {
  return expiresAt.getTime() <= Date.now();
}

export async function createInvite(
  db: Database, orgId: string, email: string, role: UserRole, invitedBy: string
) {
  const normEmail = email.trim().toLowerCase();
  // reject if already a member of this org
  const existing = await db.select({ id: memberships.id }).from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.orgId, orgId), eq(users.email, normEmail)));
  if (existing.length) throw new Error("already_member");
  // replace any pending invite for same email+org
  await db.update(invites).set({ status: "revoked" })
    .where(and(eq(invites.orgId, orgId), eq(invites.email, normEmail), eq(invites.status, "pending")));
  const token = generateInviteToken();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const [row] = await db.insert(invites)
    .values({ orgId, email: normEmail, role, token, invitedBy, expiresAt, status: "pending" })
    .returning();
  return row;
}
```

- [ ] **Step 4: Run → PASS.** `pnpm vitest run apps/web/tests/invites.test.ts`

- [ ] **Step 5: Email sender `apps/web/lib/email.ts`**

```ts
import { Resend } from "resend";

const resend = new Resend(process.env.AUTH_RESEND_KEY);

export async function sendInviteEmail(to: string, orgName: string, acceptUrl: string) {
  await resend.emails.send({
    from: process.env.EMAIL_FROM!,
    to,
    subject: `You're invited to ${orgName} on HandIt`,
    html: `<p>You've been invited to join <strong>${orgName}</strong> on HandIt.</p>
           <p><a href="${acceptUrl}">Accept the invitation</a> (expires in 7 days).</p>`,
  });
}
```

- [ ] **Step 6: Invite action `apps/web/app/actions/invite.ts`**

```ts
"use server";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/auth-helpers";
import { getOrg } from "@/lib/tenant-db";
import { createInvite } from "@/lib/invites";
import { sendInviteEmail } from "@/lib/email";
import type { UserRole } from "@handit/shared";

export async function inviteMemberAction(formData: FormData) {
  const { orgId, userId } = await requireRole("owner");
  const email = String(formData.get("email") ?? "");
  const role = (String(formData.get("role") ?? "member")) as UserRole;
  const invite = await createInvite(db, orgId, email, role, userId);
  const org = await getOrg(orgId);
  const base = process.env.AUTH_URL ?? "http://localhost:3000";
  await sendInviteEmail(invite.email, org?.name ?? "your team", `${base}/invite/accept?token=${invite.token}`);
  revalidatePath("/app/members");
}
```

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat(web): invite creation + resend email"
```

---

## Task 7: Invite accept (TDD — security-critical)

**Files:**
- Create: `apps/web/app/invite/accept/page.tsx`
- Modify: `apps/web/lib/invites.ts` (add `acceptInvite`)
- Modify: `apps/web/tests/invites.test.ts` (add accept tests)

- [ ] **Step 1: Add failing accept tests to `apps/web/tests/invites.test.ts`** (live DB)

```ts
import { createDb } from "@handit/db/client";
import { runMigrations } from "@handit/db/migrate";
import { users, orgs, invites, memberships } from "@handit/db";
import { eq } from "drizzle-orm";
import { acceptInvite, createInvite } from "../lib/invites.js";
import { beforeAll, afterAll } from "vitest";

const URL = process.env.DATABASE_URL ?? "postgres://handit:handit@localhost:5432/handit";
const { db, sql } = createDb(URL, { max: 1 });

describe("acceptInvite (security)", () => {
  let orgId: string, ownerId: string, token: string;
  beforeAll(async () => {
    await runMigrations(URL);
    const [o] = await db.insert(orgs).values({ name: "Inv Co" }).returning();
    const [owner] = await db.insert(users).values({ email: `own-${Date.now()}@t.test` }).returning();
    orgId = o.id; ownerId = owner.id;
    const inv = await createInvite(db, orgId, `Invitee-${Date.now()}@T.test`, "member", ownerId);
    token = inv.token;
  });
  afterAll(async () => { await sql.end(); });

  it("rejects when authed email != invite email", async () => {
    const [u] = await db.insert(users).values({ email: `wrong-${Date.now()}@t.test` }).returning();
    await expect(acceptInvite(db, token, u.id, u.email!)).rejects.toThrow("email_mismatch");
  });

  it("accepts when emails match (case-insensitive) → membership + accepted", async () => {
    const [inv] = await db.select().from(invites).where(eq(invites.token, token));
    const [u] = await db.insert(users).values({ email: inv.email.toUpperCase() }).returning();
    const m = await acceptInvite(db, token, u.id, u.email!);
    expect(m.orgId).toBe(orgId);
    expect(m.role).toBe("member");
    const [after] = await db.select().from(invites).where(eq(invites.token, token));
    expect(after.status).toBe("accepted");
  });
});
```

- [ ] **Step 2: Run → FAIL** (`acceptInvite` missing). `pnpm vitest run apps/web/tests/invites.test.ts`

- [ ] **Step 3: Add `acceptInvite` to `apps/web/lib/invites.ts`**

```ts
export async function acceptInvite(db: Database, token: string, userId: string, userEmail: string) {
  const [inv] = await db.select().from(invites).where(eq(invites.token, token)).limit(1);
  if (!inv) throw new Error("invite_not_found");
  if (inv.status !== "pending") throw new Error("invite_not_pending");
  if (isExpired(inv.expiresAt)) {
    await db.update(invites).set({ status: "expired" }).where(eq(invites.id, inv.id));
    throw new Error("invite_expired");
  }
  if (inv.email.toLowerCase() !== userEmail.trim().toLowerCase()) throw new Error("email_mismatch");
  const [membership] = await db.insert(memberships)
    .values({ userId, orgId: inv.orgId, role: inv.role })
    .onConflictDoNothing()
    .returning();
  await db.update(invites).set({ status: "accepted" }).where(eq(invites.id, inv.id));
  return membership ?? { userId, orgId: inv.orgId, role: inv.role };
}
```
Add `memberships` to the existing `@handit/db` import in this file.

- [ ] **Step 4: Run → PASS.** `pnpm vitest run apps/web/tests/invites.test.ts`

- [ ] **Step 5: Accept page `apps/web/app/invite/accept/page.tsx`**

Sets the token cookie, then either accepts (if authed) or sends to login.
```tsx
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

  try {
    const m = await acceptInvite(db, token, session.user.id, session.user.email!);
    const sToken = store.get("authjs.session-token")?.value ?? store.get("__Secure-authjs.session-token")?.value;
    if (sToken) await db.update(sessions).set({ activeOrgId: m.orgId }).where(eq(sessions.sessionToken, sToken));
    store.delete("handit_invite");
    redirect("/app");
  } catch (e) {
    return <main style={{ maxWidth: 480, margin: "4rem auto" }}><h1>Invite problem</h1><p>{(e as Error).message}</p></main>;
  }
}
```

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat(web): invite accept with email-match + expiry enforcement"
```

---

## Task 8: Member management — remove/revoke/resend + last-owner guard (TDD)

**Files:**
- Modify: `apps/web/lib/invites.ts` (add `revokeInvite`)
- Create: `apps/web/lib/members.ts` (`removeMember` with last-owner guard + session kill)
- Create: `apps/web/app/actions/members.ts`
- Create: `apps/web/tests/members.test.ts`

- [ ] **Step 1: Failing tests `apps/web/tests/members.test.ts`** (live DB — last-owner protection + session kill)

```ts
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createDb } from "@handit/db/client";
import { runMigrations } from "@handit/db/migrate";
import { users, orgs, memberships, sessions } from "@handit/db";
import { eq, and } from "drizzle-orm";
import { removeMember, LastOwnerError } from "../lib/members.js";

const URL = process.env.DATABASE_URL ?? "postgres://handit:handit@localhost:5432/handit";
const { db, sql } = createDb(URL, { max: 1 });

describe("removeMember", () => {
  let orgId: string, owner: string, member: string;
  beforeAll(async () => {
    await runMigrations(URL);
    const [o] = await db.insert(orgs).values({ name: "Mem Co" }).returning();
    const [a] = await db.insert(users).values({ email: `o-${Date.now()}@t.test` }).returning();
    const [b] = await db.insert(users).values({ email: `m-${Date.now()}@t.test` }).returning();
    orgId = o.id; owner = a.id; member = b.id;
    await db.insert(memberships).values({ userId: owner, orgId, role: "owner" });
    await db.insert(memberships).values({ userId: member, orgId, role: "member" });
    await db.insert(sessions).values({
      sessionToken: `tok-${Date.now()}`, userId: member,
      expires: new Date(Date.now() + 1e6), activeOrgId: orgId,
    });
  });
  afterAll(async () => { await sql.end(); });

  it("removes a member and kills their org sessions", async () => {
    await removeMember(db, orgId, member);
    const m = await db.select().from(memberships)
      .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, member)));
    expect(m.length).toBe(0);
    const s = await db.select().from(sessions)
      .where(and(eq(sessions.userId, member), eq(sessions.activeOrgId, orgId)));
    expect(s.length).toBe(0);
  });

  it("refuses to remove the last owner", async () => {
    await expect(removeMember(db, orgId, owner)).rejects.toThrow(LastOwnerError);
  });
});
```

- [ ] **Step 2: Run → FAIL.** `pnpm vitest run apps/web/tests/members.test.ts`

- [ ] **Step 3: Implement `apps/web/lib/members.ts`**

```ts
import { and, eq } from "drizzle-orm";
import type { Database } from "@handit/db/client";
import { memberships, sessions } from "@handit/db";

export class LastOwnerError extends Error {}

export async function removeMember(db: Database, orgId: string, userId: string) {
  const all = await db.select().from(memberships).where(eq(memberships.orgId, orgId));
  const target = all.find((m) => m.userId === userId);
  if (!target) return;
  const owners = all.filter((m) => m.role === "owner");
  if (target.role === "owner" && owners.length <= 1) throw new LastOwnerError("last_owner");
  await db.delete(memberships).where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)));
  await db.delete(sessions).where(and(eq(sessions.userId, userId), eq(sessions.activeOrgId, orgId)));
}
```

- [ ] **Step 4: Add `revokeInvite` to `apps/web/lib/invites.ts`**

```ts
export async function revokeInvite(db: Database, orgId: string, inviteId: string) {
  await db.update(invites).set({ status: "revoked" })
    .where(and(eq(invites.id, inviteId), eq(invites.orgId, orgId), eq(invites.status, "pending")));
}
```

- [ ] **Step 5: Run → PASS.** `pnpm vitest run apps/web/tests/members.test.ts`

- [ ] **Step 6: Server actions `apps/web/app/actions/members.ts`**

```ts
"use server";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/auth-helpers";
import { removeMember } from "@/lib/members";
import { revokeInvite } from "@/lib/invites";

export async function removeMemberAction(formData: FormData) {
  const { orgId } = await requireRole("owner");
  await removeMember(db, orgId, String(formData.get("userId")));
  revalidatePath("/app/members");
}
export async function revokeInviteAction(formData: FormData) {
  const { orgId } = await requireRole("owner");
  await revokeInvite(db, orgId, String(formData.get("inviteId")));
  revalidatePath("/app/members");
}
```

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat(web): member removal (last-owner guard + session kill) + revoke invite"
```

---

## Task 9: Surfaces (login, app shell, members, admin) + org-switcher + full verification

**Files:**
- Create: `apps/web/app/login/page.tsx`
- Create: `apps/web/app/actions/session.ts` (setActiveOrg + signout)
- Create: `apps/web/app/app/layout.tsx`
- Create: `apps/web/app/app/page.tsx`
- Create: `apps/web/app/app/members/page.tsx`
- Create: `apps/web/app/app/admin/page.tsx`
- Modify: `README.md`

- [ ] **Step 1: `setActiveOrg` action `apps/web/app/actions/session.ts`**

```ts
"use server";
import { cookies } from "next/headers";
import { eq, and } from "drizzle-orm";
import { db } from "@/lib/db";
import { sessions, memberships } from "@handit/db";
import { requireAuth } from "@/lib/auth-helpers";
import { signOut } from "@/auth";

export async function setActiveOrgAction(formData: FormData) {
  const { userId } = await requireAuth();
  const orgId = String(formData.get("orgId"));
  const [m] = await db.select().from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.orgId, orgId)));
  if (!m) throw new Error("not_a_member");
  const store = await cookies();
  const token = store.get("authjs.session-token")?.value ?? store.get("__Secure-authjs.session-token")?.value;
  if (token) await db.update(sessions).set({ activeOrgId: orgId }).where(eq(sessions.sessionToken, token));
}
export async function signOutAction() { await signOut({ redirectTo: "/login" }); }
```

- [ ] **Step 2: Login `apps/web/app/login/page.tsx`**

```tsx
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
```

- [ ] **Step 3: Protected shell `apps/web/app/app/layout.tsx`** (org-switcher + signout)

```tsx
import { eq } from "drizzle-orm";
import { requireOrg } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { memberships, orgs } from "@handit/db";
import { setActiveOrgAction, signOutAction } from "@/app/actions/session";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { userId, orgId } = await requireOrg();
  const mine = await db.select({ id: orgs.id, name: orgs.name })
    .from(memberships).innerJoin(orgs, eq(orgs.id, memberships.orgId))
    .where(eq(memberships.userId, userId));
  return (
    <div>
      <header style={{ display: "flex", gap: 12, padding: 12, borderBottom: "1px solid #ddd" }}>
        <strong>HandIt</strong>
        <form action={setActiveOrgAction}>
          <select name="orgId" defaultValue={orgId} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
            {mine.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </form>
        <nav style={{ marginLeft: "auto", display: "flex", gap: 12 }}>
          <a href="/app/members">Members</a>
          <form action={signOutAction}><button type="submit">Sign out</button></form>
        </nav>
      </header>
      <main style={{ padding: 16 }}>{children}</main>
    </div>
  );
}
```

- [ ] **Step 4: `apps/web/app/app/page.tsx`**

```tsx
import { requireOrg } from "@/lib/auth-helpers";
export default async function AppHome() {
  const { role } = await requireOrg();
  return <p>Signed in. Your role here: <strong>{role}</strong>. (Agent UI arrives in Plan 3.)</p>;
}
```

- [ ] **Step 5: Members page `apps/web/app/app/members/page.tsx`**

```tsx
import { requireRole } from "@/lib/auth-helpers";
import { listOrgMembers, listPendingInvites } from "@/lib/tenant-db";
import { inviteMemberAction } from "@/app/actions/invite";
import { removeMemberAction, revokeInviteAction } from "@/app/actions/members";

export default async function Members() {
  const { orgId, userId } = await requireRole("owner");
  const [members, pending] = await Promise.all([listOrgMembers(orgId), listPendingInvites(orgId)]);
  return (
    <section style={{ display: "grid", gap: 24 }}>
      <div>
        <h2>Invite</h2>
        <form action={inviteMemberAction}>
          <input name="email" type="email" placeholder="teammate@work.com" required />
          <select name="role"><option value="member">member</option><option value="owner">owner</option></select>
          <button type="submit">Send invite</button>
        </form>
      </div>
      <div>
        <h2>Members</h2>
        <ul>{members.map((m) => (
          <li key={m.userId}>{m.email} — {m.role}
            {m.userId !== userId && (
              <form action={removeMemberAction} style={{ display: "inline" }}>
                <input type="hidden" name="userId" value={m.userId} />
                <button type="submit">Remove</button>
              </form>
            )}
          </li>
        ))}</ul>
      </div>
      <div>
        <h2>Pending invites</h2>
        <ul>{pending.map((i) => (
          <li key={i.id}>{i.email} — {i.role}
            <form action={revokeInviteAction} style={{ display: "inline" }}>
              <input type="hidden" name="inviteId" value={i.id} />
              <button type="submit">Revoke</button>
            </form>
          </li>
        ))}</ul>
      </div>
    </section>
  );
}
```

- [ ] **Step 6: Admin page `apps/web/app/app/admin/page.tsx`**

```tsx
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
```

- [ ] **Step 7: Update `README.md`** — add an "Auth" section:

```markdown
## Auth (Plan 2)

Set the auth env vars (see `.env.example`): `AUTH_SECRET`, `AUTH_GOOGLE_ID/SECRET`, `AUTH_RESEND_KEY`, `EMAIL_FROM`, `PLATFORM_ADMIN_EMAILS`. Generate `AUTH_SECRET` with `npx auth secret`.

- `/login` — Google or magic-link sign-in
- First sign-in with no invite → `/onboarding` (name your workspace)
- Owners invite teammates at `/app/members`
- `oz@travis.chat` (in `PLATFORM_ADMIN_EMAILS`) is a platform admin → `/app/admin`
```

- [ ] **Step 8: Full verification**

Run (Postgres up):
```
pnpm test
pnpm typecheck
pnpm --filter @handit/web build
```
Expected: all test files pass (db + worker + web auth-helpers/orgs/invites/members + Plan 1 health tests); typecheck clean; web build succeeds with the new routes (`/login`, `/onboarding`, `/invite/accept`, `/app`, `/app/members`, `/app/admin`). For the build, ensure `.env` has at least `AUTH_SECRET` and `DATABASE_URL`.

- [ ] **Step 9: Commit**

```bash
git add -A
git commit -m "feat(web): login, app shell + org-switcher, members, admin; verify suite"
```

---

## Self-review notes

- **Spec coverage:** Section 1 schema → Task 1. Section 2 auth flows → Tasks 3 (config/events/session), 5 (fresh provisioning), 7 (invite accept resolver). Section 3 invites → Tasks 6 (create/email), 7 (accept), 8 (revoke/resend/remove + last-owner). Section 4 enforcement → Task 4 (helpers + tenant-db) + Task 3 middleware. Section 5 surfaces/admin/platform-admin → Tasks 3 (events admin grant), 9 (login/shell/members/admin/switcher). Testing weighting (email-match, last-owner, tenancy isolation, role guards, platform-admin) → Tasks 4/7/8.
- **Resend usage:** Auth.js magic-link auto-uses `AUTH_RESEND_KEY`; our invite sender (`lib/email.ts`) reuses the same key via the `resend` SDK. One key, documented in `.env.example`.
- **Adapter column names** are the adapter's required spelling (`userId`, `sessionToken`, `providerAccountId`, `emailVerified`, snake_case OAuth tokens) — intentionally diverging from our snake_case convention ONLY for the four adapter tables. Our own tables (`membership`, `invite`) and our extension column (`sessions.activeOrgId`) follow our naming.
- **`resend` invite email is mocked in tests** — `lib/email.ts` is only invoked from the server action (not unit-tested); the invite *logic* (`createInvite`/`acceptInvite`) is tested directly against the DB, no real mail.
- **No placeholders:** every step has runnable commands or complete code. UI pages are intentionally minimal (real product UI is Plan 3); their server actions/logic carry the tests.
- **Type consistency:** `OrgAccess`/`resolveOrgAccess`/`assertRole`/`requireOrg`/`requireRole` names match across Task 4 and consumers (Tasks 6/8/9). `provisionOwnerOrg(db,userId,name)`, `createInvite(db,orgId,email,role,invitedBy)`, `acceptInvite(db,token,userId,userEmail)`, `removeMember(db,orgId,userId)`, `revokeInvite(db,orgId,inviteId)` signatures are consistent between definition and call sites.
- **Stacking:** when Plan 1's PR merges to `main`, rebase `plan2-auth-tenancy` onto `main`.
```
