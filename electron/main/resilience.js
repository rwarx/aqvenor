"use strict";

/* Never log exception messages from privileged operations: paths, URLs and
   provider credentials can be present. The operation and error class suffice. */
function reportFailure(operation, error) {
  const kind = error instanceof Error ? error.name : "UnknownError";
  console.error(`[aqvenor] ${operation} failed (${kind}).`);
}

function guardedCallback(callback, report = (error) => reportFailure("callback", error)) {
  return (...args) => {
    try {
      const result = callback(...args);
      if (result && typeof result.then === "function") return Promise.resolve(result).catch(report);
      return result;
    } catch (error) {
      report(error);
      return undefined;
    }
  };
}

function safeSend(win, channel, args = [], report = (error) => reportFailure("renderer notification", error)) {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return false;
  try {
    win.webContents.send(channel, ...args);
    return true;
  } catch (error) {
    report(error);
    return false;
  }
}

function createRendererRecovery({ reload, exhausted, report = (error) => reportFailure("renderer recovery", error), maxAttempts = 2 }) {
  let attempts = 0;
  let stopped = false;
  return async () => {
    if (stopped) return false;
    if (attempts >= maxAttempts) {
      stopped = true;
      exhausted();
      return false;
    }
    attempts += 1;
    try {
      await reload();
      return true;
    } catch (error) {
      report(error);
      stopped = true;
      exhausted();
      return false;
    }
  };
}

module.exports = { reportFailure, guardedCallback, safeSend, createRendererRecovery };
