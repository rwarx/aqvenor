// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

describe("reasoning preferences", () => {
  beforeEach(() => { vi.resetModules(); localStorage.clear(); });

  it("normalizes invalid or legacy values to safe defaults", async () => {
    const { reasoningPreferences } = await import("../reasoning");
    expect(reasoningPreferences(undefined)).toEqual({ reasoningLevel: "medium" });
    expect(reasoningPreferences({ reasoningLevel: "injected" })).toEqual({ reasoningLevel: "medium" });
    expect(reasoningPreferences({ reasoningLevel: "max" })).toEqual({ reasoningLevel: "max" });
  });

  it("keeps choices on the target chat and inherits them when forking", async () => {
    const { useAqvenor } = await import("../store");
    const a = useAqvenor.getState().newSession();
    const b = useAqvenor.getState().newSession();
    useAqvenor.getState().setSessionReasoning(a, { reasoningLevel: "high" });
    expect(useAqvenor.getState().resolveSession(a)).toMatchObject({ reasoningLevel: "high" });
    expect(useAqvenor.getState().resolveSession(b)?.reasoningLevel).toBeUndefined();
    const fork = useAqvenor.getState().forkSession(a);
    expect(useAqvenor.getState().resolveSession(fork)).toMatchObject({ reasoningLevel: "high" });
    const cached = JSON.parse(localStorage.getItem("aqvenor-proto")!);
    expect(cached.state.sessions.find((s: { id: string }) => s.id === a)).toMatchObject({ reasoningLevel: "high" });
  });
});
