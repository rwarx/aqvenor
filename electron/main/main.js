"use strict";

/* ============================================================
   Aqvenor — Electron main process.
   Owns the window, the .NET sidecar backend (AIClient.Server)
   and the native bridges (dialogs, shell, menu).
   ============================================================ */

const { app, BrowserWindow, ipcMain, dialog, shell, Menu, session } = require("electron");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");
const { isRendererUrl, assertRendererSender } = require("./renderer-security");
const { createUpdater, registerUpdaterIpc } = require("./updater");
const { reportFailure, guardedCallback, safeSend, createRendererRecovery } = require("./resilience");
const RENDERER_ENTRY = path.join(__dirname, "..", "dist", "renderer", "index.html");

const DEV_URL = process.env.AQVENOR_RENDERER_URL || "http://127.0.0.1:5173";
const isDev = !app.isPackaged;

const SIDECAR_PORT = Number(process.env.AQVENOR_SIDECAR_PORT) || 45631;
const LOOPBACK_URL = `http://127.0.0.1:${SIDECAR_PORT}`;

/* Largest file the renderer may pull off disk directly, in bytes. Every ordinary source file and
   every project asset is orders of magnitude below this; anything larger belongs to the sidecar,
   which enforces its own caps and can report a useful refusal. */
const MAX_LOCAL_READ_BYTES = 8 * 1024 * 1024;

/*
 * The module's mutable state.
 *
 * These annotations are what make tsconfig.shell.json worth running. Without
 * them `let mainWindow = null` infers `null`, every use of it is either
 * "possibly null" or unchecked, and a misspelled BrowserWindow method fails at
 * runtime instead of at build time.
 *
 * They are `/** *\/` and not `/* *\/` on purpose: a `@type` tag inside a plain
 * block comment is not a JSDoc tag and is silently ignored, which is a
 * satisfying way to write a comment that does nothing.
 */

/** @type {Electron.BrowserWindow | null} */
let mainWindow = null;
/** @type {import("node:child_process").ChildProcess | null} */
let sidecar = null;
/** @type {string} */
let backendUrl = "";
let closeAllowed = false;
/** @type {string | null} */
let closeRequest = null;
/** @type {number | NodeJS.Timeout | null} */
let closeDeadline = null;
let closeForUpdate = false;
let updateSaveApproved = false;
const updates = createUpdater({
  app,
  notify: (state) => {
    safeSend(mainWindow, "aqvenor:updateChanged", [state]);
  },
  requestClose: () => prepareClose(true),
  onInstallFailure: () => {
    closeAllowed = false;
    updateSaveApproved = false;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setEnabled(true);
  },
  confirmQuit: async () => {
    if (!mainWindow || mainWindow.isDestroyed() || !updateSaveApproved) return false;
    closeAllowed = true;
    return true;
  },
});

function clearCloseDeadline() {
  if (closeDeadline !== null) clearTimeout(closeDeadline);
  closeDeadline = null;
}
function showDiagnostic(message) {
  try { dialog.showErrorBox("Aqvenor", message); }
  catch (error) { reportFailure("native error notification", error); }
}

function prepareClose(forUpdate = false) {
  if (!mainWindow || mainWindow.isDestroyed() || closeRequest) return false;
  if (forUpdate) {
    updateSaveApproved = false;
    // NSIS's --updated installer can terminate the old app itself. Freeze input
    // before flushing so no dirty buffer can appear between save and launch.
    mainWindow.setEnabled(false);
  }
  closeRequest = crypto.randomUUID();
  closeForUpdate = forUpdate;
  if (!safeSend(mainWindow, "aqvenor:prepareClose", [closeRequest, forUpdate])) {
    closeRequest = null;
    closeForUpdate = false;
    mainWindow.setEnabled(true);
    return false;
  }
  const request = closeRequest;
  clearCloseDeadline();
  closeDeadline = setTimeout(guardedCallback(() => {
    if (closeRequest !== request) return;
    closeDeadline = null;
    closeRequest = null;
    closeForUpdate = false;
    updateSaveApproved = false;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setEnabled(true);
    updates.cancelInstall();
    showDiagnostic("The interface did not confirm that work was saved. Closing and update installation were cancelled. Recover the interface and try again.");
  }), 30_000);
  const deadlineHandle = /** @type {number | NodeJS.Timeout} */ (closeDeadline);
  if (typeof deadlineHandle !== "number") deadlineHandle.unref();
  return true;
}
/**
 * Resolved once the sidecar has started, failed, or timed out.
 *
 * Initialised to a real function rather than null: the promise executor runs
 * synchronously so it is assigned immediately, and a null here would mean every
 * later call needed a guard for a state that cannot occur. The no-op default is
 * what makes it impossible to await `backendReady` and then dereference null.
 *
 * @type {() => void}
 */
let resolveBackendReady = () => {};
const backendReady = /** @type {Promise<void>} */ (
  new Promise((resolve) => {
    resolveBackendReady = () => resolve(undefined);
  })
);

/* The renderer uses a launch-scoped bearer for the sidecar. Permission changes also require a
   separate host credential, held only here and by the sidecar. Neither is written to disk. */
const authToken = crypto.randomBytes(32).toString("base64");
const hostToken = crypto.randomBytes(32).toString("base64");

/*
 * Folders the user has actually chosen through the OS dialog in this session.
 *
 * The renderer is not trusted to nominate one on its own: anything it can name
 * here would become readable through aqvenor:readFileLocal, so the authority for
 * the list is a directory the person picked, and this process is the only thing
 * that sees that pick.
 *
 * @type {Set<string>}
 */
const userFolders = new Set();

function rememberFolder(dir) {
  if (typeof dir !== "string" || dir.length === 0) return;
  try {
    userFolders.add(path.resolve(dir));
  } catch {
    /* not a path we can use */
  }
}

function isInsideKnownWorkspace(target) {
  for (const folder of userFolders) {
    const relative = path.relative(folder, target);
    if (relative === "") continue;
    if (!relative.startsWith("..") && !path.isAbsolute(relative)) return true;
  }
  return false;
}

function sidecarCandidates() {
  const list = [];
  if (process.env.AQVENOR_SIDECAR) list.push(process.env.AQVENOR_SIDECAR);
  // packaged layout: <resources>/sidecar/AIClient.Server(.exe)
  list.push(path.join(process.resourcesPath || "", "sidecar", process.platform === "win32" ? "AIClient.Server.exe" : "AIClient.Server"));
  // dev layout: repo checkout next to electron/
  list.push(path.join(__dirname, "..", "..", "src", "AIClient.Server", "bin", "Debug", "net10.0-windows", "AIClient.Server.exe"));
  list.push(path.join(__dirname, "..", "..", "src", "AIClient.Server", "bin", "Debug", "net10.0-windows", "AIClient.Server"));
  return list;
}

function startSidecar() {
  // An externally hosted backend is a development convenience and has to be loopback too: the token
  // protects the sidecar, but pointing the renderer at a remote host would send conversation content
  // off the machine and the token with it.
  if (process.env.AQVENOR_BACKEND_URL) {
    const raw = process.env.AQVENOR_BACKEND_URL;
    let parsed = null;
    try {
      parsed = new URL(raw);
    } catch {
      parsed = null;
    }
    if (!parsed || !["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || !["127.0.0.1", "localhost", "::1", "[::1]"].includes(parsed.hostname)) {
      throw new Error("AQVENOR_BACKEND_URL must point at loopback using HTTP or HTTPS without credentials.");
    }
    backendUrl = raw;
    console.log("[aqvenor] using external loopback backend.");
    resolveBackendReady();
    return;
  }

  const exe = sidecarCandidates().find((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  });
  if (!exe) {
    console.error("[aqvenor] sidecar not found; the renderer will fall back to the default port and fail to authenticate.");
    backendUrl = LOOPBACK_URL;
    resolveBackendReady();
    return;
  }

  console.log(`[aqvenor] starting sidecar: ${exe} --urls ${LOOPBACK_URL}`);
  sidecar = spawn(exe, ["--urls", LOOPBACK_URL], {
    stdio: ["ignore", "pipe", "pipe"],
    // Without this a console-subsystem child of a GUI app flashes a console window on every launch.
    windowsHide: true,
    env: { ...process.env, AICLIENT_AUTHTOKEN: authToken, AICLIENT_HostToken: hostToken },
  });
  backendUrl = LOOPBACK_URL;

  /* A local alias rather than reading the module variable repeatedly. `sidecar` is nullable because
     stopSidecar() clears it, so every use needs a guard; inside this function the child is a local
     and cannot change under us. */
  const child = sidecar;

  let resolved = false;
  const done = () => {
    if (!resolved) {
      resolved = true;
      resolveBackendReady();
    }
  };
  const timer = setTimeout(done, 15000);
  child.stdout?.on("data", (d) => {
    const text = String(d);
    process.stdout.write(`[sidecar] ${text}`);
    if (text.includes("Now listening on") || text.includes("Application started")) {
      clearTimeout(timer);
      done();
    }
  });
  child.stderr?.on("data", (d) => process.stderr.write(`[sidecar:err] ${String(d)}`));

  // An unhandled 'error' event on a ChildProcess is thrown by Node. Without this listener a quarantined
  // exe, a partial install or an out-of-memory spawn takes the whole application down before it draws a
  // window, and the user sees nothing at all instead of an error.
  child.on("error", (err) => {
    reportFailure("sidecar start", err);
    clearTimeout(timer);
    done();
  });

  child.on("exit", (code) => {
    console.error(`[aqvenor] sidecar exited with code ${code}`);
    clearTimeout(timer);
    done();
    safeSend(mainWindow, "aqvenor:sidecarGone", [code]);
  });
}

function stopSidecar() {
  if (!sidecar || sidecar.killed) return;
  const pid = sidecar.pid;
  try {
    if (process.platform === "win32" && pid) {
      /* A .NET GUI-subsystem child frequently ignores SIGTERM on Windows, so `kill()` leaves it
         running and holding port 45631. taskkill with /T takes the process tree and /F is
         unconditional; without this the sidecar outlives the app that started it. */
      const cleanup = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
      cleanup.on("error", (error) => reportFailure("sidecar cleanup", error));
    } else {
      sidecar.kill("SIGTERM");
    }
  } catch {
    /* already gone */
  }
  sidecar = null;
}

function hardenSession() {
  /* Nothing in this application needs a camera, a microphone, a geolocation or a notification while
     the window is up, and a permission request handler that refuses everything is the difference
     between a renderer bug being inert and it being a capability. */
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  /* The CSP in index.html pins connect-src to the loopback port. It is duplicated here, built from
     the value actually in use, so that pointing the app at a different loopback port cannot produce
     a blank window with a silent network failure. */
  const dev = isDev ? " http://127.0.0.1:5173 ws://127.0.0.1:5173" : "";
  const connect = backendUrl ? ` ${backendUrl}` : ` ${LOOPBACK_URL}`;
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [
          `default-src 'self'; script-src 'self'${isDev ? " 'unsafe-inline'" : ""}; ` +
            `style-src 'self' 'unsafe-inline'; connect-src 'self'${connect}${dev}; ` +
            "img-src 'self' data: blob:; font-src 'self' data:; object-src 'none'; " +
            "base-uri 'none'; frame-src 'none'",
        ],
      },
    });
  });
}

function createWindow() {
  closeAllowed = false;
  closeRequest = null;
  closeForUpdate = false;
  updateSaveApproved = false;
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: "#131417",
    // Taskbar / Alt-Tab mark (dev and packaged alike).
    icon: path.join(__dirname, "..", "build", "icon.ico"),
    autoHideMenuBar: true,
    frame: false,
    webPreferences: {
      preload: path.join(__dirname, "..", "preload", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const win = mainWindow;
  const loadRenderer = () => isDev ? win.loadURL(DEV_URL) : win.loadFile(RENDERER_ENTRY);
  const loadFailed = (error) => {
    reportFailure("interface load", error);
    if (!win.isDestroyed()) showDiagnostic("The interface could not be loaded. Check the installation and restart Aqvenor. Your stored workspace has not been removed.");
  };
  const recoverRenderer = createRendererRecovery({
    reload: loadRenderer,
    exhausted: () => {
      if (!win.isDestroyed()) showDiagnostic("The interface failed repeatedly. Restart Aqvenor to recover. Unsaved changes may need to be restored.");
    },
  });

  /* A child window inherits this window's preload, contextIsolation and sandbox, so an unhandled
     window.open() is a second privileged surface rather than a browser tab. Nothing here needs one:
     outbound links go through aqvenor:openExternal, which protocol-gates them. (The dockable
     workspace keeps every panel inside this window — floating groups are disabled — so no child
     window is ever opened.) */
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url).catch((error) => reportFailure("external link", error));
    return { action: "deny" };
  });

  /* Same reasoning for in-page navigation. A renderer-side `location.href` would otherwise replace
     the application with whatever it pointed at, still holding the preload bridge. */
  mainWindow.webContents.on("will-navigate", (event, url) => {
    const allowed = isRendererUrl(url, DEV_URL, RENDERER_ENTRY, isDev);
    if (!allowed) {
      event.preventDefault();
      console.error(`[aqvenor] blocked navigation to ${url}`);
    }
  });
  mainWindow.webContents.on("will-redirect", (event, url) => {
    if (!isRendererUrl(url, DEV_URL, RENDERER_ENTRY, isDev)) event.preventDefault();
  });
  mainWindow.webContents.on("will-frame-navigate", (event) => {
    if (!event.isMainFrame || !isRendererUrl(event.url, DEV_URL, RENDERER_ENTRY, isDev)) event.preventDefault();
  });

  mainWindow.webContents.on("will-attach-webview", (event) => event.preventDefault());

  // Keep the custom title-bar's maximize/restore control in sync with the OS.
  const emitMaximized = () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      safeSend(mainWindow, "aqvenor:winMaximizedChanged", [mainWindow.isMaximized()]);
    }
  };
  mainWindow.on("maximize", emitMaximized);
  mainWindow.on("unmaximize", emitMaximized);

  void loadRenderer().catch(loadFailed);

  mainWindow.on("closed", () => {
    clearCloseDeadline();
    mainWindow = null;
  });
  mainWindow.on("close", (event) => {
    if (closeAllowed) return;
    event.preventDefault();
    if (updates.getState().status === "installing") return;
    prepareClose();
  });
  mainWindow.webContents.on("render-process-gone", guardedCallback(async (_event, details) => {
    console.error(`[aqvenor] Renderer exited (${details?.reason ?? "unknown"}).`);
    clearCloseDeadline();
    updates.cancelInstall();
    closeRequest = null;
    closeForUpdate = false;
    updateSaveApproved = false;
    closeAllowed = false;
    if (!win.isDestroyed()) win.setEnabled(true);
    await recoverRenderer();
  }));
}

function buildMenu() {
  // Annotated rather than inferred. Without it TypeScript widens each `role` to
  // plain `string`, so a misspelled role ("minimise", "toggledevtools") would
  // typecheck cleanly and produce a menu item that silently does nothing at
  // runtime. The union is the point of checking this file.
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const template = [
    {
      label: "File",
      submenu: [{ role: "quit" }],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "close" }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* Taskbar identity: without an explicit AppUserModelId Windows groups the window
   under the electron.exe identity (generic icon + "Electron" name) instead of
   the installed app. One line, set before any window exists. */
app.setAppUserModelId("com.aqvenor.app");

function registerIpc() {
  /** @type {Electron.IpcMain["handle"]} */
  const handle = (channel, listener) => ipcMain.handle(channel, (event, ...args) => {
    assertRendererSender(event, mainWindow, DEV_URL, RENDERER_ENTRY, isDev);
    return listener(event, ...args);
  });
  const { registerMcpIpc } = require("./mcp");
  const { registerAgentPermissionIpc } = require("./agent-permissions");
  registerAgentPermissionIpc({ handle }, {
    ready: backendReady, getBackendUrl: () => backendUrl || LOOPBACK_URL,
      authToken, hostToken, fetchImpl: (input, init) => fetch(input, init),
      confirm: async (message, detail, buttons) => {
      if (!mainWindow || mainWindow.isDestroyed()) return false;
      const result = await dialog.showMessageBox(mainWindow, {
        type: "question", title: "Aqvenor", message, detail,
          buttons, defaultId: 0, cancelId: 0, noLink: true,
      });
      return result.response === 1;
    },
  });
  registerUpdaterIpc({ handle }, updates);
  // Built-in MCP servers (memory / thinking / computer) + the remote-server
  // fetch proxy. Lives in the main process so the renderer's CSP never has to
  // allow arbitrary origins for external MCP endpoints.
  registerMcpIpc({ handle }, {
    confirm: async (message, detail) => {
      if (!mainWindow || mainWindow.isDestroyed()) return false;
      const result = await dialog.showMessageBox(mainWindow, {
        type: "question", title: "Aqvenor · MCP", message, detail,
        buttons: ["Cancel", "Allow"], defaultId: 0, cancelId: 0, noLink: true,
      });
      return result.response === 1;
    },
    isAllowedPath: isInsideKnownWorkspace,
  });

  handle("aqvenor:getBackendUrl", async () => {
    await backendReady;
    return backendUrl || LOOPBACK_URL;
  });

  /* The sidecar's bearer token. It crosses the bridge rather than living in the bundle because it is
     generated per launch: a token baked into the renderer would be a token an attacker could read out
     of a published asar. The renderer attaches it as an Authorization header and nothing else. */
  handle("aqvenor:getBackendAuth", async () => {
    await backendReady;
    return authToken;
  });

  handle("aqvenor:pickFolder", async () => {
    const win = BrowserWindow.getFocusedWindow() || mainWindow;
    if (!win) return null;
    const res = await dialog.showOpenDialog(win, { properties: ["openDirectory"] });
    if (res.canceled || res.filePaths.length === 0) return null;
    rememberFolder(res.filePaths[0]);
    return res.filePaths[0];
  });

  handle("aqvenor:saveDialog", async (_evt, defaultName, filters) => {
    const win = BrowserWindow.getFocusedWindow() || mainWindow;
    if (!win) return null;
    const res = await dialog.showSaveDialog(win, {
      defaultPath: typeof defaultName === "string" && defaultName ? defaultName : "export.md",
      filters: Array.isArray(filters) ? filters : [],
    });
    if (res.canceled || !res.filePath) return null;
    return res.filePath;
  });

  handle("aqvenor:openDialog", async (_evt, filters) => {
    const win = BrowserWindow.getFocusedWindow() || mainWindow;
    if (!win) return [];
    const res = await dialog.showOpenDialog(win, {
      properties: ["openFile", "multiSelections"],
      filters: Array.isArray(filters) ? filters : [],
    });
    if (res.canceled) return [];
    return res.filePaths;
  });

  handle("aqvenor:showInFolder", async (_evt, fullPath) => {
    if (typeof fullPath !== "string" || fullPath.length === 0) return;
    // Resolved before it reaches the shell so a relative or malformed path cannot be handed to
    // Explorer, and so the check below is against an absolute path rather than whatever the caller
    // wrote.
    const resolved = path.resolve(fullPath);
    if (!isInsideKnownWorkspace(resolved)) return;
    shell.showItemInFolder(resolved);
  });

  handle("aqvenor:readFileLocal", async (_evt, fullPath) => {
    /* Read off disk for the renderer: a project file the user has already opened. It was an
       arbitrary-path read with no size cap, which meant one string in one IPC message could pull any
       file on the disk - including the DPAPI-protected keys - into the renderer. Now: the path must
       be absolute, must be inside a folder the user has opened in this session, must not be a link,
       and must be under the size cap. */
    if (typeof fullPath !== "string" || fullPath.length === 0) {
      throw new Error("A file path is required.");
    }
    if (!path.isAbsolute(fullPath)) {
      throw new Error("A local read needs an absolute path.");
    }

    const resolved = path.resolve(fullPath);
    if (!isInsideKnownWorkspace(resolved)) {
      throw new Error("That file is outside the folders opened in this session.");
    }

    const stat = await fs.promises.lstat(resolved);
    const real = await fs.promises.realpath(resolved);
    if (!isInsideKnownWorkspace(real) || path.relative(resolved, real) !== "") {
      throw new Error("Links and parent junctions are not followed here.");
    }
    if (stat.isSymbolicLink()) {
      throw new Error("That path is a link, and links are not followed here.");
    }
    if (stat.size > MAX_LOCAL_READ_BYTES) {
      throw new Error(`That file is ${Math.round(stat.size / 1024 / 1024)} MB; the local read cap is 8 MB.`);
    }

    return fs.promises.readFile(resolved, "utf-8");
  });

  handle("aqvenor:openExternal", async (_evt, url) => {
    /* only ever hand http/https URLs to the OS browser */
    if (typeof url === "string" && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
    }
  });

  // ----- frameless window chrome (custom TitleBar controls) -----
  const focusedWin = () => BrowserWindow.getFocusedWindow() || mainWindow;

  handle("aqvenor:winMinimize", () => {
    focusedWin()?.minimize();
  });

  handle("aqvenor:winMaximizeToggle", () => {
    const win = focusedWin();
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });

  handle("aqvenor:winClose", () => {
    focusedWin()?.close();
  });
  handle("aqvenor:finishClose", async (_event, request, saved) => {
    if (!closeRequest || request !== closeRequest) return;
    clearCloseDeadline();
    closeRequest = null;
    const install = closeForUpdate;
    closeForUpdate = false;
    if (saved !== true) {
      if (install) {
        updateSaveApproved = false;
        mainWindow?.setEnabled(true);
        updates.cancelInstall();
      }
      return;
    }
    if (install) {
      updateSaveApproved = true;
      if (!await updates.installAfterClose()) closeAllowed = false;
      return;
    }
    closeAllowed = true;
    mainWindow?.close();
  });

  handle("aqvenor:winIsMaximized", () => focusedWin()?.isMaximized() ?? false);

  // ----- interface zoom (app scale) -----
  handle("aqvenor:setZoom", (_evt, factor) => {
    const win = focusedWin();
    if (!win) return 1;
    const n = Number(factor);
    const f = Number.isFinite(n) ? Math.min(2, Math.max(0.6, n)) : 1;
    win.webContents.setZoomFactor(f);
    return f;
  });
}

/* Two instances of this application means two sidecars, and the second one fails to bind port 45631
   while both windows talk to the first - so the second launch is refused and the running window is
   brought forward instead. */
if (process.env.AQVENOR_USER_DATA) {
  app.setPath("userData", process.env.AQVENOR_USER_DATA);
}
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    registerIpc();
    buildMenu();
    try { startSidecar(); }
    catch (error) {
      reportFailure("backend initialization", error);
      backendUrl = LOOPBACK_URL;
      resolveBackendReady();
    }
    hardenSession();
    createWindow();
    updates.start();

    app.on("activate", guardedCallback(() => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    }));
  }).catch((error) => {
    reportFailure("application initialization", error);
    resolveBackendReady();
    stopSidecar();
    showDiagnostic("Aqvenor could not initialize its desktop services. Restart the application or reinstall it. Stored data has not been removed.");
    closeAllowed = true;
    app.quit();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  /* Not before-quit: before-quit fires while windows may still be alive, and killing the sidecar then
     leaves a renderer mid-request. waiting-to-quit fires once, after everything has settled. */
  app.on("will-quit", () => {
    clearCloseDeadline();
    updates.dispose();
    stopSidecar();
  });
}
