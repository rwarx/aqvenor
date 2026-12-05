/* ============================================================
   AQVENOR CODE — domain types (mirrors the WPF app models)
   ============================================================ */

export type Locale = "en" | "ru" | "de";
export type ThemeMode = "dark" | "light" | "system";

export type Surface =
  | "chat"
  | "canvas"
  | "graph"
  | "files"
  | "code"
  | "git"
  | "models"
  | "tasks"
  | "trajectory"
  | "settings"
  | "workflows";

export type AgentMode = "plan" | "plancanvas" | "build" | "off";

/* Top-level workspace switch (Claude-Code-style). Chat & Cowork share one
   chat surface — the difference is whether the agent runs tools; Code opens
   the IDE surface. Maps onto the engine AgentMode + WorkMethod. */
export type WorkMode = "chat" | "cowork" | "code";

/* Autonomy selector shown while coworking:
   plan  — read-only planning (engine "plan")
   ask   — agent works, asks before every change (engine "build", manual approvals)
   auto  — auto-approves read/write, still asks before running commands
   full  — auto-approves everything (backend still gates execute via AllowCommands) */
export type WorkMethod = "plan" | "ask" | "auto" | "full";

export type ToolRisk = "read" | "write" | "execute";
export type ToolState =
  | "proposed"
  | "running"
  | "succeeded"
  | "failed"
  | "denied"
  | "abandoned";

export interface DiffLine {
  kind: "context" | "add" | "del" | "header" | "notice";
  text: string;
}

export interface ToolCall {
  id: string;
  tool: string;
  risk: ToolRisk;
  state: ToolState;
  headline: string;
  body?: string;
  diff?: DiffLine[];
  durationMs?: number;
  agent?: string;
}

export interface Attachment {
  id: string;
  name: string;
  sizeKb: number;
}

/** A file staged in the composer, carrying the text the run will send. */
export interface DraftAttachment extends Attachment {
  mimeType: string;
  textContent: string;
}

export interface PlanStep {
  id: string;
  title: string;
  status: "pending" | "running" | "done" | "failed";
  detail?: string;
}

export interface ContractItem {
  id: string;
  text: string;
  done: boolean;
}

export interface SubAgent {
  id: string;
  name: string;
  role: string;
  status: "pending" | "running" | "done" | "failed" | "stopped";
  conversationId?: string;
  steps?: number;
  summary?: string;
  tokens?: number;
}

export type MessageBlock =
  | { type: "plan"; goal: string; steps: PlanStep[] }
  | { type: "contract"; title: string; items: ContractItem[] }
  | { type: "agenttree"; agents: SubAgent[]; parentStatus?: SubAgent["status"] }
  | { type: "checkpoint"; label: string; file: string; restorable: boolean }
  | { type: "event"; level: "info" | "error" | "success"; title: string; detail?: string };

export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
  createdAt: number;
  modelId?: string;
  providerId?: string;
  streaming?: boolean;
  /** The assistant turn was stopped; partial content remains visible. */
  cancelled?: boolean;
  toolCalls: ToolCall[];
  blocks?: MessageBlock[];
  attachments?: Attachment[];
  usage?: { inputTokens: number; outputTokens: number; ms: number };
  folded?: boolean;
  /** true when the content came from the live model backend (not the scripted scenario) */
  live?: boolean;
  /** skill ids the agent auto-activated for this run (see scenario.selectSkillsForRun) */
  skills?: string[];
  /** set when the run that produced this assistant message failed; surfaced inline in
   *  the bubble with a Retry action instead of leaving an empty/broken-looking reply */
  error?: string;
  /** server errorKind for the failed run (e.g. "InvalidApiKey"), when known */
  errorKind?: string;
}

export type TrajectoryKind =
  | "request"
  | "plan"
  | "context"
  | "tool"
  | "subagent"
  | "build"
  | "test"
  | "error"
  | "fix"
  | "review"
  | "checkpoint"
  | "approval"
  | "complete"
  | "compact"
  | "fork"
  | "skills";

export interface TrajectoryEvent {
  id: string;
  ts: number;
  kind: TrajectoryKind;
  title: string;
  detail?: string;
  status?: "running" | "done" | "failed" | "warning";
  agent?: string;
  durationMs?: number;
}

export type GoalStatus =
  | "planning"
  | "running"
  | "waiting"
  | "verifying"
  | "completed"
  | "failed";

export interface Goal {
  id: string;
  title: string;
  createdAt: number;
  status: GoalStatus;
  criteria: ContractItem[];
  sessionId: string;
}

export interface Approval {
  id: string;
  tool: string;
  risk: ToolRisk;
  headline: string;
  consequence: string;
  diff?: DiffLine[];
  argsNote?: string;
  allowForRunAvailable: boolean;
}

export type ApprovalDecision = "allowed" | "allowed-for-run" | "denied";

/* ---------- canvas ---------- */

export type NodeKind =
  | "file"
  | "folder"
  | "module"
  | "service"
  | "interface"
  | "data"
  | "view"
  | "test"
  | "plan"
  | "task"
  | "agent"
  | "model"
  | "external"
  | "note";

export type EdgeKind =
  | "contains"
  | "depends"
  | "calls"
  | "implements"
  | "relates"
  | "plans";

/** Progress of the work a node stands for, set by the agent's set_node_status. */
export type CanvasNodeStatus = "pending" | "running" | "done" | "failed";

export interface CanvasNode {
  id: string;
  kind: NodeKind;
  title: string;
  meta?: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  path?: string;
  /** free-form annotation attached to the node (persisted with the graph) */
  note?: string;
  /** progress badge; absent for an ordinary (status-less) node */
  status?: CanvasNodeStatus;
}

export interface CanvasEdge {
  id: string;
  from: string;
  to: string;
  kind: EdgeKind;
  /** free-form label attached to the connection (persisted with the graph,
   *  rendered as a sticky chip at the edge midpoint) */
  note?: string;
}

export interface CanvasState {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  selectedIds: string[];
  primaryId: string | null;
  selectedEdgeId: string | null;
  /** bulk edge selection (graph-outline marquee / shift-click) — the canvas
   *  highlights every member; `selectedEdgeId` stays the single primary edge */
  selectedEdgeIds: string[];
  zoom: number;
  panX: number;
  panY: number;
  showGrid: boolean;
  tool: "select" | "pan";
  /** edge kinds hidden via the legend toggles (view state, not undoable) */
  hiddenEdgeKinds: EdgeKind[];
}

/* ---------- sessions ---------- */

export interface Session {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  pinned?: boolean;
  preview: string;
  messages: Message[];
  events: TrajectoryEvent[];
  goalIds: string[];
  modelId: string;
  /** autonomy of this chat (plan / ask / auto / full). Absent = the current
   *  global default — each panel can diverge without touching the others. */
  method?: WorkMethod;
  reasoningLevel?: import("./reasoning").ReasoningLevel;
  forkedFrom?: string;
  foldedCount?: number;
  contextTokens?: number;
  /** which top-level work mode this chat belongs to. Chats are partitioned by
   *  mode so chat / cowork / code keep separate, independently-switched lists.
   *  Absent on legacy/pre-feature conversations — treated as "chat". */
  mode?: WorkMode;
  /** project this chat is filed under (Cowork / Code). null / absent = unfiled
   *  ("Recent"). Mirrors the server Conversation.ProjectId. */
  projectId?: string | null;
  /** set once the person renames the chat by hand, so the ChatGPT-style
   *  auto-title derived from the first message never clobbers their choice. */
  titleUserDefined?: boolean;
}

/* ---------- projects ---------- *
 * A project folder in the Cowork / Code sidebar, mirroring the server
 * `ProjectSummary`. Chats nest inside projects; a chat with no project shows
 * under "Recent". `mode` is a client-side tag (the server does not partition
 * projects by work mode) so Cowork and Code keep separate folder sets. */
export interface Project {
  id: string;
  name: string;
  description?: string;
  /** the folder this project is about (Code projects relate to a workspace),
   *  when one was recorded on the server. */
  workspacePath?: string;
  /** optional accent token for the folder dot. */
  accent?: string;
  /** drawn open in the sidebar. View state only — there is no server PATCH
   *  /projects route, so this is persisted locally and never written back. */
  expanded: boolean;
  sortOrder: number;
  /** server-reported chat count (hydration hint; the sidebar counts live). */
  conversationCount: number;
  lastActivityAt: number;
  createdAt: number;
  updatedAt: number;
  /** which work mode owns this folder — "cowork" or "code", never "chat". */
  mode: WorkMode;
}

/* ---------- providers / models ---------- */

export type ProviderState = "connected" | "missing-key" | "testing" | "failed" | "unknown";

export interface ModelInfo {
  id: string;
  name: string;
  providerId: string;
  contextK: number;
  /** accepts image attachments on input */
  vision?: boolean;
  tools?: boolean;
  pricePrompt?: number; // $ per 1M prompt tokens
  kind?: "chat" | "reasoner";
  /** can generate images from a text prompt (shown in the capability bar) */
  imageGen?: boolean;
}

export interface Provider {
  id: string;
  name: string;
  endpoint: string;
  state: ProviderState;
  /** Presence of a stored credential, independent of the latest connection test. */
  hasApiKey?: boolean;
  statusMessage?: string;
  models: ModelInfo[];
  builtin: boolean;
  /** Server-side enable flag. Undefined (offline/legacy) is treated as enabled. */
  enabled?: boolean;
  /** Deep-link to the provider's API-key page (server `apiKeyUrl`). */
  apiKeyUrl?: string;
}

/* ---------- MCP (Model Context Protocol) ---------- */

/** One configured MCP server: a built-in served by the app itself over the
 *  preload bridge, or an external Streamable-HTTP server reached through the
 *  main process (so the renderer's CSP never has to allow arbitrary origins). */
export interface McpServerConfig {
  projectRoot?: string;
  id: string;
  name: string;
  /** "builtin" servers are implemented inside Aqvenor (memory, thinking,
   *  computer); "http" servers are remote Streamable-HTTP MCP endpoints. */
  transport: "builtin" | "http";
  /** builtin server key ("memory" | "thinking" | "computer") or the remote URL */
  target: string;
  enabled: boolean;
  addedAt: number;
}

/** Live probe result for a configured server (transient, never persisted). */
export interface McpServerStatus {
  state: "connected" | "error" | "connecting";
  tools: { name: string; description: string }[];
  error?: string;
  checkedAt: number;
}

/* ---------- workspace files (demo project) ---------- */

export interface DemoFile {
  contentHash?: string;
  path: string;
  language: "csharp" | "json" | "markdown" | "xml" | "text";
  content: string;
  modified?: boolean;
  loadState?: "unloaded" | "loading" | "loaded" | "error";
  loadError?: string;
  revision?: number;
  workspaceRoot?: string;
}

export interface ContextFile {
  path: string;
  tokens: number;
  reason: "pinned" | "relevant" | "history" | "tool";
}

export interface Checkpoint {
  formatVersion?: number;
  workspaceRoot?: string | null;
  id: string;
  label: string;
  createdAt: number;
  filesSnapshot: { path: string; content: string }[];
  /** optional canvas graph snapshot (nodes + edges) captured with the checkpoint */
  canvasSnapshot?: { nodes: CanvasNode[]; edges: CanvasEdge[] };
  sessionId: string;
  message: string;
}

export interface RunnerState {
  status: "idle" | "running" | "paused" | "awaiting-approval" | "done" | "stopped";
  label?: string;
}
