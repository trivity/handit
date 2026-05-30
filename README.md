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
