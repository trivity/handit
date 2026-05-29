# HandIt — Plan 1: Scaffold + Database — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up the HandIt monorepo with a booting web app, a booting worker service, and the complete Postgres schema applied via migrations — all test-covered.

**Architecture:** pnpm-workspace monorepo. `apps/web` (Next.js, App Router) is the stateless web tier. `apps/worker` (Node HTTP service) is the stateful meeting worker (just a health endpoint in this plan). `packages/db` holds the Drizzle schema + migration tooling shared by both. `packages/shared` holds cross-cutting TypeScript enums/types. Local Postgres runs via Docker Compose so tests are deterministic.

**Tech Stack:** TypeScript, pnpm workspaces, Next.js (App Router), Node `http`, Drizzle ORM + drizzle-kit, postgres.js driver, Vitest, Docker Compose (Postgres 16).

---

## File structure created by this plan

```
handit/
├── package.json                 # root, workspace scripts
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── .gitignore
├── .env.example
├── docker-compose.yml           # local Postgres 16
├── vitest.config.ts             # root test config (projects)
├── packages/
│   ├── shared/
│   │   ├── package.json
│   │   └── src/types.ts         # shared enums + literal unions
│   └── db/
│       ├── package.json
│       ├── drizzle.config.ts
│       ├── src/schema.ts        # ALL tables (spec Section 2)
│       ├── src/client.ts        # db connection factory
│       ├── src/migrate.ts       # migration runner
│       ├── drizzle/             # generated SQL migrations
│       └── tests/schema.test.ts # asserts migrations apply + tables exist
└── apps/
    ├── worker/
    │   ├── package.json
    │   ├── tsconfig.json
    │   ├── src/server.ts        # http server, /health
    │   └── tests/health.test.ts
    └── web/
        ├── package.json
        ├── tsconfig.json
        ├── next.config.ts
        ├── app/api/health/route.ts
        └── tests/health.test.ts
```

Responsibilities:
- `packages/shared/src/types.ts` — single source of truth for enum string unions (status, risk, provider, etc.). Imported by `db` and both apps.
- `packages/db/src/schema.ts` — every table from the spec. One file; it is the data contract.
- `packages/db/src/client.ts` — builds a Drizzle client from a connection string. No side effects on import.
- `packages/db/src/migrate.ts` — runs SQL migrations against a connection string. Callable from CLI and tests.
- `apps/worker/src/server.ts` — minimal long-lived HTTP server. Grows into the meeting worker in Plan 4.
- `apps/web/app/api/health/route.ts` — Next.js route handler proving the web tier boots.

---

## Task 1: Initialize the monorepo root

**Files:**
- Create: `package.json`
- Create: `pnpm-workspace.yaml`
- Create: `tsconfig.base.json`
- Create: `.gitignore`

- [ ] **Step 1: Initialize git**

Run:
```bash
git init
```
Expected: `Initialized empty Git repository in .../handit/.git/`

- [ ] **Step 2: Create `pnpm-workspace.yaml`**

```yaml
packages:
  - "apps/*"
  - "packages/*"
```

- [ ] **Step 3: Create root `package.json`**

```json
{
  "name": "handit",
  "private": true,
  "type": "module",
  "engines": { "node": ">=20" },
  "scripts": {
    "db:up": "docker compose up -d",
    "db:down": "docker compose down",
    "db:generate": "pnpm --filter @handit/db generate",
    "db:migrate": "pnpm --filter @handit/db migrate",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "pnpm -r exec tsc --noEmit"
  },
  "devDependencies": {
    "typescript": "^5.6.0",
    "vitest": "^2.1.0",
    "@types/node": "^20.16.0"
  }
}
```

- [ ] **Step 4: Create `tsconfig.base.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2022"],
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "declaration": true,
    "composite": false,
    "forceConsistentCasingInFileNames": true
  }
}
```

- [ ] **Step 5: Create `.gitignore`**

```gitignore
node_modules/
dist/
.next/
.env
.env.local
*.log
.DS_Store
coverage/
packages/db/drizzle/meta/_journal.json.bak
```

- [ ] **Step 6: Install root dev deps**

Run:
```bash
pnpm install
```
Expected: lockfile created, no workspace packages yet (warnings about empty globs are OK).

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "chore: initialize pnpm monorepo root"
```

---

## Task 2: Local Postgres + environment template

**Files:**
- Create: `docker-compose.yml`
- Create: `.env.example`

- [ ] **Step 1: Create `docker-compose.yml`**

```yaml
services:
  db:
    image: postgres:16
    restart: unless-stopped
    environment:
      POSTGRES_USER: handit
      POSTGRES_PASSWORD: handit
      POSTGRES_DB: handit
    ports:
      - "5432:5432"
    volumes:
      - handit_pgdata:/var/lib/postgresql/data
volumes:
  handit_pgdata:
```

- [ ] **Step 2: Create `.env.example`**

```dotenv
# Postgres
DATABASE_URL=postgres://handit:handit@localhost:5432/handit

# Worker
WORKER_PORT=4000
```

- [ ] **Step 3: Start Postgres and verify it is reachable**

Run:
```bash
docker compose up -d
docker compose exec db pg_isready -U handit
```
Expected: `/var/run/postgresql:5432 - accepting connections`

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "chore: add local postgres compose and env template"
```

---

## Task 3: Shared types package

**Files:**
- Create: `packages/shared/package.json`
- Create: `packages/shared/src/types.ts`

- [ ] **Step 1: Create `packages/shared/package.json`**

```json
{
  "name": "@handit/shared",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "main": "src/types.ts",
  "exports": { ".": "./src/types.ts" }
}
```

- [ ] **Step 2: Create `packages/shared/src/types.ts`**

```ts
export const USER_ROLES = ["owner", "member"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const MEETING_STATUSES = [
  "scheduled",
  "joining",
  "live",
  "ended",
  "failed",
] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];

export const SPEAKERS = ["human", "agent"] as const;
export type Speaker = (typeof SPEAKERS)[number];

export const TOOL_PROVIDERS = [
  "meta_ads",
  "google_ads",
  "gmail",
  "gcal",
] as const;
export type ToolProvider = (typeof TOOL_PROVIDERS)[number];

export const USAGE_TYPES = [
  "llm_tokens",
  "stt_minutes",
  "tts_chars",
  "meeting_minutes",
  "tool_call",
] as const;
export type UsageType = (typeof USAGE_TYPES)[number];

export const RISK_LEVELS = ["low", "high"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const ACTION_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "executing",
  "done",
  "failed",
] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];
```

- [ ] **Step 3: Install (wire workspace)**

Run:
```bash
pnpm install
```
Expected: `@handit/shared` recognized as a workspace package.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "feat(shared): add cross-cutting enum types"
```

---

## Task 4: Database package — Drizzle schema

**Files:**
- Create: `packages/db/package.json`
- Create: `packages/db/tsconfig.json`
- Create: `packages/db/drizzle.config.ts`
- Create: `packages/db/src/client.ts`
- Create: `packages/db/src/schema.ts`

- [ ] **Step 1: Create `packages/db/package.json`**

```json
{
  "name": "@handit/db",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "main": "src/schema.ts",
  "exports": {
    ".": "./src/schema.ts",
    "./client": "./src/client.ts",
    "./migrate": "./src/migrate.ts"
  },
  "scripts": {
    "generate": "drizzle-kit generate",
    "migrate": "tsx src/migrate.ts"
  },
  "dependencies": {
    "@handit/shared": "workspace:*",
    "drizzle-orm": "^0.36.0",
    "postgres": "^3.4.4"
  },
  "devDependencies": {
    "drizzle-kit": "^0.28.0",
    "tsx": "^4.19.0"
  }
}
```

- [ ] **Step 2: Create `packages/db/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "include": ["src", "tests", "drizzle.config.ts"]
}
```

- [ ] **Step 3: Create `packages/db/src/schema.ts`**

```ts
import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  numeric,
  jsonb,
} from "drizzle-orm/pg-core";

export const orgs = pgTable("org", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable("user", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id),
  email: text("email").notNull().unique(),
  name: text("name"),
  role: text("role").notNull().default("member"), // UserRole
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const agentTemplates = pgTable("agent_template", {
  id: uuid("id").primaryKey().defaultRandom(),
  roleKey: text("role_key").notNull(), // e.g. "marketing"
  name: text("name").notNull(),        // e.g. "Emma"
  personaPrompt: text("persona_prompt").notNull(),
  defaultVoiceId: text("default_voice_id"),
  defaultTools: jsonb("default_tools").notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const agentInstances = pgTable("agent_instance", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id),
  templateId: uuid("template_id").notNull().references(() => agentTemplates.id),
  displayName: text("display_name").notNull(),
  voiceId: text("voice_id"),
  enabledTools: jsonb("enabled_tools").notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const briefs = pgTable("brief", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id),
  agentInstanceId: uuid("agent_instance_id").notNull().references(() => agentInstances.id),
  title: text("title").notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const toolConnections = pgTable("tool_connection", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id),
  provider: text("provider").notNull(), // ToolProvider
  accessToken: text("access_token").notNull(),   // encrypted at app layer
  refreshToken: text("refresh_token"),           // encrypted at app layer
  scopes: text("scopes"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  accountRef: text("account_ref"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const meetings = pgTable("meeting", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id),
  agentInstanceId: uuid("agent_instance_id").notNull().references(() => agentInstances.id),
  briefId: uuid("brief_id").references(() => briefs.id),
  meetUrl: text("meet_url").notNull(),
  recallBotId: text("recall_bot_id"),
  status: text("status").notNull().default("scheduled"), // MeetingStatus
  startedAt: timestamp("started_at", { withTimezone: true }),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const transcriptTurns = pgTable("transcript_turn", {
  id: uuid("id").primaryKey().defaultRandom(),
  meetingId: uuid("meeting_id").notNull().references(() => meetings.id),
  speaker: text("speaker").notNull(), // Speaker
  text: text("text").notNull(),
  tsStart: numeric("ts_start"),
  tsEnd: numeric("ts_end"),
  seq: integer("seq").notNull(),
});

export const usageEvents = pgTable("usage_event", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id),
  meetingId: uuid("meeting_id").references(() => meetings.id),
  type: text("type").notNull(), // UsageType
  qty: integer("qty").notNull(),
  model: text("model"),
  costEstimate: numeric("cost_estimate"),
  ts: timestamp("ts", { withTimezone: true }).notNull().defaultNow(),
});

export const proposedActions = pgTable("proposed_action", {
  id: uuid("id").primaryKey().defaultRandom(),
  meetingId: uuid("meeting_id").notNull().references(() => meetings.id),
  orgId: uuid("org_id").notNull().references(() => orgs.id),
  description: text("description").notNull(),
  tool: text("tool").notNull(),       // ToolProvider
  toolCall: jsonb("tool_call").notNull(),
  risk: text("risk").notNull(),       // RiskLevel
  status: text("status").notNull().default("pending"), // ActionStatus
  idempotencyKey: text("idempotency_key").notNull().unique(),
  decidedBy: uuid("decided_by").references(() => users.id),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  executedAt: timestamp("executed_at", { withTimezone: true }),
  result: jsonb("result"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
```

- [ ] **Step 4: Create `packages/db/src/client.ts`**

```ts
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";

export function createDb(connectionString: string) {
  const sql = postgres(connectionString, { max: 10 });
  const db = drizzle(sql, { schema });
  return { db, sql };
}

export type Database = ReturnType<typeof createDb>["db"];
```

- [ ] **Step 5: Create `packages/db/drizzle.config.ts`**

```ts
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgres://handit:handit@localhost:5432/handit",
  },
});
```

- [ ] **Step 6: Install package deps**

Run:
```bash
pnpm install
```
Expected: drizzle-orm, postgres, drizzle-kit, tsx installed under `@handit/db`.

- [ ] **Step 7: Generate the initial migration**

Run:
```bash
pnpm --filter @handit/db generate
```
Expected: a new SQL file under `packages/db/drizzle/` (e.g. `0000_*.sql`) containing `CREATE TABLE` statements for all 10 tables, plus `packages/db/drizzle/meta/`.

- [ ] **Step 8: Commit**

```bash
git add -A
git commit -m "feat(db): add drizzle schema and initial migration"
```

---

## Task 5: Migration runner + schema test (TDD)

**Files:**
- Create: `packages/db/src/migrate.ts`
- Create: `packages/db/tests/schema.test.ts`
- Create: `vitest.config.ts` (root)

- [ ] **Step 1: Create root `vitest.config.ts`**

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/**/tests/**/*.test.ts", "apps/**/tests/**/*.test.ts"],
    environment: "node",
    hookTimeout: 30000,
    testTimeout: 30000,
  },
});
```

- [ ] **Step 2: Write the failing test `packages/db/tests/schema.test.ts`**

```ts
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import postgres from "postgres";
import { runMigrations } from "../src/migrate.js";

const URL = process.env.DATABASE_URL ?? "postgres://handit:handit@localhost:5432/handit";
const sql = postgres(URL, { max: 1 });

const EXPECTED_TABLES = [
  "org", "user", "agent_template", "agent_instance", "brief",
  "tool_connection", "meeting", "transcript_turn", "usage_event", "proposed_action",
];

describe("database migrations", () => {
  beforeAll(async () => {
    await runMigrations(URL);
  });
  afterAll(async () => {
    await sql.end();
  });

  it("creates every spec table", async () => {
    const rows = await sql<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public'
    `;
    const names = rows.map((r) => r.table_name);
    for (const t of EXPECTED_TABLES) {
      expect(names).toContain(t);
    }
  });

  it("enforces the proposed_action idempotency unique constraint", async () => {
    const dup = sql`
      SELECT COUNT(*) FROM information_schema.table_constraints
      WHERE table_name = 'proposed_action' AND constraint_type = 'UNIQUE'
    `;
    const [{ count }] = await dup;
    expect(Number(count)).toBeGreaterThanOrEqual(1);
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run:
```bash
pnpm vitest run packages/db/tests/schema.test.ts
```
Expected: FAIL — `runMigrations` is not exported / module `../src/migrate.js` not found.

- [ ] **Step 4: Implement `packages/db/src/migrate.ts`**

```ts
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

export async function runMigrations(connectionString: string): Promise<void> {
  const sql = postgres(connectionString, { max: 1 });
  const db = drizzle(sql);
  await migrate(db, { migrationsFolder: resolve(__dirname, "../drizzle") });
  await sql.end();
}

// CLI entrypoint: `tsx src/migrate.ts`
const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is required");
    process.exit(1);
  }
  runMigrations(url)
    .then(() => {
      console.log("migrations applied");
      process.exit(0);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run:
```bash
docker compose up -d
pnpm vitest run packages/db/tests/schema.test.ts
```
Expected: PASS — both tests green (migrations apply against local Postgres, all tables present).

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat(db): add migration runner with schema test"
```

---

## Task 6: Worker service — health endpoint (TDD)

**Files:**
- Create: `apps/worker/package.json`
- Create: `apps/worker/tsconfig.json`
- Create: `apps/worker/src/server.ts`
- Create: `apps/worker/tests/health.test.ts`

- [ ] **Step 1: Create `apps/worker/package.json`**

```json
{
  "name": "@handit/worker",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/server.ts",
    "start": "tsx src/server.ts"
  },
  "dependencies": {
    "@handit/db": "workspace:*",
    "@handit/shared": "workspace:*"
  },
  "devDependencies": {
    "tsx": "^4.19.0"
  }
}
```

- [ ] **Step 2: Create `apps/worker/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "include": ["src", "tests"]
}
```

- [ ] **Step 3: Write the failing test `apps/worker/tests/health.test.ts`**

```ts
import { describe, it, expect, afterAll } from "vitest";
import { createServer } from "../src/server.js";

const server = createServer();

describe("worker health", () => {
  afterAll(() => server.close());

  it("responds 200 with ok status on /health", async () => {
    await new Promise<void>((r) => server.listen(0, r));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const res = await fetch(`http://127.0.0.1:${port}/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ status: "ok", service: "worker" });
  });
});
```

- [ ] **Step 4: Run the test to verify it fails**

Run:
```bash
pnpm vitest run apps/worker/tests/health.test.ts
```
Expected: FAIL — cannot find module `../src/server.js` / `createServer` not exported.

- [ ] **Step 5: Implement `apps/worker/src/server.ts`**

```ts
import { createServer as createHttpServer, type Server } from "node:http";

export function createServer(): Server {
  return createHttpServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", service: "worker" }));
      return;
    }
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
  });
}

const isMain = process.argv[1]?.endsWith("server.ts") || process.argv[1]?.endsWith("server.js");
if (isMain) {
  const port = Number(process.env.WORKER_PORT ?? 4000);
  createServer().listen(port, () => console.log(`worker listening on :${port}`));
}
```

- [ ] **Step 6: Run the test to verify it passes**

Run:
```bash
pnpm vitest run apps/worker/tests/health.test.ts
```
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat(worker): add http server with health endpoint"
```

---

## Task 7: Web app — Next.js scaffold + health route (TDD)

**Files:**
- Create: `apps/web/package.json`
- Create: `apps/web/tsconfig.json`
- Create: `apps/web/next.config.ts`
- Create: `apps/web/app/api/health/route.ts`
- Create: `apps/web/app/page.tsx`
- Create: `apps/web/tests/health.test.ts`

- [ ] **Step 1: Create `apps/web/package.json`**

```json
{
  "name": "@handit/web",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start"
  },
  "dependencies": {
    "@handit/db": "workspace:*",
    "@handit/shared": "workspace:*",
    "next": "^15.0.0",
    "react": "^18.3.1",
    "react-dom": "^18.3.1"
  },
  "devDependencies": {
    "@types/react": "^18.3.0",
    "@types/react-dom": "^18.3.0"
  }
}
```

- [ ] **Step 2: Create `apps/web/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "jsx": "preserve",
    "plugins": [{ "name": "next" }],
    "moduleResolution": "Bundler",
    "allowJs": true,
    "noEmit": true
  },
  "include": ["app", "tests", "next-env.d.ts", "next.config.ts"]
}
```

- [ ] **Step 3: Create `apps/web/next.config.ts`**

```ts
import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
};

export default config;
```

- [ ] **Step 4: Create `apps/web/app/page.tsx`**

```tsx
export default function Home() {
  return <main>HandIt</main>;
}
```

- [ ] **Step 5: Write the failing test `apps/web/tests/health.test.ts`**

The route handler is a pure function of a `Request`, so we test it directly without booting Next.

```ts
import { describe, it, expect } from "vitest";
import { GET } from "../app/api/health/route.js";

describe("web health route", () => {
  it("returns 200 with ok status", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ status: "ok", service: "web" });
  });
});
```

- [ ] **Step 6: Run the test to verify it fails**

Run:
```bash
pnpm vitest run apps/web/tests/health.test.ts
```
Expected: FAIL — module `../app/api/health/route.js` not found.

- [ ] **Step 7: Implement `apps/web/app/api/health/route.ts`**

```ts
export async function GET(): Promise<Response> {
  return Response.json({ status: "ok", service: "web" });
}
```

- [ ] **Step 8: Run the test to verify it passes**

Run:
```bash
pnpm vitest run apps/web/tests/health.test.ts
```
Expected: PASS.

- [ ] **Step 9: Install and verify the web app builds**

Run:
```bash
pnpm install
pnpm --filter @handit/web build
```
Expected: Next.js build completes; `/api/health` listed as a route.

- [ ] **Step 10: Commit**

```bash
git add -A
git commit -m "feat(web): scaffold next.js app with health route"
```

---

## Task 8: Full-suite verification + README

**Files:**
- Create: `README.md`

- [ ] **Step 1: Create `README.md`**

```markdown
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
```

- [ ] **Step 2: Run the entire test suite**

Run:
```bash
docker compose up -d
pnpm test
```
Expected: all tests pass — `packages/db`, `apps/worker`, `apps/web`.

- [ ] **Step 3: Typecheck the whole workspace**

Run:
```bash
pnpm typecheck
```
Expected: no type errors.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "docs: add README and verify full suite"
```

---

## Self-review notes

- **Spec coverage:** This plan implements the *foundation* for spec Section 1 (component skeleton: web + worker boot) and Section 2 (complete data model — all 10 tables, with the `idempotency_key` unique constraint that Section 4's safety model depends on). Auth (Section 5), the voice loop (Section 3), and the execution engine (Section 4) are explicitly deferred to Plans 2, 4, and 5.
- **Deferred-but-noted:** encryption of `tool_connection` tokens is a column-level concern handled at the app layer in Plan 2 (when OAuth is wired); the schema stores them as `text` and comments mark them. JWT/session config lands in Plan 2.
- **Type consistency:** enum string unions live only in `@handit/shared`; schema columns are `text` annotated with the matching type name. No drift between tasks.
- **No placeholders:** every step has runnable commands or complete code.
```