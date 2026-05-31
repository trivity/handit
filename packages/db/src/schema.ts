import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  numeric,
  jsonb,
  boolean,
  primaryKey,
  unique,
} from "drizzle-orm/pg-core";
import type {
  UserRole,
  InviteStatus,
  MeetingStatus,
  Speaker,
  ToolProvider,
  UsageType,
  RiskLevel,
  ActionStatus,
} from "@handit/shared";

export const orgs = pgTable("org", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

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
    type: text("type").$type<"oauth" | "oidc" | "email" | "webauthn">().notNull(),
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
  activeOrgId: uuid("activeOrgId").references(() => orgs.id),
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
  provider: text("provider").$type<ToolProvider>().notNull(),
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
  status: text("status").$type<MeetingStatus>().notNull().default("scheduled"),
  startedAt: timestamp("started_at", { withTimezone: true }),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const transcriptTurns = pgTable("transcript_turn", {
  id: uuid("id").primaryKey().defaultRandom(),
  meetingId: uuid("meeting_id").notNull().references(() => meetings.id),
  speaker: text("speaker").$type<Speaker>().notNull(),
  text: text("text").notNull(),
  tsStart: numeric("ts_start"),
  tsEnd: numeric("ts_end"),
  seq: integer("seq").notNull(),
});

export const usageEvents = pgTable("usage_event", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id),
  meetingId: uuid("meeting_id").references(() => meetings.id),
  type: text("type").$type<UsageType>().notNull(),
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
  tool: text("tool").$type<ToolProvider>().notNull(),
  toolCall: jsonb("tool_call").notNull(),
  risk: text("risk").$type<RiskLevel>().notNull(),
  status: text("status").$type<ActionStatus>().notNull().default("pending"),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  decidedBy: uuid("decided_by").references(() => users.id),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  executedAt: timestamp("executed_at", { withTimezone: true }),
  result: jsonb("result"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
