# HandIt — Plan 2: Auth + Tenancy — Design

- **Date:** 2026-05-30
- **Status:** Approved design, pre-implementation
- **Author:** oz@travis.chat (with Claude)
- **Builds on:** Plan 1 (Scaffold + DB). Branch `plan2-auth-tenancy` stacks on `plan1-scaffold-db`.

## Overview

Plan 2 is the second of five slices for the HandIt voice-meeting-agent (see `2026-05-29-handit-voice-meeting-agent-design.md`). It delivers authentication and multi-tenant access control: users sign in, orgs exist, people belong to orgs via memberships, owners invite teammates, and every data access is scoped to the caller's active org. It does NOT build the agent/dashboard product UI — that is Plan 3. Plan 2 ends at a working login, a protected (near-empty) app shell, and enforced tenancy.

## Decisions log

| # | Decision | Choice |
|---|----------|--------|
| 1 | Onboarding model | Self-signup; team invites in v1 |
| 2 | Email delivery | Resend |
| 3 | Sign-in methods | Google OAuth + magic-link (passwordless); no passwords |
| 4 | Session strategy | Auth.js **database sessions**, 7-day rolling, revocable |
| 5 | Tenancy model | **Membership table** — a user can belong to many orgs; session has an active org |
| 6 | Auth stack | Auth.js (NextAuth v5) + Drizzle adapter + our own membership/invite layer |
| 7 | `oz@travis.chat` | **Platform super-admin**, **passwordless** (Google/magic-link). Granted via env allowlist, never a stored password |

**Security note (carried from the design conversation):** No password is stored anywhere for any account — the app is passwordless. The password value shared in chat is unused and should be treated as compromised (it entered a transcript) and rotated by the user; it appears nowhere in this system.

## Section 1 — Schema changes (migration `0001`)

Modifies Plan 1's `packages/db/src/schema.ts`. Greenfield (no production data), so column drops are safe.

**Reshape `user`:**
- Drop `org_id`, drop `role` (both move to `membership`).
- Add `email_verified timestamptz` and `image text` (required by the Auth.js adapter).
- Add `is_platform_admin boolean not null default false`.
- Keep `id` (uuid), `email` (unique, notNull), `name`, `created_at`.

**New Auth.js adapter tables** (wired to `@auth/drizzle-adapter`):

| Table | Purpose | Key columns |
|-------|---------|-------------|
| `account` | OAuth provider links — stores Google `refresh_token` (reused later to rotate Google access tokens for tool calls) | user_id→user, type, provider, provider_account_id, refresh_token, access_token, expires_at, token_type, scope, id_token, session_state; PK(provider, provider_account_id) |
| `session` | DB sessions (revocable) | `session_token` (PK), user_id→user, expires; **+ `active_org_id` uuid→org (our extension, nullable)** |
| `verification_token` | magic-link tokens | identifier (email), token, expires; PK(identifier, token) |

**New tenancy tables:**

| Table | Key columns |
|-------|-------------|
| `membership` | id, user_id→user, org_id→org, role `$type<UserRole>`, created_at · **UNIQUE(user_id, org_id)** |
| `invite` | id, org_id→org, email, role `$type<UserRole>`, token (unique), status `$type<InviteStatus>`, invited_by→user, expires_at, created_at |

- New enum in `@handit/shared`: `INVITE_STATUSES = ["pending", "accepted", "revoked", "expired"]` + `InviteStatus` type.
- `active_org_id` on `session` = which org this session is currently acting in (org-switcher updates it).
- Unaffected: `agent_instance` / `brief` / `meeting` / `usage_event` / `proposed_action` keep their own `org_id` (the tenant key). Membership only gates *which* orgs a user may act in. `meeting.created_by → user.id` remains valid.

## Section 2 — Auth flows

```
/login ──Google OR magic-link──▶ Auth.js + Drizzle adapter (creates user row + session)
                                       │
                               post-auth resolver
                    ┌──────────────────┴───────────────────────┐
            pending invite token?                          no invite token
              │ yes                                              │
   validate: token valid + not expired + status=pending    has ≥1 membership?
            + authed email == invite.email             ┌────────┴─────────┐
              │ pass                                  yes                 no (fresh signup)
   create membership(user, invite.org, invite.role)   │                   │
   invite.status = accepted                      → dashboard        → onboarding: name org
   session.active_org_id = invite.org            (active_org set)    → create org
              │                                                      → membership(user, org, OWNER)
        → dashboard                                                  → active_org = new org
```

- **Providers:** Auth.js Google OAuth + Email/magic-link (the Email provider's `sendVerificationRequest` calls the Resend API). Session strategy `database`.
- **Provisioning happens post-auth in app logic, not in the adapter.** The adapter only creates the bare `user` + `session`. A resolver then branches on invite-token-present vs fresh signup, so both paths are deterministic. The invite token rides through sign-in via a short-lived cookie set when the user hits `/invite/accept?token=…`.
- **Platform-admin grant:** the same post-auth resolver sets `is_platform_admin = true` (idempotent) when the signed-in email is in the `PLATFORM_ADMIN_EMAILS` env allowlist.
- **Security on accept:** the authenticated email must equal `invite.email` (case-insensitive). A leaked link cannot be redeemed by a different account. Invite must be `pending` and unexpired.
- **Sign-out:** Auth.js `signOut` deletes the session row.
- **Revocation (member removal):** owner removes a member → delete `membership(user, org)` AND delete that user's sessions whose `active_org_id = org`. Access dies immediately (DB sessions). A multi-org user who had that org active is re-routed to login/switch.

## Section 3 — Invite subsystem

- **Create invite** (owner of active org only): input `email` + `role`. Generate a crypto-random `token` (32-byte base64url). Store `invite(org, email, role, token, status=pending, invited_by, expires_at = now + 7d)`. Guards: caller must be owner; reject if the email is already a member of this org; if a pending invite for that email+org already exists, replace/resend rather than duplicate. Send via Resend (`…/invite/accept?token=…`, React Email template).
- **Accept** (per Section 2): token valid + `pending` + unexpired + authed email matches → `membership` created, `invite.status = accepted`.
- **Expiry — lazy, no cron:** on any accept attempt past `expires_at`, flip to `expired` and reject. A background sweep can be added later.
- **Member management (owner UI):**
  - Members list (membership ⋈ user): name, email, role, joined. Members may *view*; only owners *manage*.
  - Pending invites list: email, role, sent, expires → **revoke** (status=revoked) or **resend** (new token + expiry, re-email).
  - Remove member: delete membership + kill that user's sessions for the org.
- **Last-owner protection (hard rule):** an org must always keep ≥1 owner. Block removing (or later demoting) the last owner; an owner cannot remove themselves if they are the last owner.
- **Authorization summary:** only `owner` may invite / remove / revoke / resend. Role changes on existing members are deferred (the invite carries the role).

## Section 4 — Tenancy enforcement + route protection

**Server helper stack** (every protected surface goes through these):

| Helper | Returns / does |
|--------|----------------|
| `requireAuth()` | `{ userId, email }` or redirect `/login` |
| `requireOrg()` | resolves `session.active_org_id` → verifies `membership(user, activeOrg)` exists → returns `{ userId, orgId, role }`; no/invalid org → redirect to onboarding/switcher |
| `requireRole('owner')` | `requireOrg()` + assert role; else 403 |
| `requirePlatformAdmin()` | `requireAuth()` + assert `is_platform_admin`; else 404/403 |

- **Tenant-scoped query pattern (safe-by-default):** a `packages/db` tenant helper where data-access functions take `orgId` as the first argument and always bake `eq(table.org_id, orgId)`. The active `orgId` always comes from `requireOrg()`, never from client input. No raw cross-tenant queries. (Postgres RLS is later hardening, per the Plan 1 carry-forward.)
- **Active-org resolution:** `requireOrg` reads `session.active_org_id`; if null but the user has memberships → default to the most-recent membership and persist; if 0 memberships → onboarding. Org-switcher = server action `setActiveOrg(orgId)` → verify membership → update `session.active_org_id`.
- **Route protection:** Next.js `middleware.ts` via Auth.js — a coarse gate on `/app/*` (authenticated, or redirect to `/login`). Fine-grained org/role checks live in server components and actions through the helpers above. Defense in depth: middleware answers "logged in?", helpers answer "member of this org? right role?".

## Section 5 — Surfaces, testing, scope

**Platform-admin seeding (the `oz@travis.chat` request):**
- `user.is_platform_admin boolean not null default false`.
- `PLATFORM_ADMIN_EMAILS` env var (comma-separated allowlist). `oz@travis.chat` is placed in `.env` (gitignored); `.env.example` documents the variable name only. The post-auth resolver idempotently grants the flag when the signed-in email is in the allowlist.
- No password is stored. `oz@travis.chat` signs in via Google or magic-link like everyone else.
- `requirePlatformAdmin()` gates admin surfaces.

**Surfaces (routes):**
- `/login` — Google + magic-link.
- `/invite/accept?token=…` — sets token cookie → sign-in → accept.
- `/onboarding` — fresh signup names their org.
- `/app` — protected shell: active-org display + org-switcher + sign-out (real content is Plan 3).
- `/app/members` — owner: members list, invite form, pending invites, remove/revoke/resend.
- `/app/admin` — platform-admin only, minimal: list all orgs (proves the flag works). Catalog management is Plan 3.
- Server actions: `createOrg`, `createInvite`, `acceptInvite`, `removeMember`, `revokeInvite`, `resendInvite`, `setActiveOrg`.

**Testing — weighted to security:**
- **Highest rigor:** tenancy isolation (user A cannot read org B's data; `requireOrg` rejects non-members), invite email-match enforcement, last-owner protection, session revocation on member removal, role guards (a member cannot invite), platform-admin gating.
- Unit: token generation + lazy-expiry, the provisioning-resolver branches (fresh vs invite), active-org resolution.
- Integration: sign-in → provision → dashboard; invite → accept → membership; org-switch; remove-member → session killed.
- Email: **mock Resend** in tests (assert the invite email is built with the correct link and token); never send real mail in tests.

**Out of scope (YAGNI):** role changes on existing members · platform-admin catalog UI + cross-org support tooling beyond a basic org list (→ Plan 3) · password authentication · SSO/SAML · 2FA/MFA/SCIM · background expiry sweep (lazy expiry only) · billing / seat limits · audit log.

## Environment additions (new env vars)

Documented in `.env.example` (values live only in `.env`, gitignored):
- `AUTH_SECRET` — Auth.js session/JWT signing secret.
- `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` — Google OAuth credentials.
- `RESEND_API_KEY` — Resend API key (invite + magic-link email).
- `EMAIL_FROM` — verified sender address for Resend.
- `PLATFORM_ADMIN_EMAILS` — comma-separated platform-admin allowlist.
- `AUTH_URL` / `NEXTAUTH_URL` — app base URL for callbacks.

## Open flags
- Plan 2 stacks on Plan 1's branch. When Plan 1's PR merges to `main`, rebase `plan2-auth-tenancy` onto `main`.
- Google OAuth requires a configured consent screen + authorized redirect URIs; Resend requires a verified sending domain. These are external setup steps the user performs (the plan will call them out as prerequisites).
