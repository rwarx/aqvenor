// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RecoveryBoundary } from "../../../components/aqvenor/RecoveryBoundary";
afterEach(() => { document.body.innerHTML = ""; vi.restoreAllMocks(); });
describe("renderer recovery", () => {
  it("keeps recovery controls available after a render failure and retries the subtree", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let broken = true;
    function Child() { if (broken) throw new Error("render failed"); return createElement("span", null, "restored"); }
    const host = document.createElement("div"); document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(createElement(RecoveryBoundary, { locale: "ru", children: createElement(Child) })));
    expect(host.textContent).toContain("Не удалось показать интерфейс");
    broken = false;
    await act(async () => (host.querySelector("button") as HTMLButtonElement).click());
    expect(host.textContent).toBe("restored");
    await act(async () => root.unmount());
  });
});
