import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
const require = createRequire(import.meta.url);
const { guardedCallback, createRendererRecovery, safeSend } = require("../../../../../main/resilience.js");

describe("native recovery boundaries", () => {
  it("contains synchronous and asynchronous callback failures", async () => {
    const report = vi.fn();
    expect(() => guardedCallback(() => { throw new Error("secret"); }, report)()).not.toThrow();
    await guardedCallback(async () => { throw new Error("secret"); }, report)();
    expect(report).toHaveBeenCalledTimes(2);
  });
  it("does not send to a destroyed renderer and contains IPC races", () => {
    expect(safeSend({ isDestroyed: () => true }, "test")).toBe(false);
    const report = vi.fn();
    const win = { isDestroyed: () => false, webContents: { isDestroyed: () => false, send: () => { throw new Error("gone"); } } };
    expect(safeSend(win, "test", [], report)).toBe(false);
    expect(report).toHaveBeenCalledOnce();
  });
  it("bounds automatic renderer recovery and leaves a repeated crash visible", async () => {
    const reload = vi.fn().mockResolvedValue(undefined);
    const exhausted = vi.fn();
    const recovery = createRendererRecovery({ reload, exhausted, report: vi.fn(), maxAttempts: 2 });
    await recovery(); await recovery(); await recovery(); await recovery();
    expect(reload).toHaveBeenCalledTimes(2);
    expect(exhausted).toHaveBeenCalledOnce();
  });
  it("contains a failed recovery load", async () => {
    const report = vi.fn(); const exhausted = vi.fn();
    const recover = createRendererRecovery({ reload: () => Promise.reject(new Error("load")), report, exhausted });
    await expect(recover()).resolves.toBe(false);
    expect(exhausted).toHaveBeenCalledOnce(); expect(report).toHaveBeenCalledOnce();
  });
});
