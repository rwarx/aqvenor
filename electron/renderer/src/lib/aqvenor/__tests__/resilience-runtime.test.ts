// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { installRuntimeErrorReporting } from "../runtime-errors";
describe("runtime error reporting", () => {
  it("reports an unhandled event failure and removes listeners on disposal", () => {
    const report = vi.fn(); const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const dispose = installRuntimeErrorReporting(report);
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("secret") }));
    expect(report).toHaveBeenCalledWith("runtime");
    dispose(); window.dispatchEvent(new ErrorEvent("error"));
    expect(report).toHaveBeenCalledTimes(1); log.mockRestore();
  });
  it("contains a failing error reporter", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const dispose = installRuntimeErrorReporting(() => { throw new Error("report failed"); });
    expect(() => window.dispatchEvent(new Event("unhandledrejection", { cancelable: true }))).not.toThrow();
    dispose(); log.mockRestore();
  });
});
