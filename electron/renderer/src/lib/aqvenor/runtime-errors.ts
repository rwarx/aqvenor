import { getCacheFailure } from "./resilient-storage";

/** Browser event/promise failures do not need to unmount the workspace.
 * Report a concise, visible failure and leave render failures to the boundary. */
export function installRuntimeErrorReporting(report: (kind: "runtime" | "cache") => void): () => void {
  let lastRuntimeReport: number | null = null;
  const notify = (kind: "runtime" | "cache") => {
    try { report(kind); }
    catch { console.error("[aqvenor] Error notification failed."); }
  };
  const onRuntimeError = (event: Event) => {
    event.preventDefault();
    console.error("[aqvenor] A renderer operation failed. The workspace remains open.");
    const now = Date.now();
    if (lastRuntimeReport !== null && now - lastRuntimeReport < 5000) return;
    lastRuntimeReport = now;
    notify("runtime");
  };
  const onCacheFailure = () => notify("cache");
  window.addEventListener("error", onRuntimeError);
  window.addEventListener("unhandledrejection", onRuntimeError);
  window.addEventListener("aqvenor:cache-failure", onCacheFailure);
  if (getCacheFailure()) notify("cache");
  return () => {
    window.removeEventListener("error", onRuntimeError);
    window.removeEventListener("unhandledrejection", onRuntimeError);
    window.removeEventListener("aqvenor:cache-failure", onCacheFailure);
  };
}
