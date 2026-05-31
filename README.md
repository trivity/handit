# HandIt

Role-defined AI employees that join meetings and execute work.

## Dev setup

1. `pnpm install`
2. `pnpm db:up` — start local Postgres (Docker)
3. `cp .env.example .env`
4. `pnpm db:migrate` — apply schema
5. `pnpm --filter @handit/web dev` — web on :3000
6. `pnpm --filter @handit/worker dev` — worker on :4000

## Test

`pnpm test` — runs all package + app tests (needs Postgres up).

## Auth (Plan 2)

Set the auth env vars (see `.env.example`): `AUTH_SECRET`, `AUTH_GOOGLE_ID/SECRET`, `AUTH_RESEND_KEY`, `EMAIL_FROM`, `PLATFORM_ADMIN_EMAILS`. Generate `AUTH_SECRET` with `npx auth secret`.

- `/login` — Google or magic-link sign-in
- First sign-in with no invite → `/onboarding` (name your workspace)
- Owners invite teammates at `/app/members`
- `oz@travis.chat` (in `PLATFORM_ADMIN_EMAILS`) is a platform admin → `/app/admin`
