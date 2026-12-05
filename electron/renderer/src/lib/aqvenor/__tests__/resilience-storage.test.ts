import { describe, expect, it, vi } from "vitest";
import { createResilientStorage } from "../resilient-storage";

describe("local cache failure recovery", () => {
  it("keeps state usable when browser storage access is denied", () => {
    const report = vi.fn();
    const storage = createResilientStorage(() => { throw new Error("denied"); }, report);
    expect(storage.getItem("cache")).toBeNull();
    expect(() => storage.setItem("cache", '{"state":{}}')).not.toThrow();
    expect(storage.getItem("cache")).toBe('{"state":{}}');
    expect(report).toHaveBeenCalledTimes(1);
  });
  it("preserves the disk copy and current in-memory state when quota is exceeded", () => {
    const disk = { getItem: () => '{"state":{"old":true}}', setItem: () => { throw new DOMException("full", "QuotaExceededError"); }, removeItem: vi.fn() };
    const report = vi.fn();
    const storage = createResilientStorage(() => disk, report);
    storage.setItem("cache", '{"state":{"new":true}}');
    expect(storage.getItem("cache")).toBe('{"state":{"new":true}}');
    expect(disk.removeItem).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledOnce();
  });
  it("ignores malformed cache JSON without deleting the user's cache", () => {
    const disk = { getItem: () => "{broken", setItem: vi.fn(), removeItem: vi.fn() };
    const storage = createResilientStorage(() => disk, vi.fn());
    expect(storage.getItem("cache")).toBeNull();
    expect(disk.removeItem).not.toHaveBeenCalled();
  });
});
