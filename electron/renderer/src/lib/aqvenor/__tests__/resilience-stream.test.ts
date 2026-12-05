// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { streamNdjson, streamNdjsonWithRetry } from "../backend";
afterEach(() => vi.unstubAllGlobals());
function respond(text: string) { vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(text))); }
describe("stream integrity", () => {
  it("delivers a final NDJSON frame without a trailing newline", async () => {
    respond('{"type":"delta","text":"one"}\n{"type":"done"}');
    const frames: unknown[] = [];
    await streamNdjson("/stream", {}, (frame) => { frames.push(frame); });
    expect(frames).toEqual([{ type: "delta", text: "one" }, { type: "done" }]);
  });
  it("reports corrupt complete frames instead of silently dropping results", async () => {
    respond('{"type":"delta"}\n{broken}\n');
    await expect(streamNdjson("/stream", {}, () => {})).rejects.toThrow("invalid");
  });
  it("refuses null and invalid frame shapes", async () => {
    respond('null\n');
    await expect(streamNdjson("/stream", {}, () => {})).rejects.toThrow("invalid");
  });
  it("does not replay a run after any output or handler failure", async () => {
    respond('{"type":"delta","text":"already changed"}\n');
    await expect(streamNdjsonWithRetry("/stream", {}, () => { throw new Error("handler"); })).rejects.toThrow("handler");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("does not retry an HTTP refusal", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response('{"error":"denied"}', { status: 403 })));
    await expect(streamNdjsonWithRetry("/stream", {}, () => {})).rejects.toThrow("denied");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("does not replay an accepted POST when reading fails before its first frame", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => new Response(new ReadableStream({
      start(controller) { controller.error(new TypeError("socket disconnected")); },
    }))));
    await expect(streamNdjsonWithRetry("/stream", { mutate: true }, () => {})).rejects.toThrow("socket disconnected");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
