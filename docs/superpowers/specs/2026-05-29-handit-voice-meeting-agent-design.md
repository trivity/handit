# HandIt — Voice Meeting Agent (v1 Slice) — Design

- **Date:** 2026-05-29
- **Status:** Approved design, pre-implementation
- **Author:** oz@travis.chat (with Claude)

## Overview

HandIt is a SaaS that provides businesses with role-defined AI "employees" (project manager, CTO, marketer, frontend dev, backend dev). Clients pick one or more agents, give them company/position context, talk with them, and the agents execute work. Billing is a monthly fee plus usage (token) charges.

This is a large platform composed of seven independent subsystems:

1. Auth + tenancy
2. Agent catalog + role definitions
3. Knowledge ingestion (RAG)
4. Conversation engine (text)
5. Task execution
6. Voice / meeting integration
7. Billing + metering

This document specs **the first buildable slice only: a voice meeting agent.** Each remaining subsystem will get its own spec → plan → build cycle.

### The v1 slice, in one sentence

A marketing agent ("Emma") joins a Google Meet, holds a turn-based voice conversation (Deepgram STT → Claude Sonnet 4.6 → Cartesia/ElevenLabs TTS, transported via Recall.ai), informed by a paste-in brief. After the call, it autonomously executes ad/email/calendar actions, with a risk-classifier routing high-risk actions to human approval.

## Decisions log

| # | Decision | Choice |
|---|----------|--------|
| 1 | Where to start | Voice/meeting first — a thin vertical slice all the way to a live call |
| 2 | Interaction model | Turn-based talk-back (~1–1.5s reply gap). Not full real-time duplex |
| 3 | Meeting join infra | Meeting-bot service (Recall.ai) — abstracts join + audio I/O |
| 4 | Brains | Deepgram streaming STT · Claude Sonnet 4.6 · Cartesia (or ElevenLabs Flash) TTS |
| 5 | Agents per call | One agent per call |
| 6 | Knowledge | Persona + paste-in brief (no RAG in v1) |
| 7 | Platform | Google Meet first |
| 8 | Post-call behavior | Full execution, bounded — autonomous + guardrails, risk-classifier gates high-risk to approval |
| 9 | Flagship role | Marketing ("Emma") — tools: Meta/Google Ads, Gmail, Calendar, reporting |
| A | Architecture | Web app (Next.js/Vercel) + dedicated persistent meeting-worker container + Postgres |

## Section 1 — Components & stack

```
                    ┌─────────────────────────────┐
   client browser ──┤  WEB APP  (Next.js/Vercel)   │
                    │  login · pick+config agent   │
                    │  brief form · "start mtg"    │
                    │  approval dashboard · usage  │
                    └───────┬───────────▲──────────┘
                  POST start │           │ read status/transcript/queue
                            ▼           │
                    ┌───────────────────┴──────────┐        ┌──────────────┐
                    │  MEETING WORKER (container)   │◀──ws──▶│  Recall.ai   │──▶ Google Meet
                    │  turn-taking state machine    │ audio  └──────────────┘
                    │  Deepgram STT → Claude → TTS  │
                    │  logs transcript, emits actions│
                    └───────┬───────────────────────┘
                            │ proposed actions
                            ▼
                    ┌──────────────────────────────┐       ┌──────────────────────┐
                    │  EXECUTION ENGINE             │──────▶│ TOOLS: Meta/Google   │
                    │  risk-classify (Haiku 4.5)    │       │ Ads, Gmail, Calendar │
                    │  low→run · high→approval queue│       └──────────────────────┘
                    └───────┬──────────────────────┘
                            ▼
                    ┌──────────────────────────────┐
                    │  POSTGRES + job queue         │
                    └──────────────────────────────┘
```

**Stack:**

- **Web:** Next.js (App Router) + TypeScript on Vercel. Auth.js for login. shadcn/ui for the dashboard. JWT sessions: ~15min access token + rotating refresh, ≤7-day session ceiling (per security policy).
- **Meeting worker:** Node + TypeScript, deployed as a persistent container (Fly.io or Railway) — **not** serverless. Recall.ai + Deepgram + Cartesia SDKs all have Node clients.
- **Database:** Postgres (Neon or Supabase). Job queue: BullMQ (Redis) or DB-backed for v1.

**Boundaries:** the web tier is stateless (fits Vercel). The worker is stateful and long-lived (holds the live call — a 30-minute meeting exceeds serverless execution limits). They communicate over HTTP to start a meeting and through Postgres for status/transcript/queue. The web app polls or uses SSE for live updates.

**Note:** Pipecat (Python voice-agent framework) was considered and dropped for v1. Turn-based interaction is a simple enough state machine to implement in Node and keep a single language. Reconsider Pipecat/Python only if we later move to full-duplex barge-in.

## Section 2 — Data model (Postgres)

```
org ──────────────┬─< user            (tenant + members)
                  ├─< agent_instance  (org's configured copy of a template)
                  ├─< brief           (paste-in context blocks)
                  ├─< tool_connection (OAuth creds, encrypted)
                  └─< meeting ─┬─< transcript_turn
                               ├─< usage_event
                               └─< proposed_action
agent_template (GLOBAL — authored by us, not org-scoped)
```

| Table | Key columns | Notes |
|-------|------------|-------|
| `org` | id, name, created_at | tenant root |
| `user` | id, org_id, email, name, role, created_at | Auth.js-backed. JWT ≤7d + refresh rotation |
| `agent_template` | id, role_key, name, persona_prompt, default_voice_id, default_tools(jsonb) | the catalog. Emma = `role_key:'marketing'`. We own it |
| `agent_instance` | id, org_id, template_id, display_name, voice_id, enabled_tools(jsonb) | client's picked + configured agent. Overrides template |
| `brief` | id, org_id, agent_instance_id, title, body(text), created_at | the paste-in company/project context |
| `tool_connection` | id, org_id, provider, access_token🔒, refresh_token🔒, scopes, expires_at, account_ref | **encrypted at rest**. provider ∈ meta_ads/google_ads/gmail/gcal |
| `meeting` | id, org_id, agent_instance_id, brief_id, meet_url, recall_bot_id, status, started_at, ended_at, created_by | status: scheduled→joining→live→ended/failed |
| `transcript_turn` | id, meeting_id, speaker, text, ts_start, ts_end, seq | speaker ∈ human/agent. The conversation log |
| `usage_event` | id, org_id, meeting_id, type, qty(int), model, cost_estimate(numeric), ts | append-only ledger → metering/billing |
| `proposed_action` | id, meeting_id, org_id, description, tool, tool_call(jsonb), risk, status, decided_by, decided_at, result(jsonb) | risk ∈ low/high. status: pending→approved/rejected→executing→done/failed |

**Key decisions:**

- `agent_template` (global, ours) vs `agent_instance` (org's config) split lets us ship and update catalog roles without touching client setups.
- `usage_event` is an append-only ledger. Every LLM token, STT minute, TTS char, and meeting minute is logged, so billing never has to recompute.
- `proposed_action` carries the structured `tool_call` plus `risk` and the approval state machine. It is the spine of the execution engine.
- Tool OAuth tokens are encrypted at rest and never logged.

## Section 3 — Meeting flow & turn-taking

**State machine** (the worker, per call):

```
JOINING → LISTENING ──(Deepgram endpoint: human stopped)──▶ THINKING
   ▲          ▲                                                 │
   │          │                                          (Claude streams)
   │          └──────────────── SPEAKING ◀───────────────────┘
   │                               │  TTS → inject to Meet
   │          (human speaks during speak = interrupt: stop TTS → LISTENING)
   └─ ENDED ◀── (human leaves / "we're done" / bot kicked)
```

**Flow:**

1. Web "Start meeting" → POST worker `/meetings/start {meetingId, meet_url, agent_instance, brief}`.
2. Worker → Recall.ai: send a bot to `meet_url` with real-time audio config (websocket out + audio injection). Store `recall_bot_id`. status = `joining`.
3. Bot joins. Handles the Meet waiting room (needs host to admit; surfaced to the web app if stuck). Worker opens the Recall audio websocket. status = `live`.
4. **Audio in** → Deepgram streaming STT. Endpointing detects end-of-turn → final transcript → `transcript_turn`.
5. **THINKING:** assemble context = `persona_prompt` + `brief.body` + running transcript → Claude Sonnet 4.6 (streaming).
6. **SPEAKING:** Claude text → Cartesia TTS (streaming chunks) → inject into Recall → plays in Meet → `transcript_turn(agent)`.
7. Interrupt: human speech mid-SPEAKING → VAD stops TTS → LISTENING. (Cheap barge-in, even in turn-based mode.)
8. Loop. Throughout, write `usage_event` (stt_minutes, llm_tokens, tts_chars, meeting_minutes).
9. **Call ends** → status = `ended` → **action-extraction pass**: one Claude call reads the full transcript + brief → a structured action list → `proposed_action` rows → handed to the execution engine.

**Key decision — actions are extracted post-call, not mid-call.** During the meeting the agent only converses. At the end, a separate extraction pass turns the transcript into structured actions. This matches the "have the conversation, then it executes" model and decouples talking from doing (cleaner and safer).

**Call-specific failure handling:**

- Bot can't join (bad URL or stuck in waiting room) → status = `failed`, web shows an "admit the bot" prompt.
- Audio websocket drops → auto-reconnect; if dead beyond a threshold → graceful end.
- LLM slow → inject a short filler ("one sec, pulling that up") so silence is not dead air.
- STT/TTS provider error → retry once → fallback message.

## Section 4 — Execution engine

```
proposed_action(s) ──▶ RISK CLASSIFIER ──┬─ low ──▶ execute now (autonomous)
                                          └─ high ─▶ pending ──▶ approval dashboard
                                                                  │ client approve/reject
                                                                  ▼
                                                              execute on approve
       all paths ──▶ tool adapter → provider API → status done/failed + result → notify client
```

**Risk classifier — deterministic rules first, LLM second, fail-safe to high.**

- A hard rule table runs before any LLM call: **money movement, spend/budget/bid change, external send, publish, and any delete are ALWAYS high.** Non-negotiable; the LLM cannot downgrade these.
- Haiku 4.5 classifies only what the rules did not catch. It may *escalate* to high, never demote.
- Unknown or unparseable action → **high** (safe default).

**Tool surface — Emma (marketing), v1:**

| Tool | Low (auto) | High (approval) |
|------|-----------|-----------------|
| Google/Meta Ads | read metrics, pull performance | change budget/bid, pause/launch campaign |
| Gmail | create draft | **send** |
| Google Calendar | create internal event | invite external attendees |
| Reporting | generate summary doc | — |

**Adapter interface** (each tool):

```ts
interface ToolAdapter {
  describe(): ToolDef;                              // → Claude tool definitions
  riskHints(call): 'low' | 'high' | undefined;      // static per-action hint
  execute(call, connection): Promise<ActionResult>; // calls provider with org creds
}
```

**Safety:**

- Every action and decision is audited in `proposed_action` (who approved, when, result, attempts).
- An idempotency key per action ensures retries never double-execute.
- A 30s "undo window" on sends (delayed dispatch) is cheap insurance. *(v1 optional.)*
- High-risk approvals expire after N hours, so stale actions don't fire later.

## Section 5 — Auth, tenancy, metering, testing

**Auth & tenancy:**

- Auth.js, Google OAuth primary (clients already live in Google) with an email fallback.
- JWT: ~15min access token + rotating refresh, ≤7-day session ceiling (security policy).
- Every row is org-scoped; the API filters all queries by `session.org_id`. Postgres RLS is a later hardening step.
- Roles: owner and member. The owner manages tool connections and billing.

**Metering & billing:**

- **v1 is metering only; Stripe is deferred.** The `usage_event` ledger captures LLM tokens, STT minutes, TTS chars, Recall meeting-minutes, and tool calls, surfaced in a usage dashboard with a cost estimate.
- The ledger is built billing-ready: `usage_event` maps cleanly to Stripe meter events when subscriptions + usage pricing are added (a later sub-project).

**Testing — weighted to the dangerous parts:**

- **Highest rigor:** the risk-classifier rule table (exhaustive — dangerous ops never downgrade), idempotency (no double-send), and the approval gate (high-risk never auto-fires).
- Unit: context assembly, action extraction, tool adapters (mocked providers).
- Integration: the worker state machine with simulated Recall/Deepgram/TTS events; the execution engine with mock tools.
- Eval set: transcripts → expected actions (mis-extraction means a wrong real action, so this matters).
- Manual smoke: a real Meet call on staging (irreplaceable). Turn latency measured against the ~1.5s budget.

## Out of scope (explicit YAGNI for this slice)

- Multi-agent panels in one call
- RAG / connected knowledge sources (paste-in brief only)
- Zoom / Microsoft Teams (Google Meet only)
- Stripe billing (metering ledger only)
- Full-duplex barge-in beyond basic TTS-stop
- Roles beyond Emma (the catalog structure supports them; they are not wired up)
- Mobile app
- Recurring / scheduled meetings
- Fine-grained RBAC beyond owner/member

## Open flags

- **Stripe deferral.** The original vision puts monthly fee + token billing at the core. This slice defers real Stripe integration to stay voice-focused, building only the billing-ready metering ledger. Revisit if billing must ship in v1.
