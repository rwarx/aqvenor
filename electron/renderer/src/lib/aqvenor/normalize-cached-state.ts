import type { CanvasState, Session } from "./types";

type JsonObject = Record<string, unknown>;
const object = (value: unknown): JsonObject | null => value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : null;
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const text = (value: unknown, fallback = "") => typeof value === "string" ? value : fallback;
const number = (value: unknown, fallback = 0) => finite(value) ? value : fallback;
const choices = (value: unknown, allowed: readonly string[]) => typeof value === "string" && allowed.includes(value);
const list = (value: unknown): unknown[] => Array.isArray(value) ? value.slice(0, 10000) : [];
const strings = (value: unknown) => list(value).filter((item): item is string => typeof item === "string");
const records = (value: unknown) => list(value).map(object).filter((item): item is JsonObject => item !== null);
const modes = ["chat", "cowork", "code"];
const methods = ["plan", "ask", "auto", "full"];
const surfaces = ["chat", "canvas", "graph", "files", "code", "git", "models", "tasks", "trajectory", "settings", "workflows"];
const nodeKinds = ["file", "folder", "module", "service", "interface", "data", "view", "test", "plan", "task", "agent", "model", "external", "note"];
const edgeKinds = ["contains", "depends", "calls", "implements", "relates", "plans"];
const statuses = ["pending", "running", "done", "failed", "stopped"];
const trajectoryKinds = ["request", "plan", "context", "tool", "subagent", "build", "test", "error", "fix", "review", "checkpoint", "approval", "complete", "compact", "fork", "skills"];

function primitives(source: JsonObject, fields: string[]): JsonObject {
  const result: JsonObject = {};
  const booleans = ["pinned", "cancelled", "folded", "live", "titleUserDefined", "modified", "done"];
  const numbers = ["durationMs", "steps", "tokens", "foldedCount", "contextTokens", "x", "y", "w", "h", "revision", "formatVersion"];
  for (const field of fields) {
    const value = source[field];
    if (booleans.includes(field) ? typeof value === "boolean" : numbers.includes(field) ? finite(value) : typeof value === "string") result[field] = value;
  }
  return result;
}
function typedMap(source: unknown, kind: "string" | "boolean", keys?: string[]): JsonObject {
  const result: JsonObject = {};
  for (const [key, value] of Object.entries(object(source) ?? {})) {
    if (["__proto__", "constructor", "prototype"].includes(key) || keys && !keys.includes(key)) continue;
    if (typeof value === kind) result[key] = value;
  }
  return result;
}

function blocks(value: unknown): JsonObject[] {
  return records(value).flatMap((block) => {
    switch (block.type) {
      case "plan":
        if (typeof block.goal !== "string" || !Array.isArray(block.steps)) return [];
        return [{ type: "plan", goal: block.goal, steps: records(block.steps).filter((step) => typeof step.id === "string" && typeof step.title === "string" && choices(step.status, statuses)).map((step) => primitives(step, ["id", "title", "status", "detail"])) }];
      case "contract":
        if (typeof block.title !== "string" || !Array.isArray(block.items)) return [];
        return [{ type: "contract", title: block.title, items: records(block.items).filter((item) => typeof item.id === "string" && typeof item.text === "string" && typeof item.done === "boolean").map((item) => primitives(item, ["id", "text", "done"])) }];
      case "agenttree":
        if (!Array.isArray(block.agents)) return [];
        return [{ type: "agenttree", ...(choices(block.parentStatus, statuses) ? { parentStatus: block.parentStatus } : {}), agents: records(block.agents).filter((agent) => typeof agent.id === "string" && typeof agent.name === "string" && typeof agent.role === "string" && choices(agent.status, statuses)).map((agent) => primitives(agent, ["id", "name", "role", "status", "conversationId", "steps", "summary", "tokens"])) }];
      case "checkpoint":
        if (typeof block.label !== "string" || typeof block.file !== "string") return [];
        return [{ type: "checkpoint", label: block.label, file: block.file, restorable: block.restorable === true }];
      case "event":
        if (typeof block.title !== "string" || !choices(block.level, ["info", "error", "success"])) return [];
        return [{ type: "event", ...primitives(block, ["title", "level", "detail"]) }];
      default: return [];
    }
  });
}
function messages(value: unknown): JsonObject[] {
  return records(value).filter((message) => typeof message.id === "string" && typeof message.content === "string" && choices(message.role, ["user", "assistant"])).map((message) => {
    const usage = object(message.usage);
    return {
      ...primitives(message, ["id", "role", "content", "reasoning", "modelId", "providerId", "cancelled", "folded", "live", "error", "errorKind"]),
      createdAt: number(message.createdAt), streaming: false,
      toolCalls: records(message.toolCalls).filter((tool) => typeof tool.id === "string" && typeof tool.tool === "string" && typeof tool.headline === "string" && choices(tool.risk, ["read", "write", "execute"]) && choices(tool.state, ["proposed", "running", "succeeded", "failed", "denied", "abandoned"])).map((tool) => ({
        ...primitives(tool, ["id", "tool", "risk", "state", "headline", "body", "durationMs", "agent"]),
        ...(Array.isArray(tool.diff) ? { diff: records(tool.diff).filter((line) => typeof line.text === "string" && choices(line.kind, ["context", "add", "del", "header", "notice"])).map((line) => ({ kind: line.kind, text: line.text })) } : {}),
      })),
      blocks: blocks(message.blocks),
      attachments: records(message.attachments).filter((attachment) => typeof attachment.id === "string" && typeof attachment.name === "string").map((attachment) => ({ id: attachment.id, name: attachment.name, sizeKb: number(attachment.sizeKb) })),
      skills: strings(message.skills),
      ...(usage && finite(usage.inputTokens) && finite(usage.outputTokens) && finite(usage.ms) ? { usage: { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, ms: usage.ms } } : {}),
    };
  });
}
function sessions(value: unknown): JsonObject[] {
  return records(value).filter((session) => typeof session.id === "string" && typeof session.title === "string").map((session) => ({
    ...primitives(session, ["id", "title", "pinned", "forkedFrom", "foldedCount", "contextTokens", "titleUserDefined"]),
    preview: text(session.preview), modelId: text(session.modelId), createdAt: number(session.createdAt), updatedAt: number(session.updatedAt),
    messages: messages(session.messages),
    events: records(session.events).filter((event) => typeof event.id === "string" && typeof event.title === "string" && choices(event.kind, trajectoryKinds)).map((event) => ({ ...primitives(event, ["id", "title", "kind", "detail", "status", "agent", "durationMs"]), ts: number(event.ts) })),
    goalIds: strings(session.goalIds),
    ...(choices(session.mode, modes) ? { mode: session.mode } : {}),
    ...(choices(session.method, methods) ? { method: session.method } : {}),
    ...(choices(session.reasoningLevel, ["minimal", "low", "medium", "high", "max"]) ? { reasoningLevel: session.reasoningLevel } : {}),
    ...(typeof session.projectId === "string" || session.projectId === null ? { projectId: session.projectId } : {}),
  }));
}

function canvas(value: JsonObject, current: CanvasState): CanvasState {
  const nodes = Array.isArray(value.nodes) ? records(value.nodes).filter((node) => typeof node.id === "string" && typeof node.title === "string" && choices(node.kind, nodeKinds) && finite(node.x) && finite(node.y)).map((node) => primitives(node, ["id", "title", "kind", "x", "y", "w", "h", "meta", "path", "note", "status"])) : current.nodes;
  const ids = new Set(nodes.map((node) => node.id));
  const edges = Array.isArray(value.edges) ? records(value.edges).filter((edge) => typeof edge.id === "string" && ids.has(edge.from) && ids.has(edge.to) && choices(edge.kind, edgeKinds)).map((edge) => primitives(edge, ["id", "from", "to", "kind", "note"])) : current.edges;
  const edgeIds = new Set(edges.map((edge) => edge.id));
  return {
    ...current, nodes: nodes as CanvasState["nodes"], edges: edges as CanvasState["edges"],
    zoom: finite(value.zoom) ? Math.max(0.1, Math.min(4, value.zoom)) : current.zoom,
    panX: number(value.panX, current.panX), panY: number(value.panY, current.panY),
    selectedIds: strings(value.selectedIds).filter((id) => ids.has(id)),
    primaryId: typeof value.primaryId === "string" && ids.has(value.primaryId) ? value.primaryId : null,
    selectedEdgeId: typeof value.selectedEdgeId === "string" && edgeIds.has(value.selectedEdgeId) ? value.selectedEdgeId : null,
    selectedEdgeIds: strings(value.selectedEdgeIds).filter((id) => edgeIds.has(id)),
    showGrid: typeof value.showGrid === "boolean" ? value.showGrid : current.showGrid,
    tool: choices(value.tool, ["select", "pan"]) ? value.tool as CanvasState["tool"] : current.tool,
    hiddenEdgeKinds: strings(value.hiddenEdgeKinds).filter((kind) => edgeKinds.includes(kind)) as CanvasState["hiddenEdgeKinds"],
  };
}

/** Only the cache's documented data fields may replace live state. This also
 * repairs valid JSON with invalid nested values before React ever reads it. */
export function mergeCachedState<T extends { ui: object; sessions: Session[]; canvas: CanvasState }>(persisted: unknown, current: T): T {
  const source = object(persisted);
  if (!source) return current;
  const result: JsonObject = { ...current };
  const savedUi = object(source.ui);
  if (savedUi) {
    const ui: JsonObject = { ...current.ui };
    const enums: Record<string, string[]> = { theme: ["dark", "light", "system"], locale: ["ru", "en", "de"], workMode: modes, workMethod: methods, agentMode: ["off", "plan", "plancanvas", "build"], settingsCategory: ["general", "advanced"] };
    for (const [key, fallback] of Object.entries(current.ui)) {
      const value = savedUi[key];
      if (enums[key] ? choices(value, enums[key]) : typeof fallback === "boolean" ? typeof value === "boolean" : typeof fallback === "string" ? typeof value === "string" : typeof fallback === "number" ? finite(value) : false) ui[key] = value;
    }
    if (finite(savedUi.appZoom)) ui.appZoom = Math.max(0.6, Math.min(2, savedUi.appZoom));
    if (finite(savedUi.sidebarWidth)) ui.sidebarWidth = Math.max(180, Math.min(600, savedUi.sidebarWidth));
    if (finite(savedUi.maxSteps)) ui.maxSteps = Math.max(1, Math.min(200, Math.round(savedUi.maxSteps)));
    if (Array.isArray(savedUi.hiddenNavItems)) ui.hiddenNavItems = strings(savedUi.hiddenNavItems).filter((surface) => surfaces.includes(surface));
    if (object(savedUi.activeSessionByMode)) ui.activeSessionByMode = typedMap(savedUi.activeSessionByMode, "string", modes);
    if (object(savedUi.skillsEnabled)) ui.skillsEnabled = typedMap(savedUi.skillsEnabled, "boolean");
    if (object(savedUi.workflowBriefs)) ui.workflowBriefs = typedMap(savedUi.workflowBriefs, "string");
    if (typeof savedUi.selectedWorkflow === "string") ui.selectedWorkflow = savedUi.selectedWorkflow;
    if (choices(savedUi.settingsCategory, enums.settingsCategory)) ui.settingsCategory = savedUi.settingsCategory;
    result.ui = ui;
  }
  if (Array.isArray(source.sessions)) result.sessions = sessions(source.sessions);
  if (typeof source.currentSessionId === "string") result.currentSessionId = source.currentSessionId;
  if (object(source.canvas)) result.canvas = canvas(source.canvas as JsonObject, current.canvas);
  if (Array.isArray(source.codeTabs)) result.codeTabs = strings(source.codeTabs);
  if (typeof source.activeCodeTab === "string" || source.activeCodeTab === null) result.activeCodeTab = source.activeCodeTab;
  if (object(source.dockLayout)) result.dockLayout = Object.fromEntries(Object.entries(source.dockLayout as JsonObject).filter(([key, value]) => modes.includes(key) && object(value)));
  if (Array.isArray(source.files)) result.files = records(source.files).filter((file) => typeof file.path === "string").map((file) => ({ ...primitives(file, ["path", "modified", "contentHash", "revision", "workspaceRoot"]), content: "", language: choices(file.language, ["csharp", "json", "markdown", "xml", "text"]) ? file.language : "text", loadState: "unloaded" }));
  if (Array.isArray(source.contextFiles)) result.contextFiles = records(source.contextFiles).filter((file) => typeof file.path === "string" && choices(file.reason, ["pinned", "relevant", "history", "tool"])).map((file) => ({ path: file.path, reason: file.reason, tokens: number(file.tokens) }));
  if (Array.isArray(source.mcpServers)) result.mcpServers = records(source.mcpServers).filter((server) => typeof server.id === "string" && typeof server.name === "string" && typeof server.target === "string" && choices(server.transport, ["builtin", "http"])).map((server) => ({ ...primitives(server, ["id", "name", "target", "transport", "projectRoot"]), enabled: server.enabled === true, addedAt: number(server.addedAt) }));
  if (Array.isArray(source.projects)) result.projects = records(source.projects).filter((project) => typeof project.id === "string" && typeof project.name === "string").map((project) => ({ ...primitives(project, ["id", "name", "description", "workspacePath", "accent"]), expanded: project.expanded !== false, mode: choices(project.mode, modes) ? project.mode : "code", sortOrder: number(project.sortOrder), conversationCount: number(project.conversationCount), lastActivityAt: number(project.lastActivityAt), createdAt: number(project.createdAt), updatedAt: number(project.updatedAt) }));
  if (Array.isArray(source.goals)) result.goals = records(source.goals).filter((goal) => typeof goal.id === "string" && typeof goal.title === "string" && typeof goal.sessionId === "string").map((goal) => ({ id: goal.id, title: goal.title, sessionId: goal.sessionId, createdAt: number(goal.createdAt), status: choices(goal.status, ["planning", "running", "waiting", "verifying", "completed", "failed"]) ? goal.status : "planning", criteria: records(goal.criteria).filter((item) => typeof item.id === "string" && typeof item.text === "string").map((item) => ({ id: item.id, text: item.text, done: item.done === true })) }));
  if (Array.isArray(source.checkpoints)) result.checkpoints = records(source.checkpoints).filter((checkpoint) => typeof checkpoint.id === "string" && typeof checkpoint.label === "string" && typeof checkpoint.sessionId === "string").map((checkpoint) => {
    const savedCanvas = object(checkpoint.canvasSnapshot);
    const snapshot = savedCanvas && Array.isArray(savedCanvas.nodes) && Array.isArray(savedCanvas.edges) ? canvas(savedCanvas, current.canvas) : null;
    return { ...primitives(checkpoint, ["id", "label", "sessionId", "formatVersion", "workspaceRoot"]), ...(checkpoint.workspaceRoot === null ? { workspaceRoot: null } : {}), message: text(checkpoint.message), createdAt: number(checkpoint.createdAt), filesSnapshot: [], ...(snapshot ? { canvasSnapshot: { nodes: snapshot.nodes, edges: snapshot.edges } } : {}) };
  });
  return result as T;
}
