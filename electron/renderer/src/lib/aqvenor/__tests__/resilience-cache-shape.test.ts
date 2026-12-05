// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { mergeCachedState } from "../normalize-cached-state";
import { useAqvenor } from "../store";
describe("persisted state boundary", () => {
  it("never restores cache properties over live store methods or run state", () => {
    const current = useAqvenor.getState();
    const restored = mergeCachedState({ setUi: "broken", hydrated: false, runner: { status: "running" }, drafts: null }, current);
    expect(restored.setUi).toBe(current.setUi);
    expect(restored.runner).toBe(current.runner);
    expect(restored.drafts).toBe(current.drafts);
  });
  it("repairs malformed collections and preserves valid preferences", () => {
    const current = useAqvenor.getState();
    const restored = mergeCachedState({ ui: { locale: "ru", theme: "light", hiddenNavItems: [null, "code"], workMode: "bad", appZoom: 99 }, sessions: [null, { id: "kept", title: "Saved", messages: null, events: {}, modelId: "model" }], canvas: { nodes: [null], edges: null, zoom: "broken" }, files: null }, current);
    expect(restored.ui.locale).toBe("ru"); expect(restored.ui.theme).toBe("light");
    expect(restored.ui.workMode).toBe(current.ui.workMode); expect(restored.ui.appZoom).toBe(2);
    expect(restored.ui.hiddenNavItems).toEqual(["code"]);
    expect(restored.sessions).toHaveLength(1); expect(restored.sessions[0].messages).toEqual([]);
    expect(restored.sessions[0].events).toEqual([]); expect(restored.canvas.zoom).toBe(current.canvas.zoom);
    expect(Array.isArray(restored.canvas.nodes)).toBe(true); expect(restored.files).toBe(current.files);
  });
  it("drops invalid message blocks and retains safe saved content", () => {
    const current = useAqvenor.getState();
    const restored = mergeCachedState({ sessions: [{ id: "s", title: "Saved", modelId: "m", messages: [{ id: "message", role: "assistant", content: "Keep this", toolCalls: [null], blocks: [{ type: "plan", steps: null }], usage: { inputTokens: {} } }] }] }, current);
    expect(restored.sessions[0].messages[0]).toMatchObject({ content: "Keep this", toolCalls: [], blocks: [] });
    expect(restored.sessions[0].messages[0].usage).toBeUndefined();
  });
  it("uses defaults when UI or cache is null and ignores unknown fields", () => {
    const current = useAqvenor.getState();
    expect(mergeCachedState(null, current)).toEqual(current);
    const restored = mergeCachedState({ ui: null, sessions: {}, canvas: null, arbitrary: { bad: true } }, current);
    expect(restored.ui).toBe(current.ui); expect(restored.sessions).toBe(current.sessions);
    expect(restored).not.toHaveProperty("arbitrary");
  });
  it("rejects wrong primitive types in optional message and tool fields", () => {
    const current = useAqvenor.getState();
    const restored = mergeCachedState({ sessions: [{ id: "s", title: "Saved", messages: [{ id: "m", role: "assistant", content: "Saved", reasoning: 42, error: "Failed", errorKind: true, toolCalls: [{ id: "t", tool: "read_file", headline: "Read", risk: "read", state: "failed", body: 99, durationMs: "slow" }] }] }] }, current);
    const message = restored.sessions[0].messages[0];
    expect(message.reasoning).toBeUndefined(); expect(message.errorKind).toBeUndefined();
    expect(message.toolCalls[0].body).toBeUndefined(); expect(message.toolCalls[0].durationMs).toBeUndefined();
  });
  it("preserves completed checklist items in valid cached contract blocks", () => {
    const restored = mergeCachedState({ sessions: [{ id: "s", title: "Saved", messages: [{ id: "m", role: "assistant", content: "Saved", blocks: [{ type: "contract", title: "Done", items: [{ id: "i", text: "Verified", done: true }] }] }] }] }, useAqvenor.getState());
    expect(restored.sessions[0].messages[0].blocks?.[0]).toMatchObject({ type: "contract", items: [{ id: "i", text: "Verified", done: true }] });
  });
});
