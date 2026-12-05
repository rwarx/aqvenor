import type { StateStorage } from "zustand/middleware";

let lastCacheFailure: string | null = null;
export const getCacheFailure = () => lastCacheFailure;

function reportCacheFailure(operation: string) {
  lastCacheFailure = operation;
  console.warn(`[aqvenor] Local cache ${operation} failed; current changes remain in memory.`);
  if (typeof window !== "undefined") window.dispatchEvent(new Event("aqvenor:cache-failure"));
}

/** The backend owns durable data. Cache failures must leave the live store
 * usable, retain the original disk copy, and remain observable. */
export function createResilientStorage(
  getStorage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">,
  onFailure: (operation: string) => void = reportCacheFailure,
): StateStorage {
  const memory = new Map<string, string>();
  let warned = false;
  const failed = (operation: string) => {
    if (warned) return;
    warned = true;
    try { onFailure(operation); } catch { console.warn("[aqvenor] Local cache failure could not be reported."); }
  };
  return {
    getItem(name) {
      if (memory.has(name)) return memory.get(name)!;
      try {
        const value = getStorage().getItem(name);
        if (value === null) return null;
        const parsed: unknown = JSON.parse(value);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid cache");
        return value;
      } catch { failed("read"); return null; }
    },
    setItem(name, value) {
      memory.set(name, value);
      try { getStorage().setItem(name, value); }
      catch { failed("write"); }
    },
    removeItem(name) {
      memory.delete(name);
      try { getStorage().removeItem(name); }
      catch { failed("remove"); }
    },
  };
}
