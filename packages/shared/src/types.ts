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

export const INVITE_STATUSES = ["pending", "accepted", "revoked", "expired"] as const;
export type InviteStatus = (typeof INVITE_STATUSES)[number];
