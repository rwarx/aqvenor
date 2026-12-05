import type { Session } from "./types";

export const REASONING_LEVELS = ["minimal", "low", "medium", "high", "max"] as const;
export type ReasoningLevel = typeof REASONING_LEVELS[number];
export interface ReasoningPreferences { reasoningLevel: ReasoningLevel }

/** Legacy caches and untrusted values always resolve to a supported policy. */
export function reasoningPreferences(value?: { reasoningLevel?: unknown } | null): ReasoningPreferences {
  const level = value?.reasoningLevel;
  return {
    reasoningLevel: REASONING_LEVELS.includes(level as ReasoningLevel) ? level as ReasoningLevel : "medium",
  };
}

export function sessionReasoning(state: { sessions: Session[]; currentSessionId: string }, sessionId = state.currentSessionId): ReasoningPreferences {
  return reasoningPreferences(state.sessions.find((session) => session.id === sessionId));
}
